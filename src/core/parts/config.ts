// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * BrickEd's knowledge of particular library parts, kept as data in the JSON
 * files beside this one so that it can grow with the library without code
 * changes (see README.md here for what each holds and how to add to it).
 * This module reads them, as typed values: what they say is used by
 * ldraw/ports.ts (ports.json), connect/minifig.ts (minifig.json),
 * move/hinges.ts (hinges.json), connect/gears.ts (gears.json) and
 * connect/motors.ts (motors.json), connect/tracks.ts (tracks.json) and
 * connect/couplings.ts (couplings.json).
 */

import couplingsJson from "./couplings.json";
import gearsJson from "./gears.json";
import hingesJson from "./hinges.json";
import minifigJson from "./minifig.json";
import motorsJson from "./motors.json";
import portsJson from "./ports.json";
import tracksJson from "./tracks.json";

type V3 = [number, number, number];

/** A port a config file gives: at a point, its Y along a way (a clip's X out through its opening); or a bar from end to end. */
export type PortSpec =
  | { kind: "clip"; at: V3; along: V3; opening: V3 }
  | { kind: "bar"; from: V3; to: V3 }
  | { kind: "pinHole" | "axleHole" | "barHole"; at: V3; along: V3 }
  | { kind: "swivelPin" | "swivelHole"; at: V3; along: V3; x: V3; rest?: number; range?: [number, number] };

interface PortsFile {
  primitives: Record<string, PortSpec[]>;
  parts: Record<string, PortSpec[]>;
}

const PORTS = portsJson as unknown as PortsFile;

/** A library file's name as the config files key it: lower case, forward slashes, no folder. */
export const configKey = (name: string) => name.toLowerCase().replace(/\\/g, "/").replace(/^.*\//, "");

/** The ports every use of a primitive gives (ports.json "primitives"), in its own space; none if it isn't listed. */
export const primitivePortSpecs = (name: string): readonly PortSpec[] => PORTS.primitives[configKey(name)] ?? [];

/** The ports a library part has on top of its geometry's (ports.json "parts"), in its own space; none if it isn't listed. */
export const partPortSpecs = (name: string): readonly PortSpec[] => PORTS.parts[configKey(name)] ?? [];

/** A family of minifig parts (minifig.json "families"): its name, and which parts are in it. */
export interface FamilySpec {
  family: string;
  match: RegExp[];
  except: RegExp[];
  parts: Set<string>;
  notParts: Set<string>;
}

/** A turn of `deg` about `turn` (a unit axis), placed at `at`; its Y along `along` (a pivot's). */
export interface FrameSpec {
  at?: V3;
  turn?: V3;
  deg?: number;
  along?: "x" | "y" | "z";
}

export type MotionSpec =
  | { kind: "fixed" }
  | { kind: "turn"; min: number; max: number; step: number }
  | { kind: "slide"; step: number }
  | { kind: "turnSlide"; step: number };

/** A minifig joint (minifig.json "joints"): see minifig.ts. */
export interface JointSpec {
  kind: string;
  name: string;
  parent: string | null;
  child: string[];
  place: FrameSpec;
  pivot: FrameSpec;
  motion: MotionSpec;
}

interface MinifigFile {
  never: string[];
  families: { family: string; match: string[]; except?: string[]; parts?: string[]; notParts?: string[] }[];
  motions: Record<string, MotionSpec>;
  joints: (Omit<JointSpec, "motion"> & { motion: string })[];
}

const MINIFIG = minifigJson as unknown as MinifigFile;

/** Descriptions no minifig family has (minifig.json "never": a giant figure's parts, another size). */
export const MINIFIG_NEVER: readonly RegExp[] = MINIFIG.never.map((r) => new RegExp(r, "i"));

/** The minifig families, in the order they're tried. */
export const MINIFIG_FAMILIES: readonly FamilySpec[] = MINIFIG.families.map((f) => ({
  family: f.family,
  match: f.match.map((r) => new RegExp(r)),
  except: (f.except ?? []).map((r) => new RegExp(r)),
  parts: new Set((f.parts ?? []).map(configKey)),
  notParts: new Set((f.notParts ?? []).map(configKey)),
}));

/** The minifig joints, their motions looked up. */
export const MINIFIG_JOINT_SPECS: readonly JointSpec[] = MINIFIG.joints.map((j) => {
  const motion = MINIFIG.motions[j.motion];
  if (!motion) throw new Error(`minifig.json: joint ${j.kind} has an unknown motion ${j.motion}`);
  return { ...j, motion };
});

/** A hinge's joint (hinges.json): see move/hinges.ts. */
export interface HingeSpec {
  piece: string;
  copy?: number;
  name?: string;
  axis: V3;
  pivot: V3;
  min: number;
  max: number;
  zero?: number;
}

/** The hinges, by shortcut (normalised names; notes, keys starting with $, left out). */
export const HINGE_SPECS: ReadonlyMap<string, HingeSpec | HingeSpec[]> = new Map(
  Object.entries((hingesJson as unknown as { hinges: Record<string, HingeSpec | HingeSpec[] | string> }).hinges).flatMap(([k, v]) =>
    k.startsWith("$") || typeof v === "string" ? [] : [[configKey(k), v] as const],
  ),
);

/** What kind of gear a part is: see gears.json. */
export type GearKind = "spur" | "bevel" | "doubleBevel" | "crown" | "worm";

/** A gear as gears.json says: its teeth, pitch (LDU of pitch radius a tooth), kind, and a worm's radius. */
export interface GearSpec {
  teeth: number;
  pitch: number;
  kind: GearKind;
  radius?: number;
}

interface GearsFile {
  families: { match: string; pitch: number; kind: GearKind; kinds?: [string, GearKind][] }[];
  parts: Record<string, Partial<GearSpec> | string>;
  notParts: string[];
}

const GEARS = gearsJson as unknown as GearsFile;
const GEAR_FAMILIES = GEARS.families.map((f) => ({
  match: new RegExp(f.match, "i"),
  pitch: f.pitch,
  kind: f.kind,
  kinds: (f.kinds ?? []).map(([re, kind]) => [new RegExp(re, "i"), kind] as const),
}));
const GEAR_PARTS = new Map(
  Object.entries(GEARS.parts).flatMap(([k, v]) => (k.startsWith("$") || typeof v === "string" ? [] : [[configKey(k), v] as const])),
);
const NOT_GEARS = new Set(GEARS.notParts.map(configKey));

/** A part's gear, by its description and name (gears.json), or null if it isn't one. */
export function gearSpec(description: string, part = ""): GearSpec | null {
  const name = configKey(part);
  if (name && NOT_GEARS.has(name)) return null;
  let found: GearSpec | null = null;
  for (const f of GEAR_FAMILIES) {
    const m = f.match.exec(description);
    if (!m) continue;
    found = { teeth: Number(m[1]), pitch: f.pitch, kind: f.kinds.find(([re]) => re.test(description))?.[1] ?? f.kind };
    break;
  }
  const own = name ? GEAR_PARTS.get(name) : undefined;
  if (!own) return found;
  const spec = { ...(found ?? { teeth: 0, pitch: 1.25, kind: "spur" as const }), ...own };
  return spec.teeth > 0 ? spec : null;
}

/** A motor as motors.json says: its name, its speed with nothing to turn (rpm), and the line its output's axle holes are on. */
export interface MotorSpec {
  name: string;
  rpm: number;
  output: { from: V3; to: V3 };
}

const MOTORS = new Map(
  Object.entries((motorsJson as unknown as { parts: Record<string, MotorSpec | string> }).parts).flatMap(([k, v]) =>
    k.startsWith("$") || typeof v === "string" ? [] : [[configKey(k), v] as const],
  ),
);

/** A part's motor (motors.json), or null if it isn't one. */
export const motorSpec = (part: string): MotorSpec | null => MOTORS.get(configKey(part)) ?? null;

/** A kind of track (tracks.json "systems"): its rails' tops' height (part space), how far apart they are, and which tracks' ends its ends meet (the same name). */
export interface TrackSystemSpec {
  top: number;
  gauge: number;
  joins: string;
}

/** The lines along a track piece a train follows (tracks.json "shapes"): see the file's notes. */
export type TrackShapeSpec =
  | { straight: number }
  | { curve: { radius: number; angle: number } }
  | { crossing: number }
  | { switch: { length: number; branch: [number, number][] } }
  | { flexible: { half: number; bend: number } };

/** A track piece as tracks.json says: its shape and system; a switch's side and how it is set, a flexible piece's bend. */
export interface TrackSpec {
  shape: TrackShapeSpec;
  system: TrackSystemSpec;
  side?: "left" | "right";
  set?: "branch";
  bend?: "left" | "right";
}

/** A train motor as tracks.json says: its name, its wheels' speed (rpm), and its wheels: axles along its Z, where and how big they touch the rails. */
export interface TrainSpec {
  name: string;
  rpm: number;
  wheels: { axles: [number, number]; contact: number; radius: number };
}

interface TracksFile {
  systems: Record<string, TrackSystemSpec>;
  shapes: Record<string, TrackShapeSpec & { system: string }>;
  parts: Record<string, { shape: string; side?: "left" | "right"; set?: "branch"; bend?: "left" | "right" } | string>;
  trains: Record<string, TrainSpec | string>;
  bogies: Record<string, BogieSpec | string>;
}

/** A wagon's bogie as tracks.json says: its name, and its wheels (one axle given twice, or two) along its Z, where they touch the rails. */
export interface BogieSpec {
  name: string;
  wheels: { axles: [number, number]; contact: number };
}

const TRACKS_FILE = tracksJson as unknown as TracksFile;

const TRACKS = new Map(
  Object.entries(TRACKS_FILE.parts).flatMap(([k, v]) => {
    if (k.startsWith("$") || typeof v === "string") return [];
    const shape = TRACKS_FILE.shapes[v.shape];
    if (!shape) throw new Error(`tracks.json: part ${k} has an unknown shape ${v.shape}`);
    const system = TRACKS_FILE.systems[shape.system];
    if (!system) throw new Error(`tracks.json: shape ${v.shape} has an unknown system ${shape.system}`);
    const spec: TrackSpec = { shape, system, side: v.side, set: v.set, bend: v.bend };
    return [[configKey(k), spec] as const];
  }),
);

const TRAINS = new Map(
  Object.entries(TRACKS_FILE.trains).flatMap(([k, v]) => (k.startsWith("$") || typeof v === "string" ? [] : [[configKey(k), v] as const])),
);

/** A part's track (tracks.json), or null if it isn't one of its own (a piece made of them has theirs: see connect/tracks.ts). */
export const trackSpec = (part: string): TrackSpec | null => TRACKS.get(configKey(part)) ?? null;

/** A part's train motor (tracks.json "trains"), or null if it isn't one. */
export const trainSpec = (part: string): TrainSpec | null => TRAINS.get(configKey(part)) ?? null;

const BOGIES = new Map(
  Object.entries(TRACKS_FILE.bogies).flatMap(([k, v]) => (k.startsWith("$") || typeof v === "string" ? [] : [[configKey(k), v] as const])),
);

/** A part's bogie (tracks.json "bogies"), or null if it isn't one. */
export const bogieSpec = (part: string): BogieSpec | null => BOGIES.get(configKey(part)) ?? null;

/** A part's underside where it goes onto studs (couplings.json "undersides"): a socket at every X and Z pair, at height y (part space). */
export interface UndersideSpec {
  xs: number[];
  zs: number[];
  y: number;
}

/** A magnet's face (couplings.json "magnets"): its middle, and the way it faces (part space). */
export interface MagnetSpec {
  at: V3;
  out: V3;
}

/** A buffer beam whose coupling turns on a pin (couplings.json "couplers"): a point on the pin's line, upright (part space). */
export interface CouplerSpec {
  pin: V3;
}

interface CouplingsFile {
  undersides: Record<string, UndersideSpec | string>;
  magnets: Record<string, MagnetSpec[] | string>;
  couplers: Record<string, CouplerSpec | string>;
}

const COUPLINGS = couplingsJson as unknown as CouplingsFile;
const byPart = <T>(table: Record<string, T | string>) =>
  new Map(Object.entries(table).flatMap(([k, v]) => (k.startsWith("$") || typeof v === "string" ? [] : [[configKey(k), v] as const])));
const UNDERSIDES = byPart(COUPLINGS.undersides);
const MAGNETS = byPart(COUPLINGS.magnets);
const COUPLERS = byPart(COUPLINGS.couplers);

/** A part's underside, if couplings.json says where it is (else it is its bottom: see ldraw/studSnap.ts). */
export const undersideSpec = (part: string): UndersideSpec | null => UNDERSIDES.get(configKey(part)) ?? null;

/** A part's own magnets' faces (couplings.json); none if it isn't listed. */
export const magnetSpecs = (part: string): readonly MagnetSpec[] => MAGNETS.get(configKey(part)) ?? [];

/** A buffer beam's coupling pin, if its coupling turns on one (couplings.json "couplers"). */
export const couplerSpec = (part: string): CouplerSpec | null => COUPLERS.get(configKey(part)) ?? null;
