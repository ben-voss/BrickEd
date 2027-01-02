// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { Box3, Euler, Matrix4, Vector3, Vector4 } from "three";
import {
  emptyDocument,
  findFile,
  indexRefs,
  isFlexibleFile,
  isPosedFile,
  newRefId,
  refsOf,
  type DocLine,
  type LdrDocument,
  type Mat,
  type ModelFile,
  type PartRef,
} from "@core/document/Document";
import {
  childInContext,
  contextKey,
  contextName,
  directionInContext,
  directionInModel,
  pointInContext,
  resolveContext,
  submodelOf,
  type ResolvedContext,
} from "@core/document/context";
import {
  Compound,
  History,
  InsertFiles,
  InsertRefs,
  RemoveRefs,
  ReorderLines,
  ReplaceFileLines,
  UpdateRefs,
  type NewRef,
  type Operation,
} from "@core/document/history";
import {
  cloneFile,
  freeSubmodelName,
  inlinedRefs,
  MoveFile,
  nameProblem,
  newSubmodelFile,
  pathToCopy,
  RemoveFile,
  RenameFile,
  RepointRef,
  submodelFiles,
  usesOf,
  withExtension,
} from "@core/document/submodels";
import {
  stepEnd,
  stepsOf,
  withoutStep,
  withRefsAtStepEdge,
  withRefsInSteps,
  withRefsMovedTo,
  withStepAfter,
  withStepBefore,
  type RefTarget,
  type Steps,
} from "@core/document/steps";
import { addedIn, buildOrder, globalStep, shownAt, type BuildOrder } from "@core/document/buildOrder";
import { anglesOf as turnAngles, stepTurns, stepViewOf, withStepView, type StepTurn, type StepView } from "@core/document/rotstep";
import { instructionSteps, type InstructionStep } from "@core/document/instructions";
import { parseDocument, writeDocument } from "@core/document/io";
import { partNumber, partsList, type PartsListEntry } from "@core/document/partsList";
import type { ExportSource } from "@render/modelExport";
import { compose, det3, flattens, IDENTITY, inverse, toColumnMajor, transformPoint, translated } from "@core/ldraw/matrix";
import { DUPLO_STUD, pegsOf, snapToStuds, snapUnder, socketsOf, type Placing } from "@core/ldraw/studSnap";
import { Obstacles, type Solid } from "@core/ldraw/collision";
import { clipboardText, filesUsedBy, planPaste, readClipboard, wouldContainItself } from "@core/document/clipboard";
import { flatten } from "@core/document/flatten";
import {
  flexStatus,
  freeFlexName,
  newPathFile,
  reshape,
  shownPart,
  twistOf,
  twistedPoints,
  withKind,
  type Candidate,
  type FlexStatus,
} from "@core/flex/pathFile";
import { kindOfPath } from "@core/flex/autoCurve";
import { flexKindOf, type FlexKind } from "@core/flex/families";
import {
  analyseLinks,
  formedLike,
  drawnLayout,
  kindOfLayout,
  LINK_PART_NAMES,
  pathFileFromLayout,
  withTubeExpanded,
  type LinkLayout,
} from "@core/flex/layout";
import { pathCurve, regenerate, withPoint } from "@core/flex/generate";
import {
  attach,
  attachedPoint,
  attachmentsOf,
  followed,
  followedInside,
  shiftedAttachments,
  withAttachments,
  withoutViaAttachments,
} from "@core/flex/attach";
import { drooped, hang } from "@core/flex/hang";
import { asCirclePoint, asPlainPoint, circlePoint, isLooped, PULLEY_RADIUS, pulleyGroove, withRadius, withWrap } from "@core/flex/belt";

/** A circle point's radius when a point is made one (LDU): a wheel's or pulley's, about a 2 x 2 round's. */
const CIRCLE_RADIUS = 20;
import type { CircleGuide, PathCurve, V3 } from "@core/flex/curve";
import { boxesOf, groundBox, pushedOut, type FreeEnds, type Obb } from "@core/flex/avoid";
import { flipped, quickShape, type QuickShape } from "@core/flex/shapes";
import { getParam, matrixParam, readPath, withTwist, type PathPoint } from "@core/flex/ldcadPath";
import { ReplaceRefs, substituteChanges, type Substitute } from "@core/document/substitutes";
import { straightening } from "@core/document/straighten";
import {
  basicShape,
  cellIndex,
  pieceBounds,
  PLATE,
  replacements,
  spaceOf,
  STUD,
  boxForm,
  formKey,
  formOf,
  formSizes,
  solidCells,
  type BasicKind,
  type BasicShape,
  type Body,
  type Cell,
  type Form,
  type Piece,
  type Space,
} from "@core/document/replaceParts";
import { FINE as SOLID_CELL } from "@render/volume/partGrid";
import { partitions, runPieces, slopeRuns, slopeShape, type SlopeBody, type SlopeRun, type SlopeShape } from "@core/document/replaceSlopes";
import { posed, type Movement, type ShapePieces, type YExtent } from "@core/move/joints";
import { HINGES, hingeMechanism, turn } from "@core/move/hinges";
import { assemblyMechanism } from "@core/connect/assembly";
import { stackedOn, studNeighbours, type Stackable, type Vec3 as StackVec } from "@core/connect/stacking";
import {
  connectorsOf,
  isPart,
  MEET,
  placed,
  snappedAngle,
  turns,
  type Connector as Joinable,
  type PartInfo,
} from "@core/connect/connectors";
import { barSockets, clipPegs, minifigConnectors } from "@core/connect/minifig";
import { technicConnectors } from "@core/connect/technic";
import { clickHingeConnectors } from "@core/connect/clickHinges";
import { swivelConnectors } from "@core/connect/swivels";
import { MOTOR_JOINT, motorConnectors } from "@core/connect/motors";
import { bogieSpec, couplerSpec, motorSpec, trainSpec, undersideSpec, type TrainSpec } from "@core/parts/config";
import { MAGNET, magnetConnectors } from "@core/connect/couplings";
import {
  along,
  lanesOf,
  locate,
  pointAt,
  placeLanes,
  trackConnectors,
  trackNet,
  trainPlace,
  trainPose,
  travelled,
  zeroNear,
  type Lane,
  type PlacedLane,
  type TrackNet,
  type TrackPlace,
} from "@core/connect/tracks";
import { clashes, gearShape, gearTrain, placeGear, type GearShape } from "@core/connect/gears";
import {
  apart,
  assembly,
  beyond,
  coaxial,
  connect,
  socketOf,
  SPIN_JOINT,
  spinJoint,
  turnTo,
  type Graph,
  type Link,
  type Node as JointNode,
} from "@core/connect/graph";
import { MINIFIG_POSES, posed as posedFigure } from "@core/connect/poses";
import { clampValues, mechanismOf, posedMechanism, valuesOfShape, type Mechanism } from "@core/move/mechanism";
import { freePoseName, newPoseFile, posedPart, readPose, reposed } from "@core/move/poseFile";
import { idsAt, pathFromPositions, pathToPositions, positionsOf } from "@core/document/viewState";
import type { ViewState } from "@shared/viewState";
import { normaliseName } from "@core/ldraw/parse";
import type { PortKind } from "@core/ldraw/ports";
import { GeometryClient } from "@render/GeometryClient";
import { SceneSync, type SyncReport } from "@render/SceneSync";
import { layerPixels } from "@render/texmaps";
import { INDICATOR_PART, Viewer, type LdrawRay, type PickHit } from "@render/Viewer";
import type { GizmoHandle } from "@render/TransformGizmo";

/**
 * The grid: how far a move goes across (LDU) and up or down, how far a turn
 * goes (degrees), and whether the gizmo, new parts and pastes snap to it.
 * Keys always step by it. `studs`: new, pasted and dragged parts go onto the
 * studs of the part under the pointer (see core/ldraw/studSnap.ts).
 * `collide`: collision detection (see Editor's "Collision detection").
 */
export interface GridSettings {
  across: number;
  vertical: number;
  angle: number;
  snap: boolean;
  studs: boolean;
  collide: boolean;
}

/**
 * The presets (keys 1, 2, 3):
 *
 *          across   up/down   rotate
 *  large   20 LDU   24 LDU    90°     (a stud; a brick)
 *  medium  10       8         45°     (half a stud; a plate)
 *  small   1        1         15°
 */
export type GridSize = "large" | "medium" | "small";
export const GRID_PRESETS: Record<GridSize, Omit<GridSettings, "snap" | "studs" | "collide">> = {
  large: { across: 20, vertical: 24, angle: 90 },
  medium: { across: 10, vertical: 8, angle: 45 },
  small: { across: 1, vertical: 1, angle: 15 },
};

/** The preset a grid matches, if any. */
export function gridPreset(g: GridSettings): GridSize | null {
  for (const [name, p] of Object.entries(GRID_PRESETS) as [GridSize, (typeof GRID_PRESETS)["large"]][])
    if (p.across === g.across && p.vertical === g.vertical && p.angle === g.angle) return name;
  return null;
}

/**
 * Where positions snap to, for a grid: half a stud across for steps of whole
 * half-studs, and a plate up and down for steps of whole plates, since parts'
 * origins sit on that finer lattice (a 1x1 brick's is half a stud off a
 * 2x2's); otherwise the step itself.
 */
export function snapSteps(g: GridSettings): { across: number; vertical: number } {
  return { across: g.across % 10 === 0 ? 10 : g.across, vertical: g.vertical % 8 === 0 ? 8 : g.vertical };
}

/** How near a stud (LDU) the pointer must be on a part for stud snapping: about a stud and a half. */
const STUD_REACH = 30;
/** The same for a Duplo part onto Duplo studs: about a Duplo stud and a half. */
const DUPLO_REACH = 60;
/** How far above a dragged part its studsUnder looks down from (LDU): over all of it, and of what it is level with. */
const UNDER_FROM = 1000;
/** A joint's handle's ring: its radius (LDU) where what it turns is on its axis (a head), and how many steps it is drawn in. */
const JOINT_RING = 24;
const JOINT_SAMPLES = 72;
/** The steps a joint's handle turns it in (⌥: finer). */
const JOINT_STEP = 15;
/** How near (LDU) a part's connector must come to one it fits, or the pointer to that one, for joint snapping. */
const JOINT_REACH = 24;
/** Joints whose sockets come in pairs, either way up (a click hinge's fork, a swivel's hole): one place, and a part goes on as it was. */
const EITHER_WAY_UP: ReadonlySet<string> = new Set(["clickHinge", "swivel"]);
/**
 * How far from the pointer a joint of the part under it may be, for a part
 * dropped or dragged onto it (legs dropped on a torso's chest go on its
 * waist): first, before any nearer part's.
 */
const OVER_REACH = 48;
/** A stud's height, LDU. */
const STUD_HEIGHT = 4;
/** How far a train motor's wheels may be from the track's rails' tops (LDU) and it still be on it (a turn of them moves it along). */
const TRAIN_REACH = 24;
/** How far from the track under the pointer (LDU) a train motor dragged or dropped onto it may go onto it. */
const TRAIN_SNAP = 60;

/** Whether moving parts by a transform (of the context's space) would put them into others: see Editor.blocker. */
type Blocker = (moved: Mat) => boolean;

/** What rides on a movable part's moving pieces (see Editor.poseRiders): by piece (its index), the parts and where they were. */
type Riders = { index: number; refs: { id: number; m: Mat }[] }[];

/** How far a new or pasted part goes up at a time to get clear of others: the grid's step, or a plate with snapping off. */
const liftStep = (vertical: number) => (vertical >= 1 ? vertical : 8);

/** How finely things move and turn with snapping off. */
const FREE = { move: 0.1, angle: 0.1 };

/** A keyboard (or toolbar) move or turn's step with ⌥: off the grid, an LDU or a degree at a time. */
const FINE = { move: 1, angle: 1 };

/**
 * How a keyboard or toolbar move or turn goes (the pointer's modifiers mean the
 * same): `stack` (⇧) takes what is stacked on the selection too, `fine` (⌥)
 * steps an LDU or a degree instead of the grid's step.
 */
export interface KeyMove {
  stack?: boolean;
  fine?: boolean;
}

export type SelectMode = "replace" | "toggle" | "add" | "remove";

/**
 * What the selection turns about (R, T, the gizmo's rings, Turn by):
 *   auto    one part's own origin, or the centre of several
 *   centre  the centre of the selection's bounds, even for one part
 *   origin  the origin of the part selected first
 * A picked point (P) takes the place of any of them until it is cleared.
 */
export type PivotMode = "auto" | "centre" | "origin";

/**
 * One open document's editing session: the document and its undo history, the
 * viewer, the editing context, and the selection. All edits go through
 * undoable operations; the view follows through SceneSync.
 *
 * The context is the submodel being edited (double-click one to enter it,
 * double-click outside it to leave): a path of reference ids from the main
 * model down to one copy of it. The selection is references of the context's
 * file, and every command acts on that file, in its own space.
 *
 * Framework-free: the Pinia store (stores/editor.ts) wraps it and re-reads
 * its state when `onChange` fires.
 */
export class Editor {
  doc: LdrDocument = emptyDocument();
  history = new History(() => this.doc);
  name = "untitled.ldr";
  path: string | null = null;
  /** Reference ids from the main model down to the submodel being edited; [] for the main model. */
  context: number[] = [];
  /** Reference ids in the context's file. */
  readonly selection = new Set<number>();
  /**
   * Hidden copies, by key path ("12/40": reference ids from the main model
   * down). Hiding one hides everything in it. A view state, like the
   * selection: not saved, not undone.
   */
  private readonly hidden = new Set<string>();
  /**
   * The building step shown, as a step of a file (so it stays put when
   * steps are added or removed elsewhere), or null for all of them. See
   * Steps below.
   */
  private shownStep: { file: string; step: number } | null = null;
  /** The context file's steps, as of a history version. */
  private stepCache: { version: number; context: string; steps: Steps } | null = null;
  /** The document's build order, as of a history version. */
  private orderCache: { version: number; order: BuildOrder } | null = null;
  /** Fade the steps before the one shown (a setting for every document). */
  fadeEarlierSteps = true;
  grid: GridSettings = { ...GRID_PRESETS.large, snap: true, studs: true, collide: false };
  pivotMode: PivotMode = "auto";
  /** A picked pivot (P), in the context's space; cleared on leaving the context. */
  pivotPoint: Vector3 | null = null;
  lastSync: SyncReport | null = null;

  readonly viewer: Viewer;
  private geometry: GeometryClient;
  private readonly sync: SceneSync;
  private groundColor: number | null = 2;
  private loading = false;
  /** Names this open document on the clipboard, so pasting back into it reuses its own submodels. */
  private docId = crypto.randomUUID();
  /** A gizmo drag in progress: the selection as it was, and the edit previewed so far (not yet in the history). */
  private gizmoEdit: {
    handle: GizmoHandle;
    refs: { id: number; m: Mat }[];
    pivot: Vector3;
    shownPivot: Vector3;
    value: number;
    /** The first part's origin (the context's space): a move with snapping puts it on the snap lattice (as G does). */
    anchor: [number, number, number] | null;
    /** Whether a move would run into something (collision detection on), else null. */
    blocked: Blocker | null;
    op: Operation | null;
    /** The selection; what is joined to it and stacked on it, once asked; whether that comes too (⇧). */
    base: Set<number>;
    stacked: Set<number> | null;
    stack: boolean;
    graph: Graph;
  } | null = null;
  /**
   * The path point being edited (see "Flexible parts"): point `index` of
   * the flexible part `ref` (the only one selected). The gizmo is on it.
   */
  pathPoint: { ref: number; index: number } | null = null;
  /** A gizmo drag on a path point: the file as it was, and the edit previewed so far. */
  private pointEdit: {
    handle: GizmoHandle;
    file: ModelFile;
    lines: DocLine[];
    points: PathPoint[];
    index: number;
    /** The part's placement (the context's space). */
    ref: Mat;
    value: number;
    op: ReplaceFileLines | null;
  } | null = null;
  /** A drag of a path handle: as pointEdit, with the plane it slides on (as a part drag's). */
  private pointDrag: {
    file: ModelFile;
    lines: DocLine[];
    points: PathPoint[];
    index: number;
    ref: Mat;
    /** Where the point was (the context's space). */
    from: Mat;
    normal: number;
    /** Where it is shown now (the context's space). */
    shown: Mat;
    op: ReplaceFileLines | null;
    /** An end onto a connector far off (or a chain's, anywhere), drooping to it: rested on what's under it when let go. */
    droop?: {
      file: ModelFile;
      points: PathPoint[];
      length: number;
      down: V3;
      end: "start" | "end";
      on: PartRef | null;
      point: Mat;
      /** The path arching over what is between its ends, before it droops. */
      from: ModelFile;
      /** Its end turned about the path to `point`'s roll (an end piece set on a stud or round a bar: see previewPoint). */
      roll: boolean;
      /** Its end's lead onto what it is on (CurvePoint.lead). */
      lead: number;
    } | null;
  } | null = null;
  /**
   * A part drag in progress: the selection as it was, the point grabbed and
   * the plane it slides on (both in the context's space), and the edit
   * previewed so far (not yet in the history).
   */
  private partDrag: {
    refs: { id: number; m: Mat }[];
    grab: Vector3;
    /** The plane's normal: the context's axis 0, 1 or 2. */
    normal: number;
    /** The part grabbed, for stud snapping (null if its geometry isn't loaded). */
    placing: Placing | null;
    pivot: Vector3;
    shownPivot: Vector3;
    /** The move previewed: a transform of the context's space (the identity for none). */
    moved: Mat;
    /** Whether a move would run into something (collision detection on), else null. */
    blocked: Blocker | null;
    op: Operation | null;
    /** The parts moving (ids): the selection (and, with ⇧, what is joined to it and stacked on it). */
    moving: Set<number>;
    /** The selection; what is joined to it and stacked on it, once asked; whether that comes too (⇧). */
    base: Set<number>;
    stacked: Set<number> | null;
    stack: boolean;
    graph: Graph;
    /** Their free connectors and those they could join, for joint snapping; null if none. */
    joints: { mine: Joinable[]; theirs: { c: Joinable; id: number }[] } | null;
    /** Blockers that let them into the part they join (by its id), once asked. */
    joinedBlockers: Map<number, Blocker | null>;
    /** Whether a move would put a gear dragged into another (always checked when snapping to a joint), if any is dragged. */
    gearClash: ((moved: Mat) => boolean) | null;
    /**
     * What rides on track among what is dragged (the selection's train motor, or its bogies: see trainDragged), its
     * wheels and where its frame was, and the track but what moves: it goes onto that, if near.
     */
    train: { wheels: { axles: [number, number]; contact: number }; m: Mat; net: TrackNet } | null;
  } | null = null;

  /**
   * The library's flexible parts of fixed lengths (tubes, hoses), for the part
   * tubing cut to length counts as (see pathFile.countedTube). Set by the app.
   */
  flexCandidates: () => readonly Candidate[] = () => [];
  /** The library's plain bricks, plates and tiles (see core/document/replaceParts), the one to use of each size first. Set by the app. */
  basicParts: () => readonly { file: string; description: string }[] = () => [];
  /** The colours a part was made in (LDraw codes), or null if that isn't known. Set by the app. */
  madeIn: (file: string) => ReadonlySet<number> | null = () => null;
  /** Called when a replacement shown (see previewReplacement) ends, kept or not. */
  onReplacementEnded: () => void = () => {};
  /** A replacement being shown: the parts it replaces (selected again if it isn't kept), and the edit showing it. */
  private replaceEdit: { ids: number[]; op: Operation | null } | null = null;
  /** Library files' text, by normalised name (null for those it hasn't): to read a part made of links. Set by the app. */
  partTexts: (names: string[]) => Promise<Map<string, string | null>> = async (names) => new Map(names.map((n) => [n, null]));
  /** Parts read for a layout of links (see core/flex/layout.ts): null for those that aren't. */
  private readonly layouts = new Map<string, LinkLayout | null>();
  /** Movable parts' movements, by the part number their shapes go by ("2793c01"), once read (null: it doesn't move). */
  private readonly movements = new Map<string, { mechanism: Mechanism; description: string } | null>();
  /** Library parts read for being a "~Moved to" stub of a movable part's first shape: the part number, else null. */
  private readonly movedStubs = new Map<string, string | null>();
  /** Movements and stubs being read. */
  private readonly readingMovable = new Set<string>();
  /** The pose being dragged (Properties' slider): its edit so far, made again each step and one undo step at the end. */
  private poseEdit: {
    op: Operation | null;
    /** How far its pieces go towards values before they'd run into something (collision detection), once asked; null: all the way. */
    fits?: ((to: readonly number[]) => number[]) | null;
    /** Whether they stopped short of the values asked for. */
    stopped?: boolean;
    /** What rides on its moving pieces (see poseRiders), once asked. */
    riders?: Riders;
  } | null = null;
  /**
   * The handles on the one movable part selected, one for each joint: where
   * each is along its way at each value, and where it is now (the context's
   * space); which one's way is drawn. Else null.
   */
  private poseHandle: {
    /** What the handles turn: a movable part's pieces, or (no movable part selected) the selected part's joints. */
    kind: "pose" | "joint";
    ref: number;
    /** Each handle's way; `joint`: which of the selected part's joints it turns (else its own index). */
    joints: { values: number[]; points: Vector3[]; at: Vector3; joint?: number }[];
    shown: number;
  } | null = null;
  /** The handle being dragged: its joint, and its way as it was when the drag started. */
  private poseDrag: { kind: "pose" | "joint"; joint: number; values: number[]; points: Vector3[] } | null = null;
  /** A joint being turned: which (of selectedJoints), the graph as it was, what turns, how far it may, the edit so far. */
  private jointEdit: {
    joint: number;
    graph: Graph;
    link: Link;
    side: "socket" | "peg";
    ids: Set<number>;
    /** The gears it drives (core/connect/gears): each group's ids, the line it turns about, and by how much of the joint's turn; null if they jam. */
    driven: { ids: Set<number>; centre: number[]; axis: number[]; factor: number }[] | null;
    range: [number, number];
    /** Where it clicks (a click hinge: degrees), if it only stays there: turned to the nearest. */
    stops?: readonly number[];
    /** Where it was last turned to (degrees): for a joint that goes right round, not kept within ±180, so a turn past 180 goes on. */
    target: number;
    fits: ((to: number) => number) | null;
    op: Operation | null;
    stopped: boolean;
  } | null = null;
  /** The angle a joint was last turned to, as Properties shows it (−180 left at −180, not 180), by its parts' ids ("socket:peg"). */
  private jointShown: { key: string; value: number } | null = null;
  /** A train motor's wheels being turned (Properties): it, where they were (degrees), where they're going; the edit so far. */
  private wheelEdit: {
    ride: Ride & { place: TrackPlace };
    from: number;
    target: number;
    op: Operation | null;
    state: TrainState | null;
    stopped: boolean;
  } | null = null;
  /** Each motor's speed (rpm, by its reference's id; the way: its output's), where it isn't its own (motors.json). */
  private motorSpeeds = new Map<number, number>();
  /**
   * The motors running (see runMotors): the graph as it was, each motor's
   * output joint, what it turns and the gears it drives, how far it has
   * turned; the edit so far (put back when they stop); the next frame.
   */
  private motorRun: {
    graph: Graph;
    drives: {
      id: number;
      link: Link;
      side: "socket" | "peg";
      way: 1 | -1;
      ids: Set<number>;
      driven: { ids: Set<number>; centre: number[]; axis: number[]; factor: number }[];
      angle: number;
    }[];
    /** The train motors on track: each with what goes with it, and how far it has gone. */
    trains: (Ride & { place: TrackPlace; gone: number })[];
    last: number | null;
    op: Operation | null;
    frame: number;
  } | null = null;
  /** Something the UI shows changed (document, selection, sync stats, file name). */
  onChange: () => void = () => {};
  /** A move didn't happen: it would have put parts into others (collision detection). */
  onBlocked: (message: string) => void = () => {};
  /** Loading progress, or null when done. */
  onProgress: (message: string | null) => void = () => {};
  /** A right-click in a view, after it has selected what it was on (if that wasn't selected): to show a menu. */
  onContextMenu: (event: MouseEvent) => void = () => {};

  constructor() {
    this.viewer = new Viewer();
    this.geometry = new GeometryClient();
    // Worker progress is shown while a model loads; parts fetched later (the ground, a new part) load quietly.
    this.geometry.onProgress = (m) => this.loading && this.onProgress(m);
    this.sync = new SceneSync(this.viewer, this.geometry, () => this.doc);
    this.sync.hidden = (key) =>
      this.drawing
        ? this.pastStep(key) || (this.drawing.model !== null && !key.startsWith(`${this.drawing.model}/`))
        : this.isHidden(key) || this.pastStep(key);
    this.sync.onSynced = (r) => {
      this.lastSync = r;
      this.updateSelectionBox();
    };
    this.viewer.onPick = (hit, e) => this.handlePick(hit, e);
    this.viewer.onContextPick = (hit, e) => {
      // On a part of the context that isn't selected: it alone is selected. Elsewhere the selection stays.
      this.endReplacement(false);
      const child = hit ? childInContext(hit.key, this.context) : null;
      if (child !== null && !this.selection.has(child)) this.select([child]);
      this.onContextMenu(e);
    };
    // ⇧-drag a box: add what it takes to the selection (⌥, ⌃ or ⌘: take it away). A submodel counts as one thing.
    this.viewer.onBoxSelect = (box) => {
      this.endReplacement(false);
      this.select(
        this.viewer.groupsInBox(box, (key) => childInContext(key, this.context)),
        box.remove ? "remove" : "add",
      );
    };
    this.viewer.gizmoListener = {
      start: (h) => this.startGizmo(h),
      drag: (_handle, value, stack) => this.dragGizmo(value, stack),
      end: (commit) => this.endGizmo(commit),
    };
    this.viewer.pathHandleListener = {
      // (A movable part's handle, or else a flexible part's path point.)
      pick: (i) => (this.poseHandle ? undefined : this.pickPathPoint(i)),
      start: (i, ray) => (this.poseHandle ? this.startPoseDrag(i) : this.startPointDrag(i, ray)),
      drag: (ray, free) => (this.poseDrag ? this.dragPose(ray, free) : this.dragPoint(ray, free)),
      end: (commit) => (this.poseDrag ? this.endPoseDrag(commit) : this.endPointDrag(commit)),
    };
    this.viewer.partDragListener = {
      grabs: (key) => this.inSelection(key),
      start: (point, ray, key) => this.startPartDrag(point, ray, key),
      drag: (ray, free, stack) => this.dragPart(ray, free, stack),
      end: (commit) => this.endPartDrag(commit),
    };
  }

  dispose() {
    this.stopMotors(false);
    this.viewer.dispose();
    this.geometry.dispose();
  }

  get dirty() {
    return this.history.dirty;
  }

  get text() {
    // (As it is with the motors stopped: where they have turned things isn't kept.)
    const run = this.motorRun?.op;
    run?.revert(this.doc);
    const text = writeDocument(this.doc);
    run?.apply(this.doc);
    return text;
  }

  // ---- Documents ----------------------------------------------------------------

  async newDocument(name = "untitled.ldr") {
    await this.load(emptyDocument(name), name, null);
  }

  /** A new document nobody has touched: opening a file can take its place. */
  get pristine(): boolean {
    return (
      this.path === null && !this.dirty && !this.history.canUndo && refsOf(this.doc.files[0]).length === 0 && this.doc.files.length <= 1
    );
  }

  async open(text: string, name: string, path: string | null) {
    await this.load(parseDocument(text, name), name, path);
  }

  private async load(doc: LdrDocument, name: string, path: string | null) {
    this.stopMotors(false);
    this.doc = doc;
    this.docId = crypto.randomUUID();
    this.name = name;
    this.path = path;
    this.history = new History(() => this.doc);
    this.selection.clear();
    this.hidden.clear();
    this.shownStep = null;
    this.stepCache = null;
    this.orderCache = null;
    this.viewer.setFaded(null);
    this.pivotPoint = null;
    this.context = [];
    this.viewer.setContext(null);
    this.sync.reset();
    this.loading = true;
    this.onProgress(`Loading ${name}…`);
    this.changed();
    try {
      await this.sync.sync();
      this.viewer.frameModel();
      void this.sync.prepare([INDICATOR_PART]).catch(() => undefined);
    } finally {
      this.loading = false;
      this.onProgress(null);
      this.changed();
    }
    await this.reloadGround();
  }

  /**
   * The library changed: a new geometry worker, and the document drawn again
   * from it. The document, selection and undo history stay as they are.
   */
  async reloadLibrary() {
    // Let a sync in progress finish with the worker it started with.
    await this.sync.idle();
    const old = this.geometry;
    this.geometry = new GeometryClient();
    this.geometry.onProgress = (m) => this.loading && this.onProgress(m);
    this.sync.useGeometry(this.geometry);
    old.dispose();
    this.loading = true;
    this.onProgress("Loading parts from the new library…");
    try {
      await this.sync.sync();
      void this.sync.prepare([INDICATOR_PART]).catch(() => undefined);
    } finally {
      this.loading = false;
      this.onProgress(null);
      this.changed();
    }
    await this.reloadGround();
  }

  /** After a successful save. */
  saved(path: string) {
    this.path = path;
    this.name = path.split(/[\\/]/).pop() ?? path;
    this.history.markSaved();
    this.changed();
  }

  // ---- Edits ----------------------------------------------------------------------

  private changed() {
    this.onChange();
  }

  private async afterEdit() {
    // Leave submodels that no longer exist (undone away, or deleted), then drop selected references that are gone.
    const valid = resolveContext(this.doc, this.context).refs.length;
    if (valid < this.context.length) {
      this.context = this.context.slice(0, valid);
      this.selection.clear();
    }
    const live = indexRefs(this.doc);
    for (const id of [...this.selection]) if (!live.has(id)) this.selection.delete(id);
    // The step shown was of a submodel that is gone (or no longer used): show every step.
    if (this.shownStep && !this.buildOrder().ofFile.has(this.shownStep.file)) this.shownStep = null;
    this.changed();
    await this.sync.sync();
    this.updateFaded();
    this.updateSelectionBox();
    this.readJointParts();
    this.changed();
  }

  apply(op: Operation) {
    this.stopMotors(false);
    this.history.apply(op);
    void this.afterEdit();
  }

  undo() {
    this.endReplacement(false);
    this.stopMotors(false);
    if (this.history.undo()) void this.afterEdit();
  }

  redo() {
    this.endReplacement(false);
    this.stopMotors(false);
    if (this.history.redo()) void this.afterEdit();
  }

  // ---- Context ----------------------------------------------------------------------

  private resolved(): ResolvedContext {
    return resolveContext(this.doc, this.context);
  }

  /** The submodels entered, outermost first, for the breadcrumb. */
  contextTrail(): { id: number; name: string }[] {
    return this.resolved().refs.map((r) => ({ id: r.id, name: contextName(r) }));
  }

  /** Edits a submodel of the current context (a reference to it in the context's file). */
  enterSubmodel(id: number) {
    const ref = refsOf(this.resolved().file).find((r) => r.id === id);
    if (!ref || !submodelOf(this.doc, ref)) return false;
    if (flattens(compose(this.resolved().m, ref.m))) {
      this.onBlocked(`This copy of ${contextName(ref)} is placed flattened (squashed to no depth): edit it in another copy.`);
      return false;
    }
    this.setContext([...this.context, id], []);
    return true;
  }

  /** Back out to `depth` submodels deep (0: the main model), selecting the submodel just left. */
  leaveTo(depth: number) {
    if (depth >= this.context.length) return;
    this.setContext(this.context.slice(0, depth), [this.context[depth]]);
  }

  /** Back out one level. */
  leaveSubmodel() {
    this.leaveTo(this.context.length - 1);
  }

  /** Enters a context by path (e.g. from the model tree), selecting `select` in it. */
  setContext(path: number[], select: number[]) {
    const next = path.slice(0, resolveContext(this.doc, path).refs.length);
    const moved = next.join("/") !== this.context.join("/");
    if (moved) this.pivotPoint = null; // it was in the old context's space
    this.context = next;
    if (moved && this.shownStep !== null) {
      // With a step shown, show one of the new context's own: the first
      // from the step shown on (leaving a submodel: the step that places it),
      // else its last (entering one built earlier: all of it).
      this.shownStep = this.stepOfContextFrom(this.currentStep ?? 1);
      void this.afterEdit();
    }
    this.selection.clear();
    for (const id of select) this.selection.add(id);
    this.updateSelectionBox();
    this.changed();
  }

  // ---- Selection ------------------------------------------------------------------

  /** Placement keys drawn for the selected references (in the context's copy). */
  private selectedKeys(): string[] {
    if (this.selection.size === 0) return [];
    return this.sync.placements.filter((p) => this.selection.has(childInContext(p.key, this.context) ?? NaN)).map((p) => p.key);
  }

  private updateSelectionBox() {
    this.viewer.setContext(contextKey(this.context));
    this.viewer.setSelection(this.selectedKeys());
    this.updatePathHandles();
    this.updateGizmo();
  }

  /** The transform gizmo on the selection, with the context's axes; hidden with nothing selected. */
  private updateGizmo() {
    // (Showing a replacement: nothing to drag.)
    if (this.replaceEdit) return this.viewer.setGizmo(null);
    const point = this.editedPoint();
    if (point) return this.viewer.setGizmo(point);
    const refs = this.selectedRefs();
    if (refs.length === 0) return this.viewer.setGizmo(null);
    const m = this.resolved().m;
    const p = this.gizmoEdit?.shownPivot ?? this.partDrag?.shownPivot ?? this.pivotOf(refs);
    const origin = new Vector3(
      m[0] * p.x + m[1] * p.y + m[2] * p.z + m[9],
      m[3] * p.x + m[4] * p.y + m[5] * p.z + m[10],
      m[6] * p.x + m[7] * p.y + m[8] * p.z + m[11],
    );
    this.viewer.setGizmo({ origin, basis: m.slice(0, 9) });
  }

  /** What the selection turns about, in the context's space (see PivotMode). */
  private pivotOf(refs: PartRef[]): Vector3 {
    if (this.pivotPoint) return this.pivotPoint.clone();
    const origin = (r: PartRef) => new Vector3(r.m[9], r.m[10], r.m[11]);
    if (this.pivotMode === "origin") {
      // The part selected first (the selection keeps the order things were selected in).
      const first = this.selection.values().next().value;
      return origin(refs.find((r) => r.id === first) ?? refs[0]);
    }
    if (this.pivotMode === "auto" && refs.length === 1) return origin(refs[0]);
    return this.centreOf(refs);
  }

  /** Where the selection is, for the Properties panel: one part's origin, or the centre of several. */
  private positionOf(refs: PartRef[]): Vector3 {
    return refs.length === 1 ? new Vector3(refs[0].m[9], refs[0].m[10], refs[0].m[11]) : this.centreOf(refs);
  }

  /** The centre of the selection's bounds, in the context's space. */
  private centreOf(refs: PartRef[]): Vector3 {
    const box = this.viewer.boundsOf(this.selectedKeys());
    if (box.isEmpty()) return new Vector3(refs[0].m[9], refs[0].m[10], refs[0].m[11]);
    const c = box.getCenter(new Vector3());
    return new Vector3(...pointInContext(this.resolved().m, [c.x, c.y, c.z]));
  }

  /**
   * Picks the pivot: the next click on the model (snapped to the grid's
   * lattice while snapping is on). Resolves to whether one was picked.
   */
  async pickPivot(): Promise<boolean> {
    const p = await this.viewer.pickPoint();
    if (!p) return false;
    const local = new Vector3(...pointInContext(this.resolved().m, [p.x, p.y, p.z]));
    const g = this.placeSteps();
    const snap = (v: number, step: number) => clean(Math.round(v / step) * step);
    this.pivotPoint = new Vector3(snap(local.x, g.across), snap(local.y, g.vertical), snap(local.z, g.across));
    this.updateGizmo();
    this.changed();
    return true;
  }

  /** Puts the gizmo where the pivot now is (after the pivot setting changes). */
  refreshGizmo() {
    this.updateGizmo();
  }

  /** Back to the pivot setting (⌥P). */
  clearPivot() {
    if (!this.pivotPoint) return;
    this.pivotPoint = null;
    this.updateGizmo();
    this.changed();
  }

  /** Frames the selection in the active view (F); with nothing selected, the model. */
  frameSelection() {
    const keys = this.selectedKeys();
    if (keys.length === 0) return this.frame();
    this.viewer.frameKeys(keys);
  }

  select(ids: Iterable<number>, mode: SelectMode = "replace") {
    if (mode === "replace") this.selection.clear();
    for (const id of ids) {
      if (mode === "remove" || (mode === "toggle" && this.selection.has(id))) this.selection.delete(id);
      else this.selection.add(id);
    }
    this.updateSelectionBox();
    this.changed();
  }

  /** Selects everything in the context that isn't hidden. */
  selectAll() {
    this.select(
      refsOf(this.resolved().file)
        .filter((r) => this.isShown(this.pathOf(r.id)))
        .map((r) => r.id),
    );
  }

  selectNone() {
    this.select([]);
  }

  /** Selects what isn't selected in the context, and deselects what is. Hidden parts stay out of it. */
  /** How many references Select All would select: those of the file being edited that are shown. */
  get selectableCount(): number {
    return refsOf(this.resolved().file).filter((r) => this.isShown(this.pathOf(r.id))).length;
  }

  invertSelection() {
    this.select(
      refsOf(this.resolved().file)
        .filter((r) => !this.selection.has(r.id) && this.isShown(this.pathOf(r.id)))
        .map((r) => r.id),
    );
  }

  /**
   * Selects every reference in the context whose colour, part, or both match
   * one of the selected ones. With several colours or parts selected, any of
   * them matches. Nothing selected: nothing to match. Resolves to how many
   * are selected.
   */
  selectSame(by: "colour" | "part" | "both"): number {
    const chosen = this.selectedRefs();
    if (chosen.length === 0) return 0;
    const keyOf = (r: PartRef) => {
      const file = normaliseName(r.file);
      return by === "colour" ? `${r.color}` : by === "part" ? file : `${r.color} ${file}`;
    };
    const wanted = new Set(chosen.map(keyOf));
    this.select(
      refsOf(this.resolved().file)
        .filter((r) => wanted.has(keyOf(r)) && this.isShown(this.pathOf(r.id)))
        .map((r) => r.id),
    );
    return this.selection.size;
  }

  // ---- Steps ------------------------------------------------------------------------
  // Building steps run across the whole document in build order (see
  // core/document/buildOrder.ts): a submodel's own steps come just before the
  // step that first places it. Each is a step of one file, and showing it
  // edits that file (in the copy being built), so new and pasted parts go
  // into it. With a step shown, later steps' parts aren't drawn (as hidden
  // ones aren't) and earlier ones can be faded.

  /** The context file's own steps. */
  steps(): Steps {
    const context = this.context.join("/");
    const c = this.stepCache;
    if (c && c.version === this.history.version && c.context === context) return c.steps;
    const steps = stepsOf(this.resolved().file.lines);
    this.stepCache = { version: this.history.version, context, steps };
    return steps;
  }

  /** The document's build order. */
  buildOrder(): BuildOrder {
    const c = this.orderCache;
    if (c && c.version === this.history.version) return c.order;
    const order = buildOrder(this.doc);
    this.orderCache = { version: this.history.version, order };
    return order;
  }

  /** How many steps the whole model has, every submodel's included. */
  get stepCount(): number {
    return Math.max(1, this.buildOrder().steps.length);
  }

  /** The step shown (of the whole model, from 1), or null for all. */
  get currentStep(): number | null {
    return this.shownStep === null ? null : globalStep(this.buildOrder(), this.shownStep.file, this.shownStep.step);
  }

  /** The step shown as a step of the context's file, or null when all are shown (or it's another file's). */
  private get localStep(): number | null {
    const s = this.shownStep;
    if (s === null || s.file !== this.resolved().file.key) return null;
    return Math.min(s.step, this.steps().count);
  }

  /** Number steps in dot notation (1, 1.1, 1.2, 2) rather than 1 to n through the whole model. */
  nestedStepNumbers = false;

  /** How step `k` (of the whole model) is numbered: "11", or "9.3.2" in dot notation. */
  stepLabel(k: number): string {
    return this.nestedStepNumbers ? (this.buildOrder().nested[k - 1] ?? String(k)) : String(k);
  }

  /** The file and local step of a global step, and the file's name. */
  stepInfo(k: number): { file: string; name: string; step: number; count: number; main: boolean } | null {
    const order = this.buildOrder();
    const s = order.steps[k - 1];
    if (!s) return null;
    const f = this.doc.files.find((x) => x.key === s.file);
    return {
      file: s.file,
      name: f?.name ?? s.file,
      step: s.step,
      count: order.ofFile.get(s.file)?.length ?? 1,
      main: f === this.doc.files[0],
    };
  }

  /** The global number of a reference's step in the context's file. */
  globalStepOf(id: number): number {
    return this.buildOrder().addedAt.get(id) ?? 1;
  }

  /** The context file's step to show, at global step `k` or after (else its last). */
  private stepOfContextFrom(k: number): { file: string; step: number } | null {
    const file = this.resolved().file.key;
    const numbers = this.buildOrder().ofFile.get(file);
    if (!numbers) return null;
    const i = numbers.findIndex((n) => n >= k);
    return { file, step: i === -1 ? numbers.length : i + 1 };
  }

  /** The step drawn: the one shown, or while drawing instructions, theirs (see instructionPicture). */
  private get drawnStep(): number | null {
    return this.drawing ? this.drawing.step : this.currentStep;
  }

  /** Whether a copy is in a step after the one shown. */
  pastStep(key: string): boolean {
    const shown = this.drawnStep;
    return shown !== null && !shownAt(this.buildOrder(), key, shown);
  }

  /** Whether a copy was added before the step shown (it, or the submodel copy it is in). */
  private earlierStep(key: string): boolean {
    const shown = this.drawnStep;
    return shown !== null && !addedIn(this.buildOrder(), key, shown);
  }

  private readonly fadeEarlier = (key: string) => this.earlierStep(key);

  private updateFaded() {
    const fade = this.drawing ? this.drawing.fade : this.fadeEarlierSteps;
    this.viewer.setFaded(this.drawnStep !== null && fade ? this.fadeEarlier : null);
  }

  /**
   * Shows the model up to step `n` of the whole model (clamped to the steps
   * there are), or all of it (null). A step of a submodel edits that
   * submodel, in the copy being built.
   */
  setStep(n: number | null) {
    if (n === null) {
      if (this.shownStep === null) return;
      this.shownStep = null;
      return this.hiddenChanged();
    }
    const order = this.buildOrder();
    const k = Math.max(1, Math.min(Math.round(n), order.steps.length));
    const s = order.steps[k - 1];
    if (!s) return;
    if (this.shownStep && this.currentStep === k) return;
    this.shownStep = { file: s.file, step: s.step };
    if (s.file !== this.resolved().file.key) {
      this.setContext(order.buildPath.get(s.file) ?? [], []);
      void this.afterEdit();
      return;
    }
    this.hiddenChanged();
  }

  // ---- Building instructions ----------------------------------------------------------
  // Drawn in the views, a step at a time, in place of the step shown: each
  // submodel alone, in its built copy, and every part (hidden ones too).

  /** While drawing instructions: the step drawn (null: all), the copy drawn alone (null: everything), and whether earlier steps fade. */
  private drawing: { step: number | null; model: string | null; fade: boolean } | null = null;
  /** While drawing instructions: what frames each model, its parts' corners (see Viewer.cornersOf) by part, by copy key path ("" for the main model). */
  private drawingCorners = new Map<string, { key: string; corners: Vector3[] }[]>();

  /** The steps of the instructions (see core/document/instructions.ts). */
  instructionSteps(): InstructionStep[] {
    return instructionSteps(this.doc, this.buildOrder(), this.sync.placements);
  }

  /** Starts drawing instructions: everything drawn, to measure each model built. */
  async beginInstructions(): Promise<void> {
    this.drawing = { step: null, model: null, fade: false };
    await this.afterEdit();
    this.drawingCorners.clear();
    const keys = this.sync.placements.map((p) => p.key);
    const cornersOf = (ks: string[]) => ks.map((key) => ({ key, corners: this.viewer.cornersOf([key]) }));
    this.drawingCorners.set("", cornersOf(keys));
    for (const s of this.instructionSteps()) {
      if (s.model === null || this.drawingCorners.has(s.model)) continue;
      const prefix = `${s.model}/`;
      this.drawingCorners.set(s.model, cornersOf(keys.filter((k) => k.startsWith(prefix))));
    }
  }

  /** What frames a model (null: the main one) as built by global step `step`: its parts' corners. */
  private framing(model: string | null, step: number | null): Vector3[] {
    const order = this.buildOrder();
    const parts = this.drawingCorners.get(model ?? "") ?? [];
    const built = parts.filter((p) => step === null || shownAt(order, p.key, step));
    // (A model with nothing built yet is framed as it will be.)
    return (built.length ? built : parts).flatMap((p) => p.corners);
  }

  /**
   * How big a model (null: the main one) shows as built by global step
   * `step`, framed (see Viewer.framedExtent), in LDraw units: as the view
   * sees it, or turned by `turn`.
   */
  instructionExtent(model: string | null, step: number, turn: StepTurn | null = null): { width: number; height: number } {
    return this.viewer.framedExtent(this.framing(model, step), turn);
  }

  /**
   * A picture of the instructions: the model up to global step `step`
   * (null: all of it), copy `model` alone (null: everything), framed to
   * fill the picture as that model is built by step `frame` (null: when
   * finished), so the pictures framed alike match; as the view sees it, or
   * turned by `turn` (the step's ROTSTEP).
   */
  async instructionPicture(
    step: number | null,
    model: string | null,
    fade: boolean,
    width: number,
    height: number,
    frame = step,
    turn: StepTurn | null = null,
  ) {
    this.drawing = { step, model, fade };
    await this.afterEdit();
    this.viewer.setContext(null);
    this.viewer.setSelection([]);
    const corners = this.drawingCorners.size ? this.framing(model, frame) : this.viewer.cornersOf(this.sync.placements.map((p) => p.key));
    return this.viewer.renderFramed(corners, width, height, turn);
  }

  /** Back to the step shown, and the parts hidden, as before the instructions. */
  async endInstructions() {
    this.drawing = null;
    this.drawingCorners.clear();
    await this.afterEdit();
  }

  /** Moves the step shown by `d` (from all steps: to the last, then back from there). */
  stepBy(d: number) {
    const from = this.currentStep ?? this.stepCount + (d < 0 ? 0 : -1);
    this.setStep(from + d);
  }

  setFadeEarlierSteps(on: boolean) {
    this.fadeEarlierSteps = on;
    this.updateFaded();
    this.changed();
  }

  /** Where a new part goes: the end of the step shown, or of the last step. */
  private insertIndex(): number {
    return stepEnd(this.resolved().file.lines, this.localStep ?? this.steps().count);
  }

  private reorder(label: string, after: DocLine[]) {
    const f = this.resolved().file;
    this.apply(new ReorderLines(label, f.key, f.lines.slice(), after));
  }

  /** Adds an empty step after the one shown (or after the last), and shows it. */
  insertStepAfter() {
    const n = this.localStep ?? this.steps().count;
    this.shownStep = { file: this.resolved().file.key, step: n + 1 };
    this.reorder("Insert Step", withStepAfter(this.resolved().file.lines, n));
  }

  /** Adds an empty step before the one shown (or before the last), and shows it. */
  insertStepBefore() {
    const n = this.localStep ?? this.steps().count;
    this.shownStep = { file: this.resolved().file.key, step: n };
    this.reorder("Insert Step", withStepBefore(this.resolved().file.lines, n));
  }

  /** Removes the step shown (or the last): its parts join the step before it (step 1's join step 2). */
  removeStep() {
    if (this.steps().count < 2) return;
    const n = this.localStep ?? this.steps().count;
    if (this.shownStep !== null) this.shownStep = { file: this.resolved().file.key, step: Math.max(1, n - 1) };
    this.reorder("Remove Step", withoutStep(this.resolved().file.lines, n));
  }

  // ---- A step's view (ROTSTEP) ------------------------------------------------------
  // A step can be seen with the model turned (core/document/rotstep.ts): in
  // the instructions, and in a view when asked to look from it. Moving the
  // view doesn't change it; only Use This View (or typing angles) does.

  /** The file and local step of the step shown, or null when all are shown. */
  private shownStepFile(): { file: ModelFile; step: number; k: number } | null {
    const k = this.currentStep;
    const info = k === null ? null : this.stepInfo(k);
    const file = info && this.doc.files.find((f) => f.key === info.file);
    return info && file && k !== null ? { file, step: info.step, k } : null;
  }

  /**
   * The view of the step shown: what its own ending line says (`own`: a
   * ROTSTEP, END, or null for a plain STEP), how it is seen (`turn`: that, or
   * the turn of an earlier step it keeps, which `from` numbers), and its
   * number. Null when all steps are shown.
   */
  stepView(): { label: string; own: StepView; turn: StepTurn | null; from: string | null } | null {
    const shown = this.shownStepFile();
    if (!shown) return null;
    const { file, step, k } = shown;
    const own = stepViewOf(file.lines, step);
    const turn = stepTurns(file.lines)[step - 1] ?? null;
    let from: string | null = null;
    if (own === null && turn) {
      for (let j = step - 1; j >= 1 && from === null; j--) {
        if (stepViewOf(file.lines, j) === null) continue;
        const global = this.buildOrder().ofFile.get(file.key)?.[j - 1];
        from = global === undefined ? String(j) : this.stepLabel(global);
      }
    }
    return { label: this.stepLabel(k), own, turn, from };
  }

  /** Sets how the step shown is seen (see StepView): one undo step. */
  setStepView(view: StepView) {
    const shown = this.shownStepFile();
    if (!shown) return;
    const { file, step } = shown;
    const after = withStepView(file.lines, step, view);
    if (after.length === file.lines.length && after.every((l, i) => l === file.lines[i])) return;
    this.apply(new ReplaceFileLines("Step View", file.key, after));
  }

  /** The step shown is seen as the active view sees the model now (an ABS ROTSTEP, to the degree). */
  useViewForStep() {
    const m = this.viewer.activeViewTurn();
    if (!m) return;
    const [x, y, z] = turnAngles(m).map((a) => Math.round(a) + 0);
    this.setStepView({ x, y, z, mode: "ABS" });
  }

  /** Turns the active view to see the model as the step shown is seen (with no turn, the default view). */
  lookFromStepView() {
    const view = this.stepView();
    if (view) this.viewer.lookFromTurn(view.turn);
  }

  /**
   * Deletes step `k` (of the whole model) with its parts and submodel copies,
   * in whichever file it is a step of: one undo step. A file's only step
   * loses its parts but stays. The step shown keeps showing the same parts.
   */
  deleteStep(k: number) {
    const info = this.stepInfo(k);
    const file = info && this.doc.files.find((f) => f.key === info.file);
    if (!info || !file) return;
    const n = info.step;
    const { stepOf, count } = stepsOf(file.lines);
    const ids = refsOf(file)
      .filter((r) => stepOf.get(r.id) === n)
      .map((r) => r.id);
    const kept = file.lines.filter((l) => l.kind !== "ref" || !ids.includes(l.id));
    const after = withoutStep(kept, n);
    if (ids.length === 0 && after.length === kept.length) return;
    // Later steps of the file move up one; showing this one shows the one before.
    const s = this.shownStep;
    if (s && s.file === file.key && count > 1 && s.step >= n) this.shownStep = { file: file.key, step: Math.max(1, s.step - 1) };
    const label = "Delete Step";
    const ops: Operation[] = [];
    if (ids.length) ops.push(new RemoveRefs(label, ids));
    if (after.length !== kept.length) ops.push(new ReorderLines(label, file.key, kept, after));
    this.apply(new Compound(label, ops));
  }

  /**
   * Moves the selection to the step shown, or each part to the step before
   * or after its own. Moving past the step shown shows that step, so the
   * parts stay in view.
   */
  moveSelectionToStep(where: "shown" | "previous" | "next") {
    const refs = this.selectedRefs();
    const shown = this.localStep;
    if (refs.length === 0 || (where === "shown" && shown === null)) return;
    const { stepOf, count } = this.steps();
    const moves = new Map<number, number>();
    for (const r of refs) {
      const from = stepOf.get(r.id) ?? 1;
      const to = where === "shown" ? shown! : Math.max(1, Math.min(from + (where === "next" ? 1 : -1), count));
      if (to !== from) moves.set(r.id, to);
    }
    if (moves.size === 0) return;
    if (shown !== null) this.shownStep = { file: this.resolved().file.key, step: Math.max(shown, ...moves.values()) };
    const label = where === "shown" ? "Move to Step" : where === "next" ? "Move to Next Step" : "Move to Previous Step";
    this.reorder(label, withRefsInSteps(this.resolved().file.lines, moves));
  }

  /** The step the selection is in, when it is all in one step of the file being edited; else null. */
  selectionStep(): number | null {
    const refs = this.selectedRefs();
    if (refs.length === 0) return null;
    const { stepOf } = this.steps();
    const steps = new Set(refs.map((r) => stepOf.get(r.id) ?? 1));
    return steps.size === 1 ? [...steps][0] : null;
  }

  /** Moves the selection, all in one step, to the top or the bottom of that step, in its order: one undo step. */
  moveSelectionInStep(edge: "top" | "bottom") {
    if (this.selectionStep() === null) return;
    const lines = this.resolved().file.lines;
    const after = withRefsAtStepEdge(lines, this.selection, edge);
    if (after.every((l, i) => l === lines[i])) return;
    this.reorder(edge === "top" ? "Move to Top of Step" : "Move to Bottom of Step", after);
  }

  /**
   * Moves references of the file being edited (by id) to another place in
   * it (the Model Tree's drag and drop), keeping their order: one undo step.
   */
  moveRefs(ids: readonly number[], target: RefTarget) {
    const lines = this.resolved().file.lines;
    const after = withRefsMovedTo(lines, new Set(ids), target);
    if (after.length === lines.length && after.every((l, i) => l === lines[i])) return;
    this.reorder(ids.length === 1 ? "Move Part in List" : "Move Parts in List", after);
  }

  /**
   * Moves references of the file being edited (by id) into another file: the
   * submodel copy (or the main model) at `path`, or, with no path, a submodel
   * the model doesn't use (`fileKey`). They go at the end of step `step` of
   * that file, else at the end of its last step. Each keeps its place in the
   * model (seen through that copy) and the colour it showed. One undo step.
   * Resolves to null, or why it can't.
   */
  moveRefsInto(ids: readonly number[], target: { path: readonly number[] | null; fileKey?: string; step?: number | null }): string | null {
    const ctx = this.resolved();
    const refs = refsOf(ctx.file).filter((r) => ids.includes(r.id));
    if (refs.length === 0) return null;
    const into = target.path ? resolveContext(this.doc, target.path) : null;
    const file = into?.file ?? this.doc.files.find((f) => f.key === target.fileKey);
    if (!file) return null;
    if (file === ctx.file) return "They are in that file already: drag them within it to reorder them.";
    const loop = refs.find((r) => wouldContainItself(this.doc, file.key, r.file));
    if (loop) return `${loop.file.replace(/\.ldr$/i, "")} can't go into ${file.name.replace(/\.ldr$/i, "")}: it would contain itself.`;
    // The colour 16 takes: the last copy on the way that gives one (16: the main model's).
    const inherited = (path: readonly PartRef[]) => [...path].reverse().find((r) => r.color !== 16)?.color ?? 16;
    const from = inherited(ctx.refs);
    const keep = into ? from === inherited(into.refs) : from === 16;
    // Seen through the target copy: the context's space, then out of the copy's. An unused submodel has no copy: as they are.
    const toTarget = into ? compose(inverse(into.m), ctx.m) : IDENTITY;
    const moved = refs.map((r) => ({
      color: r.color === 16 && !keep && from !== 16 ? from : r.color,
      m: compose(toTarget, r.m).map(clean),
      file: r.file,
    }));
    const { count } = stepsOf(file.lines);
    const at = stepEnd(file.lines, Math.min(target.step ?? count, count));
    const label = refs.length === 1 ? "Move Part to Submodel" : "Move Parts to Submodel";
    this.history.apply(
      new Compound(label, [
        new RemoveRefs(
          label,
          refs.map((r) => r.id),
        ),
        new InsertRefs(label, file.key, moved, at),
      ]),
    );
    for (const r of refs) this.selection.delete(r.id);
    void this.afterEdit();
    return null;
  }

  // ---- Hide and show ---------------------------------------------------------------

  /** Whether a copy (by key path) is drawn: not hidden, and not in a step after the one shown. */
  isShown(key: string): boolean {
    return !this.isHidden(key) && !this.pastStep(key);
  }

  /** Whether a copy (by key path) is hidden: it, or something it is in. */
  isHidden(key: string): boolean {
    if (this.hidden.size === 0) return false;
    for (let i = key.indexOf("/"); i !== -1; i = key.indexOf("/", i + 1)) if (this.hidden.has(key.slice(0, i))) return true;
    return this.hidden.has(key);
  }

  /** Whether a copy is hidden itself (not only because something it is in is). */
  isHiddenItself(key: string): boolean {
    return this.hidden.has(key);
  }

  /** How many things are hidden (each hidden submodel counts once). */
  get hiddenCount(): number {
    return this.hidden.size;
  }

  /** A reference of the context's file as a key path. */
  private pathOf(id: number): string {
    return [...this.context, id].join("/");
  }

  /**
   * How the document is left, for reopening it so (see ViewState in
   * shared/viewState): what is hidden and selected, the submodel being
   * edited and the step shown, by position. The Model Tree and the cameras
   * are added by the caller.
   */
  viewState(): Pick<ViewState, "hidden" | "context" | "selection" | "shownStep"> {
    const context = positionsOf(this.doc, this.context) ?? [];
    const own = refsOf(this.resolved().file);
    return {
      hidden: [...this.hidden].map((k) => pathToPositions(this.doc, k)).filter((k): k is string => k !== null),
      context,
      selection: own.flatMap((r, i) => (this.selection.has(r.id) ? [i] : [])),
      shownStep: this.shownStep && { ...this.shownStep },
    };
  }

  /** Puts back a view state (see viewState), as far as it still fits the document. */
  applyViewState(s: Pick<ViewState, "hidden" | "context" | "selection" | "shownStep">) {
    this.hidden.clear();
    for (const k of s.hidden) {
      const key = pathFromPositions(this.doc, k);
      if (key !== null) this.hidden.add(key);
    }
    this.context = idsAt(this.doc, s.context) ?? [];
    this.viewer.setContext(contextKey(this.context));
    this.shownStep = s.shownStep && this.buildOrder().ofFile.has(s.shownStep.file) ? { ...s.shownStep } : null;
    const own = refsOf(this.resolved().file);
    this.selection.clear();
    for (const i of s.selection) {
      const r = own[i];
      if (r && this.isShown(this.pathOf(r.id))) this.selection.add(r.id);
    }
    void this.afterEdit();
  }

  private hiddenChanged() {
    // Hidden things can't stay selected.
    for (const id of [...this.selection]) if (!this.isShown(this.pathOf(id))) this.selection.delete(id);
    void this.afterEdit();
  }

  /** Hides the selection (H). */
  hideSelected() {
    if (this.selection.size === 0) return;
    for (const id of this.selection) this.hidden.add(this.pathOf(id));
    this.hiddenChanged();
  }

  /** Hides everything in the context but the selection (⇧H). */
  hideOthers() {
    if (this.selection.size === 0) return;
    for (const r of refsOf(this.resolved().file)) if (!this.selection.has(r.id)) this.hidden.add(this.pathOf(r.id));
    this.hiddenChanged();
  }

  /** Shows everything hidden (⌥H). */
  showAll() {
    if (this.hidden.size === 0) return;
    this.hidden.clear();
    this.hiddenChanged();
  }

  /** Hides or shows one copy by key path (the model tree's eye). */
  setHidden(key: string, hide: boolean) {
    if (hide === this.hidden.has(key)) return;
    if (hide) this.hidden.add(key);
    else this.hidden.delete(key);
    this.hiddenChanged();
  }

  /** Esc: select nothing; with nothing selected, leave the submodel being edited. */
  escape() {
    // Editing a path point: back to its part.
    if (this.pathPoint) return this.pickPathPoint(null);
    if (this.selection.size === 0 && this.context.length) this.leaveSubmodel();
    else this.selectNone();
  }

  /**
   * Click: select (in the context). Double-click a submodel: edit it.
   * Double-click outside the context (or on nothing): leave it, one level.
   * Double-click a part: orbit around that point. Double-click a selected
   * flexible part: a point on its path there (see addPathPoint).
   */
  private handlePick(hit: PickHit | null, e: MouseEvent) {
    this.endReplacement(false);
    const additive = e.shiftKey || e.metaKey || e.ctrlKey;
    const double = e.detail === 2;
    const child = hit ? childInContext(hit.key, this.context) : null;
    if (child === null) {
      if (double && this.context.length) this.leaveSubmodel();
      else if (!additive) this.selectNone();
      return;
    }
    if (double && !additive && this.enterSubmodel(child)) return;
    if (double && !additive && this.selection.size === 1 && this.selection.has(child) && this.addPathPoint(hit!.point)) return;
    if (double) this.viewer.centreOn(hit!.point);
    this.select([child], additive ? "toggle" : "replace");
  }

  /** The library part a reference's file is: itself, or a pose subfile's part (73983.dat for 73983-pose-1.ldr); null for a submodel. */
  libraryPartOf(file: string): string | null {
    const f = findFile(this.doc, file);
    return f ? (isPosedFile(f) ? readPose(f)!.part : null) : file;
  }

  /** The selected references, in document order. */
  selectedRefs() {
    return refsOf(this.resolved().file).filter((r) => this.selection.has(r.id));
  }

  /** Where the selected references are in the file being edited: their line numbers, in order. */
  selectionLines(): number[] {
    const out: number[] = [];
    this.resolved().file.lines.forEach((l, i) => {
      if (l.kind === "ref" && this.selection.has(l.id)) out.push(i);
    });
    return out;
  }

  // ---- Transforms --------------------------------------------------------------------

  /** The last move made by moveOp without chains resting on what's under them (a drag going on): its label and parts moved. */
  private unrested: { label: string; moved: Map<number, Mat> } | null = null;

  /** A drag's move (`op`) ended: made again with any chains it re-hung resting on what's under them (see moveOp). */
  private restAfterDrag(op: Operation): Operation {
    const last = this.unrested;
    this.unrested = null;
    if (!last) return op;
    op.revert(this.doc);
    const rested = this.moveOp(last.label, last.moved);
    rested.apply(this.doc);
    return rested;
  }

  /**
   * References of the file being edited moved (id -> new transform), as one
   * operation: with each flexible part whose ends are attached to a part
   * moving (see core/flex/attach.ts) re-routed to follow it. A flexible part
   * moving itself moves whole, its ends with it. A chain hangs again between
   * its ends, resting on what is under it unless `rest` is false (while a
   * drag goes on: quicker; see restAfterDrag).
   */
  private moveOp(label: string, moved: Map<number, Mat>, rest = true): Operation {
    this.unrested = rest ? null : { label, moved };
    const op = new UpdateRefs(label, this.doc, new Map([...moved].map(([id, m]) => [id, { m }])));
    const refs = this.resolved().file.lines.filter((l): l is PartRef => l.kind === "ref");
    const follow: Operation[] = [];
    const seen = new Set<string>();
    for (const flex of refs) {
      const file = findFile(this.doc, flex.file);
      if (!file || !isFlexibleFile(file) || seen.has(file.key) || moved.has(flex.id)) continue;
      seen.add(file.key);
      if (attachmentsOf(file).length === 0) continue;
      const points = followed(file, flex, refs, moved);
      if (!points) continue;
      // A chain hangs again between where its ends now are: its points between, where it hung before, don't stay.
      const hung = readPath(file)?.turns ? this.hungBetween(file, flex, points, moved, rest) : null;
      follow.push(new ReplaceFileLines(label, file.key, hung ?? reshape(file, points, {}, this.flexCandidates())));
    }
    follow.push(...this.followInside(label, moved, seen));
    return follow.length ? new Compound(label, [op, ...follow]) : op;
  }

  /**
   * A path file's lines (its flexible part `flex`, beside the parts in
   * `moved` moving: id -> new transform) with it hung (core/flex/hang.ts)
   * between the ends of `points`, as long as it is to be, its points between
   * replaced: resting on what is under it, the moving parts where they are
   * going, as Hang does (else through it). Null if it has no set length or
   * can't hang (its ends as far apart as it is long).
   */
  private hungBetween(
    file: ModelFile,
    flex: PartRef,
    points: readonly PathPoint[],
    moved: ReadonlyMap<number, Mat>,
    rest: boolean,
  ): DocLine[] | null {
    const length = flexStatus(file)?.target;
    if (!length) return null;
    const toModel = compose(this.resolved().m, flex.m);
    const down: V3 = [toModel[3], toModel[4], toModel[5]];
    const hung = drooped(points, length, down, true);
    if (!hung) return null;
    const base = withoutViaAttachments(file);
    const shape = (pts: PathPoint[]) => reshape(base, pts, {}, this.flexCandidates(), hung.length);
    // Let fall from where it was, its ends where they now are (held there as it settles).
    const path = rest ? readPath({ ...base, lines: reshape(base, points, {}, this.flexCandidates()) }) : null;
    if (!path) return shape(hung.points);
    const { lines, clear } = this.restingOn(
      base,
      hung.points,
      flex,
      shape,
      { down, length: hung.length, from: pathCurve(path) },
      null,
      this.movedSolids(moved),
    );
    return clear && this.keepsLength({ ...base, lines }) ? lines : shape(hung.points);
  }

  /** The parts placed, as placedSolids, with the references of the file being edited in `moved` (id -> new transform) where they are going. */
  private movedSolids(moved: ReadonlyMap<number, Mat>): { key: string; solid: Solid }[] {
    const c = this.resolved().m;
    const toContext = inverse(c);
    const refs = new Map(this.resolved().file.lines.flatMap((l) => (l.kind === "ref" ? [[l.id, l.m] as const] : [])));
    return this.placedSolids().map((p) => {
      const id = childInContext(p.key, this.context);
      const to = id === null ? undefined : moved.get(id);
      const from = id === null ? undefined : refs.get(id);
      if (!to || !from) return p;
      // How it moves, in model space: out of the context, undone where it was, done where it is going, back.
      const d = compose(c, compose(to, compose(inverse(from), toContext)));
      return { key: p.key, solid: { ...p.solid, m: compose(d, p.solid.m as Mat) } };
    });
  }

  /**
   * Re-routes flexible parts outside the submodel being edited whose points
   * are on parts in it that are moving (`moved`; see core/flex/attach.ts
   * followedInside): beside a reference to the submodel, in any file. Not
   * those in `seen` (already followed).
   */
  private followInside(label: string, moved: ReadonlyMap<number, Mat>, seen: Set<string>): Operation[] {
    const sub = this.resolved().file;
    if (this.context.length === 0) return [];
    const subRefs = refsOf(sub);
    const out: Operation[] = [];
    for (const f of this.doc.files) {
      if (f === sub || isFlexibleFile(f)) continue;
      const refs = refsOf(f);
      if (!refs.some((r) => normaliseName(r.file) === sub.key)) continue;
      for (const flex of refs) {
        const file = findFile(this.doc, flex.file);
        if (!file || !isFlexibleFile(file) || seen.has(file.key)) continue;
        if (!attachmentsOf(file).some((a) => a.part === sub.key && a.inner)) continue;
        const got = followedInside(file, flex, refs, sub.key, subRefs, moved);
        if (!got) continue;
        seen.add(file.key);
        out.push(new ReplaceFileLines(label, file.key, reshape(got.file, got.points, {}, this.flexCandidates())));
      }
    }
    return out;
  }

  /**
   * Changes the selected references' transforms. With `moved` (the change as
   * one transform of the context's space), with `stack` what is joined to the
   * selection and stacked on it goes with it (see carried); and collision detection may refuse it: false, and nothing changes.
   */
  private transformSelection(label: string, transform: (m: Mat) => Mat, moved?: Mat, stack = false): boolean {
    const refs = this.selectedRefs();
    if (refs.length === 0) return false;
    const ids = moved ? this.carried(stack) : new Set(refs.map((r) => r.id));
    const blocked = moved ? this.movingBlocker(ids) : null;
    if (moved && blocked?.(moved)) {
      const what = label === "Rotate" ? "Not turned" : "Not moved";
      this.onBlocked(`${what}: it would go into another part. (Collision detection is on, in the grid settings.)`);
      return false;
    }
    const changes = new Map(refs.map((r) => [r.id, transform(r.m)]));
    if (moved)
      for (const r of refsOf(this.resolved().file))
        if (ids.has(r.id) && !changes.has(r.id)) changes.set(r.id, compose(moved, r.m).map(clean));
    this.apply(this.moveOp(label, changes));
    return true;
  }

  /**
   * The selection and what goes with it when it moves: nothing more without
   * `stack`, and with it all it is joined to and what is stacked on that (see
   * connectedTo), by id.
   */
  private carried(stack: boolean): Set<number> {
    const graph = connect(this.jointNodes());
    const ids = new Set(this.selectedRefs().map((r) => r.id));
    if (stack) for (const id of this.connectedTo(graph, ids)) ids.add(id);
    return ids;
  }

  /** Adds what goes with the selection when it moves with ⇧ held to it: all it is joined to, and what is stacked on that (C). */
  selectConnected() {
    if (this.selectedRefs().length === 0) return;
    this.select(this.carried(true), "add");
  }

  /**
   * Moves the selection one grid step along the model axis closest to a
   * screen direction (sx right, sy down). Steps are larger across than up
   * and down, judged in the first selected part's own frame, because a plate
   * is thinner than a stud is wide.
   */
  nudge(sx: number, sy: number, how: KeyMove = {}) {
    const refs = this.selectedRefs();
    if (refs.length === 0) return;
    // Screen direction -> world (three.js) -> LDraw (flip Y and Z) -> the context's own space.
    const w = new Vector4(sx, -sy, 0, 0).applyMatrix4(this.viewer.camera.matrixWorld);
    const v = isolateLargestComponent(new Vector3(...directionInContext(this.resolved().m, [w.x, -w.y, -w.z]))).normalize();
    this.step(v, refs[0].m, how);
  }

  /** Moves the selection straight up (+1) or down (-1) one grid step. */
  nudgeVertical(dir: 1 | -1, how: KeyMove = {}) {
    const refs = this.selectedRefs();
    if (refs.length === 0) return;
    // LDraw -Y is up, in the model: along the context's axis nearest to it.
    const up = isolateLargestComponent(new Vector3(...directionInContext(this.resolved().m, [0, -dir, 0])));
    this.step(up, refs[0].m, how);
  }

  private step(v: Vector3, firstMatrix: Mat, how: KeyMove) {
    const g = how.fine ? { across: FINE.move, vertical: FINE.move } : this.grid;
    if (this.pickedPoint()) {
      // A path point: up and down by the vertical step, across by the across step (the context's own).
      const vertical = Math.abs(v.y) > Math.abs(v.x) && Math.abs(v.y) > Math.abs(v.z);
      const d = v.clone().multiplyScalar(vertical ? g.vertical : g.across);
      this.transformPickedPoint("Move Point", translated(IDENTITY, d.x, d.y, d.z));
      return;
    }
    // In the part's own frame: is this its up/down?
    const r = firstMatrix;
    const local = new Vector3(
      r[0] * v.x + r[3] * v.y + r[6] * v.z,
      r[1] * v.x + r[4] * v.y + r[7] * v.z,
      r[2] * v.x + r[5] * v.y + r[8] * v.z,
    );
    const vertical = Math.abs(local.y) > Math.abs(local.x) && Math.abs(local.y) > Math.abs(local.z);
    const d = v.multiplyScalar(vertical ? g.vertical : g.across);
    const moved = this.transformSelection(
      "Move",
      (m) => {
        const out = m.slice();
        out[9] += d.x;
        out[10] += d.y;
        out[11] += d.z;
        return out;
      },
      translated(IDENTITY, d.x, d.y, d.z),
      how.stack,
    );
    if (moved) this.pivotPoint?.add(d); // a picked pivot moves with the selection
  }

  /**
   * Turns the selection one grid angle about a model axis (in a submodel: its
   * own axis nearest to that), around its own position (one part) or centre.
   */
  rotate(x: number, y: number, z: number, how: KeyMove = {}) {
    const refs = this.selectedRefs();
    if (refs.length === 0) return;
    const axis = isolateLargestComponent(new Vector3(...directionInContext(this.resolved().m, [x, y, z])));
    // In a submodel placed mirrored, a turn in its own space shows the other way round: turned back, so it shows as asked.
    const angle = (how.fine ? FINE.angle : this.grid.angle) * this.contextHand();
    const picked = this.pickedPoint();
    if (picked) {
      // A path point: about itself.
      const at = new Vector3(picked.placed[9], picked.placed[10], picked.placed[11]);
      this.transformPickedPoint("Turn Point", rotationAbout(axis, angle, at).map(clean), { axis, degrees: angle });
      return;
    }
    const about = rotationAbout(axis, angle, this.pivotOf(refs));
    this.transformSelection("Rotate", (m) => compose(about, m).map(clean), about, how.stack);
  }

  // ---- Properties (exact values, in the context's own space) --------------------

  /**
   * The selection's values for the Properties panel: where it is (one part's
   * position, or the centre of several), one part's rotation as angles, and
   * the colour and part they share (null where they differ). Null with
   * nothing selected.
   */
  selectionProperties(): SelectionProperties | null {
    const refs = this.selectedRefs();
    if (refs.length === 0) return null;
    const p = this.positionOf(refs);
    const same = <T>(f: (r: PartRef) => T) => (refs.every((r) => f(r) === f(refs[0])) ? f(refs[0]) : null);
    return {
      count: refs.length,
      position: [clean(p.x), clean(p.y), clean(p.z)],
      angles: refs.length === 1 ? anglesOf(refs[0].m) : null,
      color: same((r) => r.color),
      file: same((r) => shownPart(this.doc, r.file)),
      step: same((r) => this.globalStepOf(r.id)),
      flex: this.flexStatusOfSelection(),
      point: this.pointProperties(),
      movement: this.movementProperties(),
      joints: this.jointProperties(),
      poses: this.selectedFigure() ? MINIFIG_POSES.map(({ name, title }) => ({ name, title })) : null,
      motor: this.motorProperties(),
      train: this.trainProperties(),
    };
  }

  /** The picked path point for the Properties panel, or null. */
  private pointProperties(): SelectionProperties["point"] {
    const picked = this.pickedPoint();
    if (!picked) return null;
    const p = picked.placed;
    const last = picked.points.length - 1;
    return {
      index: picked.index,
      count: picked.points.length,
      end: endOf(picked.file, picked.index, last + 1),
      position: [clean(p[9]), clean(p[10]), clean(p[11])],
      radius: picked.points[picked.index].circle?.r ?? null,
      clockwise: picked.points[picked.index].circle?.cw ?? null,
      canCircle: !isLooped(readPath(picked.file)?.content) && endOf(picked.file, picked.index, last + 1) === null,
    };
  }

  /** Moves the selection `d` LDU along an axis of the context. */
  moveSelectionBy(axis: 0 | 1 | 2, d: number) {
    if (this.selection.size === 0 || !Number.isFinite(d) || d === 0) return;
    const v = [0, 0, 0];
    v[axis] = d;
    this.pivotPoint?.add(new Vector3(v[0], v[1], v[2]));
    this.transformSelection("Move", (m) => translated(m, v[0], v[1], v[2]).map(clean));
  }

  /** Sets one selected part's rotation from angles (degrees about X, then Y, then Z), keeping its position. */
  setSelectionAngles(angles: [number, number, number]) {
    const refs = this.selectedRefs();
    if (refs.length !== 1 || !angles.every(Number.isFinite)) return;
    const r = rotationFromAngles(angles);
    if (r.every((n, i) => n === refs[0].m[i])) return;
    this.transformSelection("Rotate", (m) => [...r, m[9], m[10], m[11]]);
  }

  /** -1 when the context is placed mirrored (a turn in it shows the other way round in the model), else 1. */
  private contextHand(): 1 | -1 {
    return det3(this.resolved().m) < 0 ? -1 : 1;
  }

  /**
   * A gizmo drag's value in the context's own terms. The gizmo measures in the
   * model: a distance along the handle's axis (LDraw units), or an angle
   * right-handed about it. `axis` is that axis in the context's space. A move
   * is in the context's units (a submodel placed at twice the size moves half
   * as far in its own); a turn in a mirrored context is the other way round.
   */
  private gizmoValueInContext(kind: GizmoHandle["kind"], axis: Vector3, value: number): number {
    const m = this.resolved().m;
    if (kind !== "move") return value * this.contextHand();
    const shown = new Vector3(...directionInModel(m, axis.clone().normalize().toArray() as [number, number, number])).length();
    return shown > 1e-9 ? value / shown : value;
  }

  /** Turns the selection by `degrees` about an axis of the context, through its pivot (as R and T, by any angle). */
  turnSelection(axis: 0 | 1 | 2, degrees: number) {
    const refs = this.selectedRefs();
    if (refs.length === 0 || !Number.isFinite(degrees) || degrees % 360 === 0) return;
    const about = rotationAbout(new Vector3().setComponent(axis, 1), degrees, this.pivotOf(refs));
    this.transformSelection("Rotate", (m) => compose(about, m).map(clean));
  }

  /** The grid's steps, for the Properties panel's fields: across, up/down, and turns. */
  get gridSteps() {
    const g = this.grid;
    return { across: g.across, vertical: g.vertical, angle: g.angle };
  }

  // ---- The transform gizmo ---------------------------------------------------------
  // A drag previews its edit on the document as it goes (in whole grid steps),
  // and goes into the history as one step when released; Esc puts it back.

  private startGizmo(handle: GizmoHandle) {
    if (this.startPointEdit(handle)) return;
    const refs = this.selectedRefs();
    if (refs.length === 0) return;
    const pivot = this.pivotOf(refs);
    // The selection alone turns or moves, as in a part drag (and with ⇧, what is joined to it and stacked on it).
    const graph = connect(this.jointNodes());
    const base = new Set(refs.map((r) => r.id));
    this.gizmoEdit = {
      handle,
      pivot,
      shownPivot: pivot.clone(),
      value: 0,
      anchor: handle.kind === "move" ? [refs[0].m[9], refs[0].m[10], refs[0].m[11]] : null,
      op: null,
      base,
      stacked: null,
      stack: false,
      graph,
      ...this.gizmoMoving(base, refs[0].id),
    };
  }

  /** What a gizmo drag of `moving` (ids) moves, as it is now (the selection's first part first: its frame sets the steps). */
  private gizmoMoving(moving: ReadonlySet<number>, first: number) {
    const refs = refsOf(this.resolved().file)
      .filter((r) => moving.has(r.id))
      .sort((a, b) => Number(b.id === first) - Number(a.id === first))
      .map((r) => ({ id: r.id, m: r.m.slice() }));
    return { refs, blocked: this.movingBlocker(moving) };
  }

  private dragGizmo(shownValue: number, stack = false) {
    if (this.pointEdit) return this.dragPointEdit(shownValue);
    const edit = this.gizmoEdit;
    if (!edit) return;
    const value = this.gizmoValueInContext(edit.handle.kind, new Vector3().setComponent(edit.handle.axis, 1), shownValue);
    if (stack !== edit.stack) {
      // ⇧ went down or up: what is stacked on the selection comes too, or stays (shown again from the start).
      edit.stack = stack;
      edit.op?.revert(this.doc);
      edit.op = null;
      edit.value = 0;
      edit.shownPivot = edit.pivot.clone();
      edit.stacked ??= this.connectedTo(edit.graph, edit.base);
      const first = edit.refs[0].id;
      Object.assign(edit, this.gizmoMoving(stack ? new Set([...edit.base, ...edit.stacked]) : edit.base, first));
      void this.afterEdit();
    }
    const g = this.grid;
    const axis = new Vector3().setComponent(edit.handle.axis, 1);
    let step: number;
    if (edit.handle.kind === "move") {
      // Up and down move by the vertical step (in the first part's own frame), across by the across step.
      const r = edit.refs[0].m;
      const localY = Math.abs([r[1], r[4], r[7]][edit.handle.axis]);
      const vertical = localY > Math.abs([r[0], r[3], r[6]][edit.handle.axis]) && localY > Math.abs([r[2], r[5], r[8]][edit.handle.axis]);
      step = g.snap ? (vertical ? g.vertical : g.across) : FREE.move;
    } else step = g.snap ? g.angle : FREE.angle;
    let snapped = clean(Math.round(value / step) * step);
    if (edit.handle.kind === "move" && g.snap && edit.anchor) {
      // On the grid: the first part's origin lands on the snap lattice (half a stud across, a plate up and
      // down, as G snaps: the context's axes), then goes in whole steps. From off the lattice, the first step is onto it.
      const lattice = snapSteps(g)[edit.handle.axis === 1 ? "vertical" : "across"];
      const at = edit.anchor[edit.handle.axis];
      const onto = clean(Math.round(at / lattice) * lattice - at);
      snapped = clean(onto + Math.round((value - onto) / step) * step);
    }
    if (snapped === edit.value) return;
    // Collision detection: it stays at the last place it fitted.
    if (snapped !== 0 && edit.blocked) {
      const moved =
        edit.handle.kind === "move"
          ? translated(IDENTITY, ...(axis.clone().multiplyScalar(snapped).toArray() as [number, number, number]))
          : rotationAbout(axis, snapped, edit.pivot);
      if (edit.blocked(moved)) return;
    }
    edit.value = snapped;

    edit.op?.revert(this.doc);
    edit.op = null;
    edit.shownPivot = edit.pivot.clone();
    if (snapped !== 0) {
      const changes = new Map<number, { m: Mat }>();
      if (edit.handle.kind === "move") {
        const d = axis.clone().multiplyScalar(snapped);
        for (const r of edit.refs) changes.set(r.id, { m: translated(r.m, d.x, d.y, d.z) });
        edit.shownPivot.add(d);
      } else {
        const about = rotationAbout(axis, snapped, edit.pivot);
        for (const r of edit.refs) changes.set(r.id, { m: compose(about, r.m).map(clean) });
      }
      edit.op = this.moveOp(edit.handle.kind === "move" ? "Move" : "Rotate", new Map([...changes].map(([id, c]) => [id, c.m])), false);
      edit.op.apply(this.doc);
    }
    void this.afterEdit();
  }

  private endGizmo(commit: boolean) {
    if (this.pointEdit) return this.endPointEdit(commit);
    const edit = this.gizmoEdit;
    this.gizmoEdit = null;
    if (!edit?.op) return this.updateGizmo();
    if (commit) {
      this.history.record(this.restAfterDrag(edit.op));
      if (edit.handle.kind === "move") this.pivotPoint?.add(edit.shownPivot.clone().sub(edit.pivot));
    } else edit.op.revert(this.doc);
    void this.afterEdit();
  }

  // ---- Movable parts ------------------------------------------------------------
  // A part whose pieces move (a pneumatic cylinder's rod, a valve's lever: see
  // core/move) is posed from Properties: its movement read from its library
  // shapes (-f1, -f2, …), or for a hinge from the table (core/move/hinges.ts),
  // then the reference shows the shape at that value or, between them, a pose
  // subfile of its own (see core/move/poseFile.ts).

  /**
   * What a reference's movable part goes by: the part number of its shapes
   * ("2793c01" for 2793c01-f2.dat, its pose subfile, or a "~Moved to" stub
   * 2793c01.dat), or a hinge's shortcut ("3937c01.dat"); null if it can't be
   * one; undefined if that isn't read yet.
   */
  private movableStem(file: string): string | null | undefined {
    const f = findFile(this.doc, file);
    const name = f ? (isPosedFile(f) ? normaliseName(readPose(f)!.part) : null) : normaliseName(file);
    if (!name) return null;
    if (HINGES.has(name)) return name;
    const stem = shapeStem(name);
    if (stem || !name.endsWith(".dat")) return stem;
    if (!this.movedStubs.has(name)) {
      void this.readMovedStub(name);
      return undefined;
    }
    return this.movedStubs.get(name)!;
  }

  /**
   * Whether a library part is a "~Moved to" stub of a first shape (2793c01.dat:
   * 2793c01-f1.dat), or may be a shortcut assembly (made of parts that may
   * join: 76382.dat, a torso with its arms and hands; it goes by its own
   * name, see core/connect/assembly.ts); then changed.
   */
  private async readMovedStub(name: string) {
    if (this.readingMovable.has(name)) return;
    this.readingMovable.add(name);
    const text = (await this.partTexts([name])).get(name) ?? null;
    const moved = text ? /^\s*0\s+~Moved to\s+(\S+)/i.exec(text) : null;
    const stem = moved ? shapeStem(`${normaliseName(moved[1]).replace(/\.dat$/, "")}.dat`) : null;
    const pieces = text && !moved ? refsOf(parseDocument(text, name).files[0]).filter((r) => isPart(normaliseName(r.file))) : [];
    this.movedStubs.set(name, stem && `${stem}.dat` === name ? stem : pieces.length >= 2 ? name : null);
    this.readingMovable.delete(name);
    this.changed();
  }

  /**
   * Reads a movable part's mechanism from its library shapes (`<stem>-f1.dat`
   * and on, as long as they go; see core/move/mechanism.ts) or, for a hinge,
   * its shortcut and the table; then changed. Null if they don't make one,
   * or one draws anything but its pieces (lines of its own a pose subfile
   * wouldn't have).
   */
  private async readMovement(stem: string) {
    if (this.readingMovable.has(stem)) return;
    this.readingMovable.add(stem);
    // A hinge: its shortcut's pieces, turned as the table says. A shortcut assembly (named in full): as its pieces join.
    const hinge = HINGES.has(stem);
    const assembly = !hinge && stem.endsWith(".dat");
    const names = hinge || assembly ? [stem] : Array.from({ length: MAX_SHAPES }, (_, k) => `${stem}-f${k + 1}.dat`);
    const texts = await this.partTexts(names);
    const shapes: ShapePieces[] = [];
    let description = "";
    for (const name of names) {
      const text = texts.get(name);
      if (!text) break;
      const file = parseDocument(text, name).files[0];
      if (file.lines.some((l) => l.kind === "raw" && /^\s*[2-5]\s/.test(l.text))) {
        shapes.length = 0;
        break;
      }
      if (shapes.length === 0)
        description = text
          .split(/\r?\n/)[0]
          .replace(/^\s*0\s+/, "")
          .trim();
      shapes.push({ part: name, refs: refsOf(file).map((r) => ({ file: r.file, color: r.color, m: r.m })) });
    }
    // (Its pieces' joints: their tables', and their ports, from their geometry.)
    if (assembly && shapes[0]) {
      const pieces = shapes[0].refs.map((r) => r.file).filter((f) => isPart(normaliseName(f)));
      await Promise.all([this.readPartInfos(pieces), this.sync.prepare(pieces.map(normaliseName))]);
    }
    const mechanism = hinge
      ? shapes[0]
        ? hingeMechanism(stem, shapes[0].refs)
        : null
      : assembly
        ? shapes[0]
          ? assemblyMechanism(stem, shapes[0].refs, (f) => this.connectorsFor(f))
          : null
        : mechanismOf(shapes);
    // Its pieces drawn (not yet placed), every shape's: for where its handles go (see poseTip) and how long a spring is (poseExtent).
    const pieces = mechanism
      ? [
          ...mechanism.refs.map((r) => r.file),
          ...mechanism.joints.flatMap((j) => j.movement.moving.flatMap((p) => p.files)),
          ...mechanism.springs.flatMap((p) => p.files),
        ]
      : [];
    if (mechanism) await this.sync.prepare([...new Set(pieces.map(normaliseName))]).catch(() => undefined);
    this.movements.set(stem, mechanism ? { mechanism, description } : null);
    this.readingMovable.delete(stem);
    this.updatePathHandles();
    this.changed();
  }

  /**
   * The one part selected, if it is a movable part whose mechanism is read:
   * it and its joints' values (its pose's, or its shape's). Null otherwise;
   * it starts reading what isn't read yet (Properties then shows it).
   */
  private selectedMovable(): { ref: PartRef; stem: string; mechanism: Mechanism; description: string; values: number[] } | null {
    const refs = this.selectedRefs();
    return refs.length === 1 ? this.movableOf(refs[0]) : null;
  }

  /** As selectedMovable, for reference `ref`. */
  private movableOf(ref: PartRef): { ref: PartRef; stem: string; mechanism: Mechanism; description: string; values: number[] } | null {
    const stem = this.movableStem(ref.file);
    if (!stem) return null;
    if (!this.movements.has(stem)) {
      void this.readMovement(stem);
      return null;
    }
    const read = this.movements.get(stem);
    if (!read) return null;
    const { mechanism, description } = read;
    const f = findFile(this.doc, ref.file);
    const pose = f ? readPose(f) : null;
    const name = normaliseName(ref.file);
    // A stub is the first shape.
    const values = pose
      ? clampValues(mechanism, pose.values)
      : (valuesOfShape(mechanism, name) ?? (shapeStem(name) ? null : mechanism.shapes[0]?.values.slice()));
    return values ? { ref, stem, mechanism, description, values } : null;
  }

  /** The one movable part selected, for the Properties panel, else null. */
  private movementProperties(): SelectionProperties["movement"] {
    const m = this.selectedMovable();
    if (!m) return null;
    return {
      joints: m.mechanism.joints.map(({ name, movement: { unit, min, max } }, j) => ({ name, unit, min, max, value: m.values[j] })),
      shapes: m.mechanism.shapes.map((s) => ({ part: s.part, values: s.values.slice() })),
    };
  }

  /**
   * The edit that poses `m`'s part at `values` (each kept within its
   * joint's range), or null if it is posed so already: the library's shape
   * at a shape's values (its pose subfile taken away if nothing else uses
   * it), else its pose subfile posed again, or a new one.
   */
  private poseOp(m: NonNullable<ReturnType<Editor["selectedMovable"]>>, values: readonly number[]): Operation | null {
    const label = "Move Pieces";
    const { shape, values: v } = posedPart(m.mechanism, values);
    const own = findFile(this.doc, m.ref.file);
    const posedFile = own && isPosedFile(own) ? own : null;
    if (shape) {
      if (normaliseName(m.ref.file) === shape) return null;
      const ops: Operation[] = [new RepointRef(label, m.ref.id, shape)];
      if (posedFile && usesOf(this.doc, posedFile.key).length === 1) ops.push(new RemoveFile(label, posedFile.key));
      return new Compound(label, ops);
    }
    if (posedFile) {
      const was = clampValues(m.mechanism, readPose(posedFile)!.values);
      if (was.every((x, j) => x === v[j])) return null;
      return new ReplaceFileLines(label, posedFile.key, reposed(posedFile, m.mechanism, v, this.poseExtent));
    }
    const name = freePoseName(m.stem, new Set(this.doc.files.map((f) => f.key)));
    const file = newPoseFile(m.mechanism, name, v, m.description, this.poseExtent);
    return new Compound(label, [new InsertFiles(label, [file]), new RepointRef(label, m.ref.id, name)]);
  }

  /** How far a piece reaches along its Y, as drawn (for stretching a spring: see joints.ts posed); null if it isn't drawn. */
  private readonly poseExtent: YExtent = (file) => {
    const box = this.viewer.partBounds(normaliseName(file));
    return box.isEmpty() ? null : { minY: box.min.y, maxY: box.max.y };
  };

  /**
   * Poses joint `joint` (from 0) of the one movable part selected at
   * `value` (LDU or degrees, kept within its range), its other joints as
   * they are, while its slider or handle is dragged: shown at once, one undo
   * step when endPose commits it.
   */
  previewPose(value: number, joint = 0) {
    if (!Number.isFinite(value)) return;
    this.previewPoseValues((m) => (joint >= 0 && joint < m.values.length ? m.values.map((v, j) => (j === joint ? value : v)) : null));
  }

  /** Poses the one movable part selected at the values `to` gives (null: as it was), as far as they fit; shown, ended by endPose. */
  private previewPoseValues(to: (m: NonNullable<ReturnType<Editor["selectedMovable"]>>) => readonly number[] | null) {
    const edit = (this.poseEdit ??= { op: null });
    edit.op?.revert(this.doc);
    edit.op = null;
    edit.stopped = false;
    const m = this.selectedMovable();
    const want = m && to(m);
    if (m && want) {
      // (Asked once, the part as it was: the edit's start.)
      edit.riders ??= this.poseRiders(m);
      if (edit.fits === undefined) edit.fits = this.poseFits(m, edit.riders);
      const target = clampValues(m.mechanism, want);
      const values = edit.fits?.(target) ?? target;
      edit.stopped = values.some((v, j) => v !== target[j]);
      const pose = this.poseOp(m, values);
      const ride = pose && this.rideOp(m, values, edit.riders);
      edit.op = pose && ride ? new Compound(pose.label, [pose, ride]) : pose;
      edit.op?.apply(this.doc);
    }
    void this.afterEdit();
  }

  /**
   * What rides on `m`'s moving pieces as it is now: the parts standing on a
   * moving piece's studs (a brick on a hinge's top), up the stack, and what
   * is joined to them, by the piece they ride on (each part once, on the
   * first). They move with the piece when it is posed (see rideOp).
   */
  private poseRiders(m: NonNullable<ReturnType<Editor["selectedMovable"]>>): Riders {
    const mech = m.mechanism;
    const moving = [...new Set(mech.joints.flatMap((j) => j.movement.moving.map((p) => p.index)))];
    if (moving.length === 0) return [];
    const pieces = posedMechanism(mech, m.values, this.poseExtent);
    const place = compose(this.resolved().m, m.ref.m);
    const others = this.stackables(m.ref.id);
    const joined = this.joinedIn(connect(this.jointNodes()));
    const byId = new Map(refsOf(this.resolved().file).map((r) => [r.id, r]));
    const taken = new Set<number>([m.ref.id]);
    const out: Riders = [];
    for (const index of moving) {
      const at = compose(place, pieces[index].m);
      const studs = this.viewer.partStuds(normaliseName(pieces[index].file)).map((st) => compose(at, st));
      if (studs.length === 0) continue;
      const on = stackedOn([...others, { id: m.ref.id, studs, sockets: [], up: [0, -1, 0] }], new Set([m.ref.id]), joined);
      const refs = [...on].filter((id) => !taken.has(id) && byId.has(id)).map((id) => ({ id, m: byId.get(id)!.m.slice() }));
      refs.forEach((r) => taken.add(r.id));
      if (refs.length > 0) out.push({ index, refs });
    }
    return out;
  }

  /** The edit that moves what rides on `m`'s pieces (`riders`, as they were) with them, to the pose at `values`; null if nothing does. */
  private rideOp(m: NonNullable<ReturnType<Editor["selectedMovable"]>>, values: readonly number[], riders: Riders): Operation | null {
    if (riders.length === 0) return null;
    const from = posedMechanism(m.mechanism, m.values, this.poseExtent);
    const to = posedMechanism(m.mechanism, clampValues(m.mechanism, values), this.poseExtent);
    const changes = new Map<number, { m: Mat }>();
    for (const r of riders) {
      // The piece's move, the context's space: out of where it was, into where it goes.
      const move = compose(compose(m.ref.m, to[r.index].m), inverse(compose(m.ref.m, from[r.index].m)));
      for (const x of r.refs) changes.set(x.id, { m: compose(move, x.m).map(clean) });
    }
    return new UpdateRefs("Move Pieces", this.doc, changes);
  }

  /**
   * With collision detection on, how far `m`'s moving pieces go from where
   * they are towards a pose before they'd run into another part (its joints
   * all moving together, a step of a unit at a time so it can't pass through
   * a thin one): the last values that fit, to the hundredth. Parts the part
   * is in already don't count, nor hidden ones. Null with it off, or nothing
   * to run into.
   */
  private poseFits(
    m: NonNullable<ReturnType<Editor["selectedMovable"]>>,
    riders: Riders = [],
  ): ((to: readonly number[]) => number[]) | null {
    if (!this.grid.collide) return null;
    const mech = m.mechanism;
    const context = this.resolved().m;
    const place = compose(context, m.ref.m);
    const moving = [...new Set(mech.joints.flatMap((j) => j.movement.moving.map((p) => p.index)))];
    const solids = (values: readonly number[], only?: readonly number[]) => {
      const refs = posedMechanism(mech, values, this.poseExtent);
      return (only ?? refs.map((_, i) => i)).flatMap((i) => {
        const solid = this.solidOf(normaliseName(refs[i].file), compose(place, refs[i].m));
        return solid ? [solid] : [];
      });
    };
    // What rides on its pieces moves with them: theirs, by the piece they ride on.
    const riding = new Map<number, number>();
    riders.forEach((r, k) => r.refs.forEach((x) => riding.set(x.id, k)));
    const all = this.placedSolids();
    const riderSolids = all.flatMap((p) => {
      const id = childInContext(p.key, this.context);
      const k = id === null ? undefined : riding.get(id);
      return k === undefined ? [] : [{ k, solid: p.solid }];
    });
    const own = new Obstacles(solids(m.values));
    const obstacles = new Obstacles(
      all
        .filter((p) => {
          const id = childInContext(p.key, this.context);
          return !this.inSelection(p.key) && !(id !== null && riding.has(id)) && !own.hit([p.solid]);
        })
        .map((p) => p.solid),
    );
    if (obstacles.size === 0) return null;
    const from = m.values.slice();
    const fromPieces = posedMechanism(mech, from, this.poseExtent);
    const ridden = (values: readonly number[]): Solid[] => {
      if (riderSolids.length === 0) return [];
      const now = posedMechanism(mech, values, this.poseExtent);
      // Each piece's move, model space: out of its place then, into its place now.
      const moves = riders.map((r) => compose(compose(place, now[r.index].m), inverse(compose(place, fromPieces[r.index].m))));
      return riderSolids.map(({ k, solid }) => ({ ...solid, m: compose(moves[k], solid.m as Mat) }));
    };
    const blocked = (values: readonly number[]) => obstacles.hit([...solids(values, moving), ...ridden(values)]);
    return (to) => {
      const at = (t: number) => from.map((f, j) => f + (to[j] - f) * t);
      const span = Math.max(0, ...to.map((v, j) => Math.abs(v - from[j])));
      const n = Math.min(180, Math.ceil(span));
      let free = 0;
      for (let k = 1; k <= n; k++) {
        const t = k / n;
        if (!blocked(at(t))) {
          free = t;
          continue;
        }
        let hit = t;
        for (let i = 0; i < 10; i++) {
          const mid = (free + hit) / 2;
          if (blocked(at(mid))) hit = mid;
          else free = mid;
        }
        // To the hundredth, back towards where it was.
        return at(free).map((v, j) => (to[j] >= from[j] ? Math.floor(v * 100) : Math.ceil(v * 100)) / 100);
      }
      return to.slice();
    };
  }

  /** Ends dragging a pose: kept as one undo step (`commit`), or put back. */
  endPose(commit: boolean) {
    const edit = this.poseEdit;
    this.poseEdit = null;
    if (!edit?.op) return;
    if (commit) this.history.record(edit.op);
    else edit.op.revert(this.doc);
    void this.afterEdit();
  }

  /** Poses joint `joint` (from 0) of the one movable part selected at `value` (LDU or degrees, kept within its range). One undo step. */
  setPose(value: number, joint = 0) {
    this.previewPose(value, joint);
    this.endStoppedPose();
  }

  /** Ends a pose set at once, saying if it stopped short (collision detection). */
  private endStoppedPose() {
    const stopped = this.poseEdit?.stopped;
    this.endPose(true);
    if (stopped) this.onBlocked("Stopped where it would go into another part. (Collision detection is on, in the grid settings.)");
  }

  /** Poses the one movable part selected as one of its library shapes (by part name). One undo step. */
  setPoseShape(part: string) {
    this.previewPoseValues((m) => valuesOfShape(m.mechanism, part));
    this.endStoppedPose();
  }

  // Its handles: one for each joint, a point on the piece that drives it at
  // the end that goes furthest, the way of the one last dragged (the first,
  // to begin with) drawn as the curve. Dragging one poses its joint at the
  // value whose place is nearest the pointer (in whole LDU or degrees; ⌥ finer).

  /**
   * Shows the handles on the one movable part selected (its mechanism read),
   * else hides them. Not with a flexible part selected (its path's handles).
   */
  private updatePoseHandle() {
    const m = this.selectedMovable();
    if (!m) return this.updateJointHandles();
    const { mechanism } = m;
    const toModel = compose(this.resolved().m, m.ref.m);
    const joints = mechanism.joints.map(({ movement }, j) => {
      const tip = this.poseTip(movement);
      const place = (v: number) => {
        const at = transformPoint(
          posedMechanism(
            mechanism,
            m.values.map((x, k) => (k === j ? v : x)),
          )[tip.index].m,
          tip.local,
        );
        return new Vector3(...transformPoint(toModel, at));
      };
      const values = Array.from({ length: POSE_SAMPLES + 1 }, (_, k) => movement.min + ((movement.max - movement.min) * k) / POSE_SAMPLES);
      return { values, points: values.map(place), at: place(m.values[j]) };
    });
    const shown =
      this.poseHandle?.kind === "pose" && this.poseHandle.ref === m.ref.id ? Math.min(this.poseHandle.shown, joints.length - 1) : 0;
    this.poseHandle = { kind: "pose", ref: m.ref.id, joints, shown };
    this.viewer.setPathHandles(
      joints.map((j) => j.at),
      null,
      joints[shown].points,
    );
  }

  /**
   * Where a joint's handle is: on the piece that drives it (the first
   * moving as a whole), the middle of the face of its bounds that goes
   * furthest from one end of its range to the other (of those, the one
   * leading: a rod's tip); its origin if it isn't drawn yet.
   */
  private poseTip(movement: Movement): { index: number; local: [number, number, number] } {
    const same = (p: Movement["moving"][number]) => p.files.every((f) => f.toLowerCase() === p.files[0].toLowerCase());
    const driver = movement.moving.find(same) ?? movement.moving[0];
    const box = this.viewer.partBounds(normaliseName(driver.files[0]));
    if (box.isEmpty()) return { index: driver.index, local: [0, 0, 0] };
    const c = box.getCenter(new Vector3());
    const faces: [number, number, number][] = [
      [box.min.x, c.y, c.z],
      [box.max.x, c.y, c.z],
      [c.x, box.min.y, c.z],
      [c.x, box.max.y, c.z],
      [c.x, c.y, box.min.z],
      [c.x, c.y, box.max.z],
    ];
    const [lo, hi] = [posed(movement, movement.min)[driver.index].m, posed(movement, movement.max)[driver.index].m];
    const moved = (q: readonly number[]) => new Vector3(...transformPoint(hi, q)).sub(new Vector3(...transformPoint(lo, q)));
    const centre = moved(c.toArray());
    const way = centre.clone().normalize();
    let best = faces[0];
    let bestScore = -Infinity;
    for (const f of faces) {
      // How far it goes; ties (a slide: all alike) to the one leading the way.
      const lead = new Vector3(...transformPoint(hi, f)).sub(new Vector3(...transformPoint(hi, c.toArray()))).dot(way);
      const score = Math.round(moved(f).length() * 100) / 100 + lead * 1e-4;
      if (score > bestScore) {
        bestScore = score;
        best = f;
      }
    }
    return { index: driver.index, local: best };
  }

  private startPoseDrag(joint: number) {
    const handle = this.poseHandle;
    const way = handle?.joints[joint];
    if (!handle || !way) return;
    handle.shown = joint;
    this.poseDrag = { kind: handle.kind, joint: way.joint ?? joint, values: way.values, points: way.points };
  }

  private dragPose(ray: LdrawRay, free: boolean) {
    const drag = this.poseDrag;
    if (!drag) return;
    const at = nearestAlong(drag.points, ray);
    const k = Math.min(Math.floor(at), drag.values.length - 2);
    const v = drag.values[k] + (drag.values[k + 1] - drag.values[k]) * (at - k);
    if (drag.kind === "joint") {
      const step = free ? FREE.angle : JOINT_STEP;
      return this.previewJoint(clean(Math.round(v / step) * step), drag.joint);
    }
    const step = free ? 0.01 : 1;
    this.previewPose(Math.round(v / step) * step, drag.joint);
  }

  private endPoseDrag(commit: boolean) {
    const kind = this.poseDrag?.kind;
    this.poseDrag = null;
    if (kind === "joint") this.endJoint(commit);
    else this.endPose(commit);
  }

  // ---- Flexible parts ------------------------------------------------------------
  // With one flexible part selected, its path points show as handles. Click
  // one and the gizmo edits it: its arrows move the point, its rings turn it
  // (which bends the path through it), in its own frame (y along the path).
  // The part is made again from the path as it goes; one undo step when
  // released. Click the point again, or select something else, to leave it.

  /** The one flexible part selected, and its path subfile; else null. */
  private selectedFlexible(): { ref: PartRef; file: ModelFile } | null {
    const refs = this.selectedRefs();
    if (refs.length !== 1) return null;
    const file = findFile(this.doc, refs[0].file);
    return file && isFlexibleFile(file) ? { ref: refs[0], file } : null;
  }

  /** The flexible part's path points, placed in the context's space. */
  private placedPoints(ref: PartRef, file: ModelFile): Mat[] {
    return (readPath(file)?.points ?? []).map((p) => compose(ref.m, p.m));
  }

  private updatePathHandles() {
    const flex = this.selectedFlexible();
    if (!flex || (this.pathPoint && this.pathPoint.ref !== flex.ref.id)) this.pathPoint = null;
    if (!flex) return this.updatePoseHandle();
    this.poseHandle = null;
    const toModel = compose(this.resolved().m, flex.ref.m);
    const path = readPath(flex.file)!;
    const place = (p: readonly number[]) => new Vector3(...transformPoint(toModel, p));
    const points = path.points.map((p) => place([p.m[9], p.m[10], p.m[11]]));
    if (this.pathPoint && this.pathPoint.index >= points.length) this.pathPoint = null;
    // The curve itself, every 4 LDU or so; red when the part is too short for it.
    const curve = pathCurve(path);
    const n = Math.max(2, Math.ceil(curve.length / 4));
    const line = Array.from({ length: n + 1 }, (_, k) => place(curve.sample((curve.length * k) / n).p));
    this.viewer.setPathHandles(points, this.pathPoint?.index ?? null, line, flexStatus(flex.file)?.tooShort ?? false);
  }

  /**
   * Adds a point to the selected flexible part's path where it is nearest
   * `at` (LDraw model space), facing along it, and edits it with the gizmo.
   * One undo step. False if there is no flexible part selected.
   */
  addPathPoint(at: Vector3): boolean {
    const flex = this.selectedFlexible();
    const path = flex ? readPath(flex.file) : null;
    const loop = isLooped(path?.content);
    if (!flex || !path || path.points.length < (loop ? 1 : 2)) return false;
    const local = transformPoint(inverse(compose(this.resolved().m, flex.ref.m)), at.toArray());
    const curve = pathCurve(path);
    // The nearest place on the curve (to about 1 LDU), not right on a point.
    let best = 0;
    let bestD = Infinity;
    const n = Math.max(2, Math.ceil(curve.length));
    for (let k = 1; k < n; k++) {
      const s = (curve.length * k) / n;
      const p = curve.sample(s).p;
      const d = Math.hypot(p[0] - local[0], p[1] - local[1], p[2] - local[2]);
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    const after = curve.pointAt.findIndex((s, i) => i + 1 < curve.pointAt.length && best >= s && best < curve.pointAt[i + 1]);
    const index = after >= 0 ? after + 1 : loop ? path.points.length : path.points.length - 1;
    // A belt's: a pulley there (a circle point in the belt's plane, as its first is), which the belt then pulls out to its length.
    const like = path.points.find((p) => p.circle) ?? path.points[0];
    const where = curve.sample(best).p;
    const point: PathPoint = loop
      ? circlePoint([...like.m.slice(0, 9), ...where].map(clean), PULLEY_RADIUS)
      : {
          meta: { cmd: "PATH_POINT", params: [["type", "bezier"]] },
          m: curve.frame(best).map(clean),
          prev: 0,
          next: 0,
        };
    // A belt round one circle (as it lies on its own): that one made a pulley too, so it goes round the two.
    const was = loop && path.points.length === 1 ? [withRadius(path.points[0], PULLEY_RADIUS)] : path.points;
    const points = [...was.slice(0, index), point, ...was.slice(index)];
    // (Attached points after it keep their attachments: their indices move up one.)
    const file = shiftedAttachments(flex.file, index, 1);
    this.apply(new ReplaceFileLines("Add Point", flex.file.key, reshape(file, points, {}, this.flexCandidates())));
    this.pathPoint = { ref: flex.ref.id, index };
    this.updateSelectionBox();
    this.changed();
    return true;
  }

  /** Removes the path point being edited, if it isn't an end (a path keeps its two). One undo step. */
  deletePathPoint(): boolean {
    const flex = this.selectedFlexible();
    const path = flex ? readPath(flex.file) : null;
    const index = this.pathPoint?.index ?? -1;
    if (!flex || !path || index < 0) return false;
    if (isLooped(path.content) && path.points.length < 2) {
      this.onBlocked("A belt keeps one point at least: it goes round it.");
      return false;
    }
    if (endOf(flex.file, index, path.points.length)) {
      this.onBlocked("An end of a flexible part can't be removed: only a point between its ends.");
      return false;
    }
    const points = path.points.filter((_, i) => i !== index);
    this.pathPoint = null;
    // (Its attachment goes with it; those after it move down one.)
    const file = shiftedAttachments(flex.file, index, -1);
    this.apply(new ReplaceFileLines("Delete Point", flex.file.key, reshape(file, points, {}, this.flexCandidates())));
    return true;
  }

  /**
   * Sets the radius (LDU) of the picked path point if it is a circle point
   * (a belt's pulley): the belt then keeps its length (core/flex/belt.ts).
   * One undo step. False if none is picked, or it isn't one.
   */
  setPathPointRadius(r: number): boolean {
    const picked = this.pickedPoint();
    const point = picked?.points[picked.index];
    if (!picked || !point?.circle || !Number.isFinite(r) || r <= 0 || Math.abs(r - point.circle.r) < 1e-6) return false;
    const points = picked.points.map((p, i) => (i === picked.index ? withRadius(p, r) : p));
    this.apply(new ReplaceFileLines("Point Radius", picked.file.key, reshape(picked.file, points, {}, this.flexCandidates())));
    return true;
  }

  /**
   * Makes the picked circle point go round its circle the other way (a belt
   * round the other side of a pulley; a belt keeps its length). One undo
   * step. False if none is picked, or it isn't one.
   */
  flipPathPointWrap(): boolean {
    const picked = this.pickedPoint();
    const point = picked?.points[picked.index];
    if (!picked || !point?.circle) return false;
    const points = picked.points.map((p, i) => (i === picked.index ? withWrap(p, !point.circle!.cw) : p));
    this.apply(new ReplaceFileLines("Point Wrap", picked.file.key, reshape(picked.file, points, {}, this.flexCandidates())));
    return true;
  }

  /**
   * Makes the picked path point a circle point (`on`: round a wheel or
   * pulley, CIRCLE_RADIUS, the path touching it where the point was: see
   * core/flex/belt.ts asCirclePoint), or a plain one again. Not an end (a
   * circle point there only starts or ends the path on its circle), nor a
   * belt's (they all are). One undo step. False, saying why, if it can't.
   */
  setPathPointCircle(on: boolean): boolean {
    const picked = this.pickedPoint();
    const path = picked ? readPath(picked.file) : null;
    const point = picked?.points[picked.index];
    if (!picked || !path || !point || !!point.circle === on) return false;
    if (isLooped(path.content)) {
      this.onBlocked("A belt's points are all pulleys.");
      return false;
    }
    if (endOf(picked.file, picked.index, picked.points.length)) {
      this.onBlocked("An end can't go round a circle: only a point between the ends.");
      return false;
    }
    const curve = pathCurve(path);
    const next = on ? asCirclePoint(picked.points, picked.index, curve, CIRCLE_RADIUS) : asPlainPoint(picked.points, picked.index, curve);
    const points = picked.points.map((p, i) => (i === picked.index ? next : p));
    this.apply(
      new ReplaceFileLines(on ? "Circle Point" : "Plain Point", picked.file.key, reshape(picked.file, points, {}, this.flexCandidates())),
    );
    return true;
  }

  /** How the one flexible part selected stands (see FlexStatus), else null. */
  private flexStatusOfSelection(): FlexStatus | null {
    const flex = this.selectedFlexible();
    return flex ? flexStatus(flex.file) : null;
  }

  /**
   * Makes the selected flexible part into another of its family (a longer
   * hose: `part`, described as `description`), its path fitted to the new
   * length. One undo step. False if it can't be.
   */
  async changeFlexPart(part: string, description: string): Promise<boolean> {
    const kind = await this.kindOf(part, description);
    const flex = this.selectedFlexible();
    const lines = flex && kind ? withKind(flex.file, kind) : null;
    if (!flex || !lines) return false;
    this.apply(new ReplaceFileLines("Change Length", flex.file.key, lines));
    return true;
  }

  /**
   * The shortest library part of the selected flexible part's family that
   * reaches along its path (to offer when it is too short), or null: none
   * selected, it isn't too short, or none reaches.
   */
  async longerFlexPart(): Promise<Candidate | null> {
    const flex = this.selectedFlexible();
    const status = flex ? flexStatus(flex.file) : null;
    if (!status?.tooShort) return null;
    // Of the parts with the same name but for their length (others can't be of the family).
    const like = (d: string) =>
      d
        .toLowerCase()
        .replace(/\d+(\.\d+)?/g, "#")
        .replace(/\s+/g, " ")
        .trim();
    const same = this.flexCandidates().filter((c) => like(c.description) === like(status.kind.description));
    let best: { c: Candidate; length: number } | null = null;
    for (const c of same) {
      const kind = await this.kindOf(c.part, c.description);
      if (!kind || kind.family !== status.kind.family || kind.length < status.length) continue;
      if (!best || kind.length < best.length) best = { c, length: kind.length };
    }
    return best?.c ?? null;
  }

  /** The flexible kind of a library part: by name (families.ts), else read from its links (layout.ts); null if neither. */
  private async kindOf(part: string, description: string): Promise<FlexKind | null> {
    const named = flexKindOf(part, description);
    if (named) return named;
    const layout = await this.layoutOf(part, description);
    return layout ? kindOfLayout(layout) : null;
  }

  /** How a library part lies as links (read once, then kept), or null if it isn't made of them. */
  private async layoutOf(part: string, description: string): Promise<LinkLayout | null> {
    const key = normaliseName(part);
    if (this.layouts.has(key)) return this.layouts.get(key)!;
    if (!LINK_PART_NAMES.test(description)) return null;
    const text = (await this.partTexts([key])).get(key) ?? null;
    const file = text ? parseDocument(text, key).files[0] : null;
    const refs = file ? refsOf(file) : [];
    let layout = file ? analyseLinks(key, description, refs) : null;
    if (file && !layout && refs.length > 0) {
      // Its run one level down: a tube between separate end pieces (layout.ts withTubeExpanded).
      const names = [...new Set(refs.map((r) => normaliseName(r.file)))];
      const texts = await this.partTexts(names);
      const sub = new Map<string, PartRef[]>();
      for (const [name, t] of texts) if (t) sub.set(name, refsOf(parseDocument(t, name).files[0]));
      const expanded = withTubeExpanded(refs, sub);
      layout = expanded ? analyseLinks(key, description, expanded) : null;
    }
    if (file && !layout) layout = await this.drawnLayoutOf(key, description, file, refs);
    if (file && !layout) layout = await this.formedLayoutOf(key, description, refs);
    this.layouts.set(key, layout);
    return layout;
  }

  /**
   * A part the library has in another shape (`-f2`, …), as its first
   * shape's (`-f1`) if that is a chain with its ends where this one's are
   * (layout.ts formedLike: 92338-f2, the chain drawn sagging). Else null.
   */
  private async formedLayoutOf(part: string, description: string, refs: readonly PartRef[]): Promise<LinkLayout | null> {
    const formed = /^(.*)-f(\d+)\.dat$/i.exec(part);
    if (!formed || formed[2] === "1") return null;
    const first = `${formed[1]}-f1.dat`;
    const text = (await this.partTexts([first])).get(first) ?? null;
    const own = text?.split(/\r?\n/)[0].replace(/^0\s+/, "").trim() ?? "";
    const layout = text ? await this.layoutOf(first, own) : null;
    return layout ? formedLike(part, description, refs, layout) : null;
  }

  /**
   * A part whose middle is drawn plainly between its end pieces (6955), as
   * links (layout.ts drawnLayout): if the library has a middle section to
   * lay along it, named as its end pieces are with k02 for k01 (6955k01,
   * 6955k02), and that is a flexible section. Else null.
   */
  private async drawnLayoutOf(part: string, description: string, file: ModelFile, refs: readonly PartRef[]): Promise<LinkLayout | null> {
    const quads = file.lines.flatMap((l) => {
      if (l.kind !== "raw" || !l.text.startsWith("4 ")) return [];
      const n = l.text.trim().split(/\s+/).slice(2, 14).map(Number);
      return n.length === 12 && n.every(Number.isFinite) ? [[0, 1, 2, 3].map((i) => n.slice(3 * i, 3 * i + 3) as V3)] : [];
    });
    const names = [
      ...new Set(refs.flatMap((r) => (/k01\.dat$/i.test(r.file) ? [normaliseName(r.file).replace(/k01\.dat$/, "k02.dat")] : []))),
    ];
    if (quads.length === 0 || names.length !== 1) return null;
    const text = (await this.partTexts(names)).get(names[0]);
    if (!text || !/^0 !LDRAW_ORG\b.*\bFlexible_Section\b/im.test(text)) return null;
    return drawnLayout(part, description, refs, quads, names[0]);
  }

  /** The gizmo on the path point being edited (LDraw model space, the point's own axes), or null. */
  private editedPoint(): { origin: Vector3; basis: number[] } | null {
    const flex = this.pathPoint ? this.selectedFlexible() : null;
    if (!flex || !this.pathPoint || flex.ref.id !== this.pathPoint.ref) return null;
    const p = this.placedPoints(flex.ref, flex.file)[this.pathPoint.index];
    if (!p) return null;
    const w = compose(this.resolved().m, p);
    return { origin: new Vector3(w[9], w[10], w[11]), basis: w.slice(0, 9) };
  }

  /** Edits path point `index` of the selected flexible part with the gizmo (again: back to the part). */
  pickPathPoint(index: number | null) {
    const flex = this.selectedFlexible();
    const same = this.pathPoint?.ref === flex?.ref.id && this.pathPoint?.index === index;
    this.pathPoint = flex && index !== null && !same ? { ref: flex.ref.id, index } : null;
    this.updateSelectionBox();
    this.changed();
  }

  // Dragging a handle moves its point: an end onto the connector under the
  // pointer that it fits (stud snapping on, ⌥ not held: see endFits), coming
  // out along it, as a tube goes onto a nozzle; otherwise (and a via point
  // always) sliding on a plane through it, in grid steps, keeping its direction.

  private startPointDrag(index: number, ray: LdrawRay) {
    const flex = this.selectedFlexible();
    const path = flex ? readPath(flex.file) : null;
    if (!flex || !path || !path.points[index]) return;
    const m = this.resolved().m;
    const view = new Vector3(...directionInContext(m, [ray.direction.x, ray.direction.y, ray.direction.z])).normalize();
    const from = compose(flex.ref.m, path.points[index].m);
    this.pathPoint = { ref: flex.ref.id, index };
    this.pointDrag = {
      file: flex.file,
      lines: flex.file.lines,
      points: path.points,
      index,
      ref: flex.ref.m.slice(),
      from,
      normal: Math.abs(view.y) >= 0.35 ? 1 : Math.abs(view.x) > Math.abs(view.z) ? 0 : 2,
      shown: from,
      op: null,
    };
  }

  private dragPoint(ray: LdrawRay, free: boolean) {
    const edit = this.pointDrag;
    if (!edit) return;
    const end = endOf(edit.file, edit.index, edit.points.length);
    // (From the lines as they were: previews change the file's.)
    const face = end ? this.endFace({ ...edit.file, lines: edit.lines }, edit.points, end) : null;
    // An upright end piece that isn't a round 1 x 1 plate (a cable's plug) goes on nothing, unless round a bar (a ring: see endFace).
    const fits = endFits(edit.file, face?.stud ?? false, face?.upright && !face.socket, face?.ring ?? null);
    const onto = end && !free ? this.connectorUnder(ray, fits) : null;
    // A point between: through a hole (a belt's pulley: on its axle, in the groove of a pulley there).
    const via = !end && !free ? this.connectorUnder(ray, VIA_FITS) : null;
    const groove = via && edit.points[edit.index].circle ? this.grooveOf(via) : null;
    if (via && groove) {
      // Round the groove's bottom: the belt's middle as far out again as the belt is thick.
      const r = groove.r + this.flexRadius(edit.file);
      return this.previewPoint(edit, this.viaOn(edit, groove.m), via.ref, false, via.inner, 0, r);
    }
    if (via) return this.previewPoint(edit, this.viaOn(edit, via.m), via.ref, false, via.inner);
    // A bar end into a hole a bar goes through: centred in it, coming in from the side the path is on.
    if (onto?.kind === "barHole") {
      const other = compose(edit.ref, edit.points[edit.index === 0 ? edit.points.length - 1 : 0].m);
      const into = (other[9] - onto.m[9]) * -onto.m[1] + (other[10] - onto.m[10]) * -onto.m[4] + (other[11] - onto.m[11]) * -onto.m[7];
      const hole = into >= 0 ? onto.m : compose(onto.m, HALF_TURN_X);
      return this.previewPoint(edit, pathEndOnStud(hole, end!, (face?.reach ?? 0) / 2), onto.ref, false, onto.inner);
    }
    // Round a bar: its end piece's ring's hole on it, turned about it as on a stud.
    if (onto?.kind === "bar" && face?.ring) return this.previewPoint(edit, this.socketOnStud(edit, onto.m, face.ring), onto.ref, true);
    // On a stud: its end piece's socket on it, if it sits across the path; else its face on the stud's base (the path ends that far up from it).
    if (onto?.stud && face?.socket) return this.previewPoint(edit, this.socketOnStud(edit, onto.m, face.socket), onto.ref, true);
    // Onto a nozzle (or a bar end's sleeve): running straight along it before it bends, not bending through it (CurvePoint.lead).
    const lead = onto?.kind === "nozzle" || onto?.kind === "barEnd" ? onto.reach : 0;
    if (onto)
      return this.previewPoint(edit, pathEndOnStud(onto.m, end!, onto.stud ? (face?.reach ?? 0) : 0), onto.ref, false, onto.inner, lead);
    const m = this.resolved().m;
    const o = pointInContext(m, [ray.origin.x, ray.origin.y, ray.origin.z]);
    const d = directionInContext(m, [ray.direction.x, ray.direction.y, ray.direction.z]);
    const n = edit.normal;
    if (Math.abs(d[n]) < 1e-6) return;
    const t = (edit.from[9 + n] - o[n]) / d[n];
    if (t < 0) return;
    const g = this.grid;
    const across = g.snap ? g.across : FREE.move;
    const vertical = g.snap ? g.vertical : FREE.move;
    const snap = (v: number, step: number) => clean(Math.round(v / step) * step);
    const at = [0, 1, 2].map((k) => (k === n ? edit.from[9 + k] : snap(o[k] + d[k] * t, k === 1 ? vertical : across)));
    this.previewPoint(edit, [...edit.from.slice(0, 9), at[0], at[1], at[2]], null);
  }

  /**
   * The connector (the context's space, orthonormal) under a ray that an end
   * fits (`fits`: studs, pin holes, …): on a part other than the selection,
   * the one nearest the point hit, within reach; and the reference it is on
   * (of the file being edited). Null with stud snapping off, or none there.
   */
  private connectorUnder(
    ray: LdrawRay,
    fits: ReadonlySet<Connector>,
  ): {
    m: Mat;
    ref: PartRef | null;
    stud: boolean;
    kind: Connector;
    inner: PartRef | null;
    reach: number;
    /** The part it is on, where that is (the context's space), and the connector's own frame (the part's space). */
    part: string;
    placed: Mat;
    local: Mat;
  } | null {
    if (!this.grid.studs) return null;
    const hit = this.viewer.pickAlong(ray, (key) => this.inSelection(key));
    const on = hit ? this.sync.placements.find((p) => p.key === hit.key) : null;
    if (!hit || !on) return null;
    const toContext = inverse(this.resolved().m);
    const point = transformPoint(toContext, hit.point.toArray());
    const frames = [
      ...(fits.has("stud") ? this.viewer.partStuds(on.part) : []).map((m) => ({ m, kind: "stud" as Connector, reach: 0 })),
      ...this.viewer
        .partPorts(on.part)
        .filter((p) => fits.has(p.kind))
        .map((p) => ({ m: p.m, kind: p.kind as Connector, reach: p.reach ?? 0 })),
    ];
    let best: Mat | null = null;
    let local: Mat | null = null;
    let kind: Connector = "stud";
    let reach = 0;
    let bestD = STUD_REACH;
    for (const s of frames) {
      const c = compose(toContext, compose(on.m, s.m));
      const d = Math.hypot(c[9] - point[0], c[10] - point[1], c[11] - point[2]);
      if (d < bestD) {
        bestD = d;
        best = c;
        local = s.m as Mat;
        kind = s.kind;
        reach = s.reach;
      }
    }
    if (!best) return null;
    // The reference of the file being edited it is on (the part, or the submodel it is in), and in a submodel, the reference of its file.
    const id = childInContext(hit.key, this.context);
    const ref = this.resolved().file.lines.find((l): l is PartRef => l.kind === "ref" && l.id === id) ?? null;
    const sub = ref && id !== null ? findFile(this.doc, ref.file) : null;
    const innerId = sub && id !== null ? childInContext(hit.key, [...this.context, id]) : null;
    const inner = sub?.lines.find((l): l is PartRef => l.kind === "ref" && l.id === innerId) ?? null;
    const placed = compose(toContext, on.m);
    return { m: orthonormal(best), ref, stud: kind === "stud", kind, inner, reach, part: on.part, placed, local: local! };
  }

  /**
   * A pulley's groove (core/flex/belt.ts pulleyGroove) round the axle in the
   * hole `via` (connectorUnder): its middle on the axle (the context's space,
   * as the hole's frame is) and its radius at the bottom (LDU). Null if the
   * part isn't round about it, or its geometry isn't loaded.
   */
  private grooveOf(via: { part: string; placed: Mat; local: Mat }): { m: Mat; r: number } | null {
    const positions = this.viewer.partPositions(via.part);
    const g = positions ? pulleyGroove(positions, via.local) : null;
    return g ? { m: orthonormal(compose(via.placed, g.m)), r: g.r } : null;
  }

  /**
   * How an end of a part made of links (layout.ts) meets what it goes on,
   * from its end pieces (its caps, where the library part has them): how far
   * past the path's end their outer face is (LDU: what sits on a stud's
   * base), and whether that face is a stud pointing out (as the 12L hose's
   * 757: it goes under a brick or into a hole, not onto a stud). An end
   * piece upright across the path goes on a stud only if it is a round
   * 1 x 1 plate (one stud of its own, upright: the braided string's end
   * studs, which the string leaves from the side), as a plate does: its
   * `socket`, under its stud on its underside (as a stud's frame: the path's
   * space), goes on the stud. Other upright end pieces (`upright`, no
   * socket: the electric cables' plugs, whose pins go into sockets along the
   * cable, end on) go on nothing; but one with a hole a bar goes through
   * (a minifig chain's end ring) goes round a bar: its `ring`, that hole's
   * middle, its Y along it (the path's space); and, with no stud of its own,
   * over a stud, as a round plate's underside does (its socket under that
   * hole). Nothing for the other
   * families (their ends are placed as families.ts says), or if its end
   * pieces' geometry isn't loaded.
   */
  private endFace(
    file: ModelFile,
    points: readonly PathPoint[],
    end: "start" | "end",
  ): { reach: number; stud: boolean; upright: boolean; socket: Mat | null; ring: Mat | null } {
    const path = readPath(file);
    const family = flexStatus(file)?.kind.family ?? "";
    const p = end === "start" ? points[0] : points.at(-1);
    if (!path || !p || !family.startsWith("links:")) return { reach: 0, stud: false, upright: false, socket: null, ring: null };
    // Out of the path at this end: against the travel (a point's -Y) at the start, along it at the end.
    const k = end === "start" ? 1 : -1;
    const out: V3 = [p.m[1] * k, p.m[4] * k, p.m[7] * k];
    const along = (v: readonly number[]) => (v[0] - p.m[9]) * out[0] + (v[1] - p.m[10]) * out[1] + (v[2] - p.m[11]) * out[2];
    let reach = 0;
    const studs: number[] = [];
    let upright: { socket: Mat | null; ring: Mat | null; size: number } | null = null;
    for (const cap of path.caps) {
      if ((getParam(cap, "group") ?? "start").toLowerCase() !== end) continue;
      const part = getParam(cap, "part");
      const m = matrixParam(cap, "posOri");
      if (!part || !m) continue;
      const b = this.viewer.partBounds(part);
      if (b.isEmpty()) continue;
      // Upright across the path (its Y square to it): the biggest such piece's socket, under its one upright stud.
      const y = Math.hypot(m[1], m[4], m[7]);
      const size = (b.max.x - b.min.x) * (b.max.y - b.min.y) * (b.max.z - b.min.z);
      if (y > 0 && Math.abs(m[1] * out[0] + m[4] * out[1] + m[7] * out[2]) / y < 0.01 && (!upright || size > upright.size)) {
        const own = this.viewer.partStuds(part).filter((s) => s[4] / (Math.hypot(s[1], s[4], s[7]) || 1) > 0.99);
        const hole = this.viewer.partPorts(part).find((q) => q.kind === "barHole");
        // No stud of its own, but a ring (a minifig chain's end, as a round plate's underside): its hole over the stud.
        const under = own.length === 1 ? own[0] : own.length === 0 && hole ? hole.m : null;
        const socket = under ? compose(m, [1, 0, 0, 0, 1, 0, 0, 0, 1, under[9], b.max.y, under[11]]) : null;
        upright = { socket, ring: hole ? compose(m, hole.m) : null, size };
      }
      for (const x of [b.min.x, b.max.x])
        for (const y of [b.min.y, b.max.y])
          for (const z of [b.min.z, b.max.z]) reach = Math.max(reach, along(transformPoint(m, [x, y, z])));
      for (const s of this.viewer.partStuds(part)) {
        const c = compose(m, s);
        // Pointing out (along its -Y).
        if (-(c[1] * out[0] + c[4] * out[1] + c[7] * out[2]) > 0.99) studs.push(along([c[9], c[10], c[11]]));
      }
    }
    // A stud pointing out at its outer face (a stud is 4 LDU tall).
    return {
      reach,
      stud: studs.some((a) => a >= reach - STUD_HEIGHT - 0.5),
      upright: upright !== null,
      socket: upright?.socket ?? null,
      ring: upright?.ring ?? null,
    };
  }

  /**
   * A point between the ends put on a hole (`port`, the context's space: its
   * -Y out of the part): a plain point through it, going the way it went
   * (in or out); a circle point (a belt's pulley) centred on it, its circle
   * square to the hole, as a pulley on an axle in it.
   */
  private viaOn(edit: NonNullable<Editor["pointDrag"]>, port: Mat): Mat {
    const circle = edit.points[edit.index].circle;
    if (circle) {
      const on = compose(port, circle.plane === "zy" ? ZY_ON_AXLE : XY_ON_AXLE);
      // Going round the way the belt's other pulleys go (the axle's two ends face opposite ways): not crossed between them.
      const other = edit.points.find((p, i) => i !== edit.index && p.circle);
      if (!other?.circle) return on;
      const way = (m: Mat, c: CircleGuide): V3 => {
        const k = c.plane === "zy" ? 0 : 2;
        const s = c.cw ? -1 : 1;
        return [m[k] * s, m[3 + k] * s, m[6 + k] * s];
      };
      const a = way(on, circle);
      const b = way(compose(edit.ref, other.m), other.circle);
      if (a[0] * b[0] + a[1] * b[1] + a[2] * b[2] >= 0) return on;
      // Half a turn across the axle: its normal reversed, still along the axle.
      return compose(on, circle.plane === "zy" ? HALF_TURN_Y : HALF_TURN_X);
    }
    const was = compose(edit.ref, edit.points[edit.index].m);
    // The point's travel is its -Y; the port's -Y points out of the part.
    const same = was[1] * port[1] + was[4] * port[4] + was[7] * port[7] >= 0;
    return same ? port : compose(port, HALF_TURN_X);
  }

  /**
   * The dragged end (the context's space) with its end piece's socket (see
   * endFace) on `stud`, the path's end going with it; turned about the stud
   * (the piece is round) so the path leaves it towards its other end.
   */
  private socketOnStud(edit: NonNullable<Editor["pointDrag"]>, stud: Mat, socket: Mat): Mat {
    const p = edit.points[edit.index].m;
    const rel = compose(inverse(socket), p);
    const first = compose(stud, rel);
    // The way into the path from the end piece: the travel at the start, back against it at the end.
    const k = edit.index === 0 ? -1 : 1;
    const leave: V3 = [first[1] * k, first[4] * k, first[7] * k];
    const other = compose(edit.ref, edit.points[edit.index === 0 ? edit.points.length - 1 : 0].m);
    const toward: V3 = [other[9] - stud[9], other[10] - stud[10], other[11] - stud[11]];
    // Angles about the stud's Y, in its X-Z plane.
    const angle = (v: V3) => Math.atan2(v[0] * stud[2] + v[1] * stud[5] + v[2] * stud[8], v[0] * stud[0] + v[1] * stud[3] + v[2] * stud[6]);
    const up = toward[0] * stud[1] + toward[1] * stud[4] + toward[2] * stud[7];
    const across = Math.hypot(...toward.map((t, i) => t - up * stud[1 + 3 * i]));
    const t = across > 1e-6 ? angle(leave) - angle(toward) : 0;
    const turn = [Math.cos(t), 0, Math.sin(t), 0, 1, 0, -Math.sin(t), 0, Math.cos(t), 0, 0, 0];
    return compose(compose(stud, turn), rel);
  }

  /**
   * Shows the dragged point at `at` (the context's space), the part made
   * again; unless it already is there. An end goes onto `on` (attached to
   * it: see core/flex/attach.ts), or, null, comes off what it was on.
   */
  private previewPoint(
    edit: NonNullable<Editor["pointDrag"]>,
    at: Mat,
    on: PartRef | null,
    keepRoll = false,
    inner: PartRef | null = null,
    lead = 0,
    /** A circle point's radius there (a belt's round a pulley's groove), if not as it was. */
    radius?: number,
  ) {
    const next = at.map(clean);
    if (next.every((v, i) => v === edit.shown[i])) return;
    edit.shown = next;
    edit.op?.revert(this.doc);
    edit.op = null;
    if (!next.every((v, i) => v === clean(edit.from[i]))) {
      const point = compose(inverse(edit.ref), next).map(clean);
      const end = endOf(edit.file, edit.index, edit.points.length);
      // A point between onto a hole (or off one): attached first, so a belt's pulley put on an axle stays there (belt.ts keptLength).
      const lines0 = { ...edit.file, lines: edit.lines };
      const file = end ? lines0 : attach(lines0, edit.index, edit.ref, on, point, inner);
      // An end with the lead of what it goes onto (none, off it, or on something it doesn't slide over).
      const placed = withPoint(edit.points, edit.index, point);
      const moved = radius ? placed.map((p, k) => (k === edit.index ? withRadius(p, radius) : p)) : placed;
      const points = end ? moved.map((p, k) => (k === edit.index ? { ...p, lead: lead || undefined } : p)) : moved;
      // Onto a connector far off: drooping to it, not arching (core/flex/hang.ts drooped); on release, resting on what's under it.
      // A chain's end, wherever it goes: a chain hangs.
      const droop = end && (on || readPath(file)?.turns) ? this.droopOf(file, points) : null;
      // The gentlest curve, arching over what is between: where it drops from when let go.
      const arch = { ...file, lines: reshape(file, points, {}, this.flexCandidates()) };
      // (Drooped, its points between are replaced: off any holes they were through.)
      const hung = droop ? withoutViaAttachments(file) : file;
      edit.droop = droop && end ? { ...droop, file: hung, end, on, point, from: arch, roll: keepRoll && end === "end", lead } : null;
      const fitted = droop ? { ...hung, lines: reshape(hung, droop.points, {}, this.flexCandidates(), droop.length) } : arch;
      // An end piece set on a stud as a plate is (socketOnStud): the end keeps the roll it was given.
      const shaped = keepRoll && end === "end" ? rolledTo(fitted, point) : fitted;
      const lines = end ? attach(shaped, end, edit.ref, on, point, inner, lead).lines : shaped.lines;
      edit.op = new ReplaceFileLines("Move Point", edit.file.key, lines);
      edit.op.apply(this.doc);
      this.keepEndPicked(edit, lines);
    } else this.keepEndPicked(edit, edit.lines);
    void this.afterEdit();
  }

  /**
   * A path of the flexible part being edited (`file`, of `points`) drooped
   * between its ends, if they are far apart and come up out of what they are
   * on (core/flex/hang.ts drooped), or it is a chain (its links turning in
   * turn: it hangs wherever its ends are, if they are closer than it is
   * long): its points, the length it is to be, and which way is down (its
   * own space). Null if it arches as it is.
   */
  private droopOf(file: ModelFile, points: readonly PathPoint[]): { points: PathPoint[]; length: number; down: V3 } | null {
    const ref = this.selectedFlexible()?.ref;
    const status = flexStatus(file);
    if (!ref || !status) return null;
    const toPart = compose(this.resolved().m, ref.m);
    const down: V3 = [toPart[3], toPart[4], toPart[5]];
    const chain = !!readPath(file)?.turns;
    const droop = drooped(points, status.kind.freeLength ? null : status.target, down, chain);
    return droop ? { ...droop, down } : null;
  }

  /** The dragged point picked still, where it is in `lines` (its far end, if points were put between: drooped). */
  private keepEndPicked(edit: NonNullable<Editor["pointDrag"]>, lines: DocLine[]) {
    if (!this.pathPoint || edit.index !== edit.points.length - 1) return;
    const count = readPath({ ...edit.file, lines })?.points.length ?? 0;
    if (count > 0) this.pathPoint = { ...this.pathPoint, index: count - 1 };
  }

  private endPointDrag(commit: boolean) {
    const edit = this.pointDrag;
    this.pointDrag = null;
    if (edit?.op && commit && edit.droop) {
      // Drooped: resting on what's under it, if it can (as Hang does).
      const { file, points, length, down, end, on, point, from, roll, lead } = edit.droop;
      const flex = this.selectedFlexible();
      const path = readPath(from);
      if (flex && path) {
        // (Tubing cut to length: as long as it came out.)
        const free = flexStatus(file)?.kind.freeLength ?? false;
        const shape = (pts: PathPoint[], got?: number) =>
          reshape(file, pts, {}, this.flexCandidates(), free && got ? Math.max(got, length) : length);
        const { lines, clear } = this.restingOn(file, points, flex.ref, shape, { down, length, from: pathCurve(path) }, end);
        // Resting on them, still as long as it is to be; else the gentlest curve, arching over them, as it was.
        const kept = clear && this.keepsLength({ ...file, lines }) ? lines : from.lines;
        // (Its end keeping the roll it was given, as it had while dragged.)
        const rested = roll ? rolledTo({ ...file, lines: kept }, point).lines : kept;
        edit.op.revert(this.doc);
        edit.op = new ReplaceFileLines(
          "Move Point",
          file.key,
          attach({ ...file, lines: rested }, end, edit.ref, on, point, null, lead).lines,
        );
        edit.op.apply(this.doc);
        this.keepEndPicked(edit, rested);
      }
    }
    if (!edit?.op) return this.updateSelectionBox();
    if (commit) this.history.record(edit.op);
    else {
      edit.op.revert(this.doc);
      this.keepEndPicked(edit, edit.lines);
    }
    void this.afterEdit();
  }

  private startPointEdit(handle: GizmoHandle): boolean {
    const flex = this.pathPoint ? this.selectedFlexible() : null;
    const path = flex ? readPath(flex.file) : null;
    if (!flex || !path || !this.pathPoint || !path.points[this.pathPoint.index]) return false;
    this.pointEdit = {
      handle,
      file: flex.file,
      lines: flex.file.lines,
      points: path.points,
      index: this.pathPoint.index,
      ref: flex.ref.m.slice(),
      value: 0,
      op: null,
    };
    return true;
  }

  private dragPointEdit(shownValue: number) {
    const edit = this.pointEdit!;
    const g = this.grid;
    const placed = compose(edit.ref, edit.points[edit.index].m);
    const k = edit.handle.axis;
    const axis = new Vector3(placed[k], placed[3 + k], placed[6 + k]).normalize();
    const value = this.gizmoValueInContext(edit.handle.kind, axis, shownValue);
    let step: number;
    if (edit.handle.kind === "move") {
      // Up and down (nearest the context's y) by the vertical step, across by the across step.
      const vertical = Math.abs(axis.y) > Math.abs(axis.x) && Math.abs(axis.y) > Math.abs(axis.z);
      step = g.snap ? (vertical ? g.vertical : g.across) : FREE.move;
    } else step = g.snap ? g.angle : FREE.angle;
    const snapped = clean(Math.round(value / step) * step);
    if (snapped === edit.value) return;
    edit.value = snapped;

    edit.op?.revert(this.doc);
    edit.op = null;
    if (snapped !== 0) {
      const at = new Vector3(placed[9], placed[10], placed[11]);
      const moved =
        edit.handle.kind === "move"
          ? translated(placed, ...(axis.clone().multiplyScalar(snapped).toArray() as [number, number, number]))
          : compose(rotationAbout(axis, snapped, at), placed);
      const point = compose(inverse(edit.ref), moved).map(clean);
      const file = this.turnedEnd({ ...edit.file, lines: edit.lines }, edit.index, edit.handle, snapped);
      edit.op = new ReplaceFileLines(
        edit.handle.kind === "move" ? "Move Point" : "Turn Point",
        edit.file.key,
        this.withPointSet(file, edit.points, edit.index, point, edit.ref),
      );
      edit.op.apply(this.doc);
    }
    void this.afterEdit();
  }

  /**
   * The file with its twist changed by turning end `index` by `degrees`
   * about the way the path goes there (the gizmo's ring round it: its Y),
   * so the other end stays as it is; any whole number of turns. As it was
   * for any other turn, a point between the ends, or a path BrickEd didn't
   * make (its points' own rolls are kept).
   */
  private turnedEnd(file: ModelFile, index: number, handle: GizmoHandle, degrees: number): ModelFile {
    if (handle.kind === "move" || handle.axis !== 1) return file;
    const path = readPath(file);
    if (!path || !kindOfPath(path)) return file;
    // Turning by a about Y rolls by -a about the way it goes (-Y): the twist from start to end loses that at
    // the end, and gains it at the start.
    const side = index === path.points.length - 1 ? -1 : index === 0 ? 1 : 0;
    return side ? withTwist(file, twistOf(path) + side * degrees) : file;
  }

  /**
   * The lines of `file` with point `index` of `points` set to `point` (the
   * path's own space), the curve fitted again. An end moved off where it
   * was, or turned to come out another way, comes off the part it was on
   * (turned about the way it goes, it stays on). `flexM`: the flexible
   * part's transform.
   */
  private withPointSet(file: ModelFile, points: readonly PathPoint[], index: number, point: Mat, flexM: Mat): DocLine[] {
    const end = endOf(file, index, points.length);
    const was = points[index].m;
    const off =
      Math.hypot(point[9] - was[9], point[10] - was[10], point[11] - was[11]) > 1e-6 ||
      Math.abs(point[1] * was[1] + point[4] * was[4] + point[7] * was[7] - 1) > 1e-6;
    // (A point between, too: one moved off its hole comes off it.)
    const which = end ?? index;
    const kept = off && attachmentsOf(file).some((a) => attachedPoint(a) === which) ? attach(file, which, flexM, null) : file;
    return reshape(kept, withPoint(points, index, point), {}, this.flexCandidates());
  }

  /** The picked path point of the selected flexible part: its index, and where it is in the context's space. */
  private pickedPoint(): { ref: PartRef; file: ModelFile; points: PathPoint[]; index: number; placed: Mat } | null {
    const flex = this.pathPoint ? this.selectedFlexible() : null;
    const path = flex ? readPath(flex.file) : null;
    if (!flex || !path || !this.pathPoint || flex.ref.id !== this.pathPoint.ref) return null;
    const index = this.pathPoint.index;
    const point = path.points[index];
    return point ? { ref: flex.ref, file: flex.file, points: path.points, index, placed: compose(flex.ref.m, point.m) } : null;
  }

  /**
   * Changes the picked path point by `transform` (of the context's space);
   * `turn`: the turn it is, if one. A turn of an end about the way it goes
   * changes the twist, as the gizmo's ring does. One undo step. False if no
   * point is picked.
   */
  private transformPickedPoint(label: "Move Point" | "Turn Point", transform: Mat, turn?: { axis: Vector3; degrees: number }): boolean {
    const picked = this.pickedPoint();
    if (!picked) return false;
    const point = compose(inverse(picked.ref.m), compose(transform, picked.placed)).map(clean);
    let file = picked.file;
    if (turn) {
      // About its own Y (the way it goes, the gizmo's ring round it)? Then the twist, as that ring turns it.
      const y = new Vector3(picked.placed[1], picked.placed[4], picked.placed[7]).normalize();
      const along = turn.axis.clone().normalize().dot(y);
      if (Math.abs(along) > 1 - 1e-6)
        file = this.turnedEnd(file, picked.index, { kind: "rotate", axis: 1 }, Math.sign(along) * turn.degrees);
    }
    this.apply(new ReplaceFileLines(label, picked.file.key, this.withPointSet(file, picked.points, picked.index, point, picked.ref.m)));
    return true;
  }

  /** Moves the picked path point `d` LDU along an axis of the context (Properties' point position). */
  movePathPointBy(axis: 0 | 1 | 2, d: number): boolean {
    if (!Number.isFinite(d) || d === 0) return false;
    const v: [number, number, number] = [0, 0, 0];
    v[axis] = d;
    return this.transformPickedPoint("Move Point", translated(IDENTITY, ...v));
  }

  /**
   * Lets the selected flexible part hang between its ends, as string or a
   * loose tube does (core/flex/hang.ts): sagging down (the model's +Y), as
   * long as the part (tubing cut to length: as the tube it counts as),
   * resting on parts it would hang through if it can (if not, it hangs
   * through them, saying so). Its points between the ends are replaced. One
   * undo step. False, saying
   * why, if it can't: none selected, or its ends are as far apart as it is long.
   */
  hangFlexPart(): boolean {
    const flex = this.selectedFlexible();
    const path = flex ? readPath(flex.file) : null;
    if (!flex || !path) return false;
    if (isLooped(path.content)) {
      this.onBlocked("Not hung: a belt has no ends to hang from.");
      return false;
    }
    const status = flexStatus(flex.file);
    // Tubing cut to length: as long as the tube it counts as, or as it is if longer.
    const length = status ? (status.target ?? Math.max(status.length, status.kind.length)) : pathCurve(path).length;
    // The model's down, in the flexible part's own space.
    const toPart = compose(this.resolved().m, flex.ref.m);
    const down: [number, number, number] = [toPart[3], toPart[4], toPart[5]];
    const points = hang(path.points, length, down);
    if (!points) {
      this.onBlocked("Not hung: its ends are as far apart as it is long. Move them closer first.");
      return false;
    }
    this.pathPoint = null;
    // Its points between replaced: off any holes they were through.
    const base = withoutViaAttachments(flex.file);
    // Draped over what is under it, not through it.
    // Tubing cut to length: as long as it came out resting on what's under it.
    const free = status?.kind.freeLength ?? false;
    const shape = (pts: PathPoint[], got?: number) =>
      reshape(base, pts, {}, this.flexCandidates(), free && got ? Math.max(got, length) : length);
    // (If it can't be, it hangs through them, and says so.)
    const { lines, clear } = this.restingOn(base, points, flex.ref, shape, { down, length, from: pathCurve(path) }, null);
    // Resting on them, still as long as it is to be? Else hung through them.
    const rests = clear && this.keepsLength({ ...base, lines });
    this.apply(new ReplaceFileLines("Hang", flex.file.key, rests ? lines : shape(points)));
    if (!rests) this.onBlocked("Hung, but through a part under it: it's too short to rest on it.");
    return true;
  }

  /**
   * Lays the selected flexible part out as a quick shape (core/flex/shapes.ts),
   * `radius` LDU for the bent ones: its start as it is, as long as the part
   * (tubing cut to length: as long as it is now). Its other end comes off
   * any part it was on. One undo step. False, saying why, if it can't be:
   * too short for the radius, or a band (round circle points).
   */
  shapeFlexPart(shape: QuickShape, radius = 0): boolean {
    const flex = this.selectedFlexible();
    const path = flex ? readPath(flex.file) : null;
    if (!flex || !path) return false;
    const curve = pathCurve(path);
    if ((getParam(path.content, "looped") ?? "").toLowerCase() === "true" || path.points.some((p) => p.circle)) {
      this.onBlocked("Not shaped: it goes round circle points (a band).");
      return false;
    }
    const status = flexStatus(flex.file);
    const length = status ? (status.target ?? status.length) : curve.length;
    const points = quickShape(path.points, shape, length, radius);
    if (typeof points === "string") {
      this.onBlocked(`Not shaped: ${points}`);
      return false;
    }
    this.pathPoint = null;
    // Only its start stays on what it is on: its other points are laid out afresh.
    const file = withAttachments(
      flex.file,
      attachmentsOf(flex.file).filter((a) => a.end === "start"),
    );
    this.apply(new ReplaceFileLines("Shape", flex.file.key, reshape(file, points, {}, this.flexCandidates(), length)));
    return true;
  }

  /**
   * Flips the selected flexible part: mirrored across its start (see
   * core/flex/shapes.ts flipped), so it bends the other way, its twist the
   * other way too; as long as it was. Its start stays on what it is on; its
   * other points come off. One undo step. False, saying why, if it can't be
   * (a belt: it goes where its pulleys are).
   */
  flipFlexPart(): boolean {
    const flex = this.selectedFlexible();
    const path = flex ? readPath(flex.file) : null;
    if (!flex || !path || path.points.length < 2) return false;
    if (isLooped(path.content)) {
      this.onBlocked("Not flipped: a belt goes where its pulleys are.");
      return false;
    }
    this.pathPoint = null;
    const kept = withAttachments(
      flex.file,
      attachmentsOf(flex.file).filter((a) => a.end === "start"),
    );
    const file = kindOfPath(path) ? withTwist(kept, -twistOf(path)) : kept;
    const status = flexStatus(flex.file);
    const length = status ? (status.target ?? status.length) : undefined;
    this.apply(new ReplaceFileLines("Flip", flex.file.key, reshape(file, flipped(path.points), {}, this.flexCandidates(), length)));
    return true;
  }

  /**
   * Pushes the selected flexible part out of the parts it runs through
   * (core/flex/avoid.ts), its ends staying put. One undo step. False, saying
   * so, if it was clear already or can't be made clear (it's left as it was).
   */
  pushOutFlexPart(): boolean {
    const flex = this.selectedFlexible();
    const path = flex ? readPath(flex.file) : null;
    if (!flex || !path) return false;
    if (isLooped(path.content)) {
      this.onBlocked("Not pushed out: a belt goes where its pulleys are.");
      return false;
    }
    // (Its points between may move: off any holes they were through.)
    const base = withoutViaAttachments(flex.file);
    const shape = (pts: PathPoint[]) => reshape(base, pts, {}, this.flexCandidates());
    const { lines, clear } = pushedOut(base, path.points, this.obstacleBoxes(flex.ref), this.flexRadius(flex.file), shape);
    const same = shape(path.points.slice());
    const changed =
      lines.length !== same.length || lines.some((l, i) => l.kind === "raw" && (same[i].kind !== "raw" || same[i].text !== l.text));
    if (!changed) {
      this.onBlocked(
        clear
          ? "It runs into nothing: nothing to push it out of."
          : "Couldn't push it out of the parts it runs into: it's too short to go round them.",
      );
      return false;
    }
    this.pathPoint = null;
    this.apply(new ReplaceFileLines("Push Out", flex.file.key, lines));
    return true;
  }

  /** Whether a flexible part's path is as long as the part is to be (one of a length of its own), within half an LDU. */
  private keepsLength(file: ModelFile): boolean {
    const status = flexStatus(file);
    return !status || status.target === null || Math.abs(status.length - status.target) <= 0.5;
  }

  /**
   * A hung path (`file`, of `points`: flexible part `ref`'s) pushed out of
   * the parts it hangs through, resting on them (core/flex/avoid.ts
   * pushedOut). A chain that can't be, its ends where they are, is tried
   * again with an end on nothing let go (not `held`, the end just put
   * somewhere), if the other is on something: it falls with the rest, and
   * is pulled along, as a real chain's loose end is, coming to rest on what
   * is under it or the ground.
   */
  private restingOn(
    file: ModelFile,
    points: readonly PathPoint[],
    ref: PartRef,
    shape: (points: PathPoint[], length?: number) => DocLine[],
    options: { down: V3; length: number; from: PathCurve },
    held: "start" | "end" | null,
    solids?: { key: string; solid: Solid }[],
  ): { lines: DocLine[]; clear: boolean } {
    const radius = this.flexRadius(file);
    const boxes = this.obstacleBoxes(ref, solids);
    const got = pushedOut(file, points, boxes, radius, shape, options);
    if (got.clear || !readPath(file)?.turns) return got;
    const on = new Set(attachmentsOf(file).flatMap((a) => (a.end ? [a.end] : [])));
    const loose = (e: "start" | "end") => e !== held && !on.has(e);
    const free: FreeEnds = { start: loose("start"), end: loose("end") };
    // One end let go, the other holding it (on something, or just put there).
    if (free.start === free.end) return got;
    const ground = this.groundUnder(ref);
    const again = pushedOut(file, points, ground ? [...boxes, ground] : boxes, radius, shape, { ...options, free });
    return again.clear ? again : got;
  }

  /** The ground under the other parts (the bottom of the lowest), as a box in flexible part `ref`'s own space; null if there are none. */
  private groundUnder(ref: PartRef): Obb | null {
    const keys = this.sync.placements.filter((p) => p.key && childInContext(p.key, this.context) !== ref.id).map((p) => p.key!);
    const b = keys.length ? this.viewer.boundsOf(keys) : null;
    if (!b || b.isEmpty()) return null;
    return groundBox(b.max.y, inverse(compose(this.resolved().m, ref.m)));
  }

  /** The other parts' collision boxes (but hidden ones), in flexible part `ref`'s own space. */
  private obstacleBoxes(ref: PartRef, solids = this.placedSolids()): Obb[] {
    const own = (key: string) => childInContext(key, this.context) === ref.id;
    const toLocal = inverse(compose(this.resolved().m, ref.m));
    return boxesOf(
      solids.filter((p) => !own(p.key)).map((p) => p.solid),
      toLocal,
    );
  }

  /** How thick a flexible part is (its radius, LDU): a belt's from its thickness; else from its middle piece's size across, if known; else 2. */
  private flexRadius(file: ModelFile): number {
    const kind = flexStatus(file)?.kind;
    // A belt: as thick as its description says (its pieces are a unit cylinder, scaled).
    if (kind?.loop) return kind.loop.thickness / 2;
    const middle = kind?.middle;
    const b = middle ? this.viewer.partBounds(middle) : null;
    if (!b || b.isEmpty()) return 2;
    // Its size across the path: the middle of its three sizes (a stretched tube's length along it is 1).
    const sizes = [b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z].sort((x, y) => x - y);
    return Math.max(0.5, sizes[1] / 2);
  }

  /**
   * Twists the selected flexible part `degrees` from its start to its end
   * (its start kept), spread evenly along it. One undo step. False if there
   * is none selected, or it isn't one BrickEd made (its points' rolls are its own).
   */
  setFlexTwist(degrees: number): boolean {
    const flex = this.selectedFlexible();
    const path = flex ? readPath(flex.file) : null;
    if (!flex || !path || !kindOfPath(path) || !Number.isFinite(degrees)) return false;
    if (Math.abs(twistOf(path) - degrees) < 1e-4) return false;
    const file = withTwist(flex.file, degrees);
    this.apply(new ReplaceFileLines("Twist", flex.file.key, reshape(file, path.points, {}, this.flexCandidates())));
    return true;
  }

  private endPointEdit(commit: boolean) {
    const edit = this.pointEdit;
    this.pointEdit = null;
    if (!edit?.op) return this.updateGizmo();
    if (commit) this.history.record(edit.op);
    else edit.op.revert(this.doc);
    void this.afterEdit();
  }

  // ---- Dragging parts ------------------------------------------------------------
  // A press on a selected part and a drag move the selection. Over another
  // part, the part grabbed goes onto its studs (with stud snapping on, and ⌥
  // not held): the stud nearest the pointer, turned to stand on it, the rest
  // of the selection with it. Elsewhere the selection slides on a plane
  // through the point grabbed: level with the ground, or, when the view looks
  // nearly level (Front, Side), upright and facing the view, in whole grid
  // steps. Previewed like a gizmo drag; one undo step when released. The
  // selection moves alone; with ⇧ held (at the press or at any time during
  // the drag), what is joined to it and stacked on it comes too.

  /** Whether placement `key` is (in) a selected reference of the file being edited. */
  private inSelection(key: string): boolean {
    if (this.replaceEdit) return false;
    const child = childInContext(key, this.context);
    return child !== null && this.selection.has(child);
  }

  private startPartDrag(point: Vector3, ray: LdrawRay, key: string) {
    this.stopMotors();
    const refs = this.selectedRefs();
    if (refs.length === 0) return;
    // The selection alone moves (⇧ brings what is joined to it and stacked on it); joints it could snap to.
    const graph = connect(this.jointNodes());
    const moving = new Set(refs.map((r) => r.id));
    const m = this.resolved().m;
    const grab = new Vector3(...pointInContext(m, [point.x, point.y, point.z]));
    const view = new Vector3(...directionInContext(m, [ray.direction.x, ray.direction.y, ray.direction.z])).normalize();
    // Within about 20° of level, a level plane is seen nearly edge on: use the upright one facing the view.
    const normal = Math.abs(view.y) >= 0.35 ? 1 : Math.abs(view.x) > Math.abs(view.z) ? 0 : 2;
    const pivot = this.pivotOf(refs);
    const grabbed = this.sync.placements.find((p) => p.key === key);
    this.partDrag = {
      grab,
      normal,
      placing: grabbed ? this.placing(grabbed.part, compose(inverse(m), grabbed.m), grab.toArray()) : null,
      pivot,
      shownPivot: pivot.clone(),
      moved: IDENTITY.slice(),
      op: null,
      base: moving,
      stacked: null,
      stack: false,
      graph,
      ...this.dragging(graph, moving),
    };
  }

  /** What moves in a part drag of `moving` (ids), as it is now: their placements, and what stops or joins them. */
  private dragging(graph: Graph, moving: Set<number>) {
    const joints = this.jointCandidates(graph, moving);
    return {
      refs: refsOf(this.resolved().file)
        .filter((r) => moving.has(r.id))
        .map((r) => ({ id: r.id, m: r.m.slice() })),
      blocked: this.movingBlocker(moving),
      moving,
      joints: joints.mine.length > 0 && joints.theirs.length > 0 ? joints : null,
      joinedBlockers: new Map<number, Blocker | null>(),
      gearClash: joints.mine.length > 0 ? this.gearClash(graph, moving) : null,
      train: this.trainDragged(moving),
    };
  }

  /**
   * ⇧ went down or up during a part drag: what is stacked on the parts
   * dragged comes too, or is left where it was. Shown again from where they
   * were (the next preview puts them where the pointer is).
   */
  private setStack(edit: NonNullable<Editor["partDrag"]>, stack: boolean) {
    edit.stack = stack;
    edit.op?.revert(this.doc);
    edit.op = null;
    edit.moved = IDENTITY.slice();
    edit.shownPivot = edit.pivot.clone();
    edit.stacked ??= this.connectedTo(edit.graph, edit.base);
    const moving = stack ? new Set([...edit.base, ...edit.stacked]) : edit.base;
    Object.assign(edit, this.dragging(edit.graph, moving));
    void this.afterEdit();
  }

  /**
   * What is stacked on the parts `ids` of the edited file (see
   * core/connect/stacking.ts): standing on their studs, up the stack, with
   * what is joined to them (a minifig standing on a plate: the whole figure).
   */
  private stackedOn(graph: Graph, ids: ReadonlySet<number>): Set<number> {
    return stackedOn(this.stackables(), ids, this.joinedIn(graph));
  }

  /**
   * What ⇧ brings with the parts `ids` (by id, those not among them): every
   * part joined to them, either side of a joint (hips: the whole figure, its
   * torso too), and what is stacked on any of those.
   */
  private connectedTo(graph: Graph, ids: ReadonlySet<number>): Set<number> {
    const joined = this.joinedIn(graph);
    const all = new Set(ids);
    for (const id of ids) for (const j of joined(id)) all.add(j);
    for (const id of this.stackedOn(graph, all)) all.add(id);
    for (const id of ids) all.delete(id);
    return all;
  }

  /** The edited file's parts as stackables (core/connect/stacking.ts: their studs and underside sockets, model space), but `skip`'s. */
  private stackables(skip?: number): Stackable[] {
    const sockets = new Map<string, { xs: number[]; zs: number[]; y: number } | null>();
    const socketsOfPart = (part: string) => {
      if (!sockets.has(part)) {
        const box = this.viewer.partBounds(part);
        sockets.set(
          part,
          undersideSpec(part) ??
            (box.isEmpty()
              ? null
              : socketsOf(box.min.toArray(), box.max.toArray(), this.viewer.partStuds(part), this.viewer.partTubes(part))),
        );
      }
      return sockets.get(part)!;
    };
    const items: Stackable[] = [];
    for (const p of flatten(this.doc).placements) {
      const id = childInContext(p.key, this.context);
      if (id === null || id === skip) continue;
      const lattice = socketsOfPart(p.part);
      const len = Math.hypot(p.m[1], p.m[4], p.m[7]) || 1;
      items.push({
        id,
        studs: this.viewer.partStuds(p.part).map((st) => compose(p.m, st)),
        // And its pegs, at the underside's height: one in an open stud holds it as a socket does (a solid stud would be in the way).
        sockets: lattice
          ? [
              ...lattice.xs.flatMap((x) => lattice.zs.map((z) => transformPoint(p.m, [x, lattice.y, z]) as StackVec)),
              ...pegsOf(this.viewer.partPegs(p.part)).map(([x, z]) => transformPoint(p.m, [x, lattice.y, z]) as StackVec),
            ]
          : [],
        up: [-p.m[1] / len, -p.m[4] / len, -p.m[7] / len],
      });
    }
    return items;
  }

  /** What is joined to a part (by id) in `graph`: its whole assembly (a minifig's legs: the figure). */
  private joinedIn(graph: Graph): (id: number) => number[] {
    const index = new Map(graph.nodes.map((n, i) => [n.id, i]));
    return (id) => {
      const i = index.get(id);
      return i === undefined ? [] : [...assembly(graph, i)].map((n) => graph.nodes[n].id);
    };
  }

  /** Whether placement `key` is (in) one of the parts being dragged. */
  private isDragged(key: string): boolean {
    const child = childInContext(key, this.context);
    return child !== null && !!this.partDrag?.moving.has(child);
  }

  private dragPart(ray: LdrawRay, free: boolean, stack = false) {
    const edit = this.partDrag;
    if (!edit) return;
    if (stack !== edit.stack) this.setStack(edit, stack);
    const pick = free ? null : this.viewer.pickAlong(ray, (key) => this.isDragged(key));
    const moved = this.draggedTo(edit, ray, free, pick);
    // A train motor onto the track, near it or under the pointer.
    if (!free && edit.train) {
      const onto = this.trainSnap(edit.train, moved ?? edit.moved, pick);
      if (onto) return this.previewDrag(edit, onto);
    }
    // Onto a joint it fits, near it or the pointer: from where it would go, or where it is.
    if (!free && edit.joints) {
      const near = pick ? transformPoint(inverse(this.resolved().m), pick.point.toArray()) : null;
      const accept = (m: Mat, joined: number) => {
        // (Not into a gear: with collision detection off too.)
        if (edit.gearClash?.(m)) return false;
        if (!edit.joinedBlockers.has(joined)) edit.joinedBlockers.set(joined, this.movingBlocker(edit.moving, joined));
        return !edit.joinedBlockers.get(joined)?.(m);
      };
      const over = pick ? childInContext(pick.key, this.context) : null;
      const snapped = this.jointSnap(edit.joints.mine, edit.joints.theirs, moved ?? edit.moved, near, true, accept, over);
      if (snapped) return this.previewDrag(edit, snapped);
    }
    if (moved) this.previewDrag(edit, moved);
  }

  /** Where a part drag puts the parts (a transform of the context's space): on studs, or along its plane on the grid; null to stay. */
  private draggedTo(edit: NonNullable<Editor["partDrag"]>, ray: LdrawRay, free: boolean, pick: PickHit | null): Mat | null {
    if (!free && edit.placing) {
      const from = inverse(edit.placing.m);
      const blocked = edit.blocked;
      const accept = blocked ? (m: Mat) => !blocked(compose(m, from)) : undefined;
      const onto = this.studSnap(pick, edit.placing, accept);
      if (onto) return compose(onto, from).map(clean);
      // Else onto the studs under the part itself, as the drag along its plane would put it: the pointer, where
      // it was held, can be off what it is going onto (a long brick held by its end, over a small bogie). Only
      // across a level plane: up and down (a view that looks level), it would go back onto what it was lifted off.
      const along = edit.normal === 1 ? this.alongPlane(edit, ray) : null;
      const under = along && this.studsUnder(edit.placing, compose(along, edit.placing.m), accept);
      if (under) return compose(under, from).map(clean);
    }
    const moved = this.alongPlane(edit, ray);
    if (moved && edit.blocked?.(moved)) return null; // collision detection: it stays at the last place it fitted
    return moved;
  }

  /**
   * Where `placing` goes onto the studs under it, as it would sit at `m`
   * (the context's space): of the highest thing straight below its
   * underside (its own down: looking from its sockets at its corners, the
   * middles of its sides and its middle), not counting what is being
   * dragged. Null if that has no studs within reach.
   */
  private studsUnder(placing: Placing, m: Mat, accept?: (m: Mat) => boolean): Mat | null {
    const { xs, zs, y } = placing.sockets;
    const ctx = this.resolved().m;
    const placed = compose(ctx, m);
    const down = transformPoint([...placed.slice(0, 9), 0, 0, 0], [0, 1, 0]);
    const length = Math.hypot(...down) || 1;
    const d = new Vector3(down[0] / length, down[1] / length, down[2] / length);
    const some = (list: number[]) => [...new Set([list[0], list[Math.floor((list.length - 1) / 2)], list[list.length - 1]])];
    let best: { hit: PickHit; from: StackVec; distance: number } | null = null;
    for (const sx of some(xs))
      for (const sz of some(zs)) {
        const from: StackVec = [sx, y, sz];
        const origin = new Vector3(...transformPoint(placed, from)).addScaledVector(d, -UNDER_FROM);
        const hit = this.viewer.pickAlong({ origin, direction: d }, (key) => this.isDragged(key));
        const distance = hit ? hit.point.distanceTo(origin) : Infinity;
        if (hit && (!best || distance < best.distance)) best = { hit, from, distance };
      }
    return best && this.studSnap(best.hit, { ...placing, handle: best.from }, accept);
  }

  /** Where a part drag along its plane puts the parts (a transform of the context's space), on the grid; null if the pointer is off the plane. */
  private alongPlane(edit: NonNullable<Editor["partDrag"]>, ray: LdrawRay): Mat | null {
    const m = this.resolved().m;
    const o = pointInContext(m, [ray.origin.x, ray.origin.y, ray.origin.z]);
    const d = directionInContext(m, [ray.direction.x, ray.direction.y, ray.direction.z]);
    const n = edit.normal;
    if (Math.abs(d[n]) < 1e-6) return null; // along the plane: no point on it
    const t = (edit.grab.getComponent(n) - o[n]) / d[n];
    if (t < 0) return null; // behind the camera
    const hit = new Vector3(o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t);
    const g = this.grid;
    const across = g.snap ? g.across : FREE.move;
    const vertical = g.snap ? g.vertical : FREE.move;
    const snap = (v: number, step: number) => clean(Math.round(v / step) * step);
    const raw = hit.sub(edit.grab);
    const delta = new Vector3(snap(raw.x, across), snap(raw.y, vertical), snap(raw.z, across)).setComponent(n, 0);
    return translated(IDENTITY, delta.x, delta.y, delta.z);
  }

  /** Shows the selection moved by `moved` (a transform of the context's space), unless it already is. */
  private previewDrag(edit: NonNullable<Editor["partDrag"]>, moved: Mat) {
    if (moved.every((v, i) => v === edit.moved[i])) return;
    edit.moved = moved;
    edit.op?.revert(this.doc);
    edit.op = null;
    edit.shownPivot = new Vector3(...transformPoint(moved, edit.pivot.toArray()));
    if (!moved.every((v, i) => v === IDENTITY[i])) {
      const changes = new Map<number, { m: Mat }>();
      for (const r of edit.refs) changes.set(r.id, { m: compose(moved, r.m).map(clean) });
      edit.op = this.moveOp("Move", new Map([...changes].map(([id, c]) => [id, c.m])), false);
      edit.op.apply(this.doc);
    }
    void this.afterEdit();
  }

  private endPartDrag(commit: boolean) {
    const edit = this.partDrag;
    this.partDrag = null;
    if (!edit?.op) return this.updateGizmo();
    if (commit) {
      this.history.record(this.restAfterDrag(edit.op));
      if (this.pivotPoint) this.pivotPoint = new Vector3(...transformPoint(edit.moved, this.pivotPoint.toArray()));
    } else edit.op.revert(this.doc);
    void this.afterEdit();
  }

  // ---- Joints ----------------------------------------------------------------------
  // Parts join where their connectors meet (core/connect: a minifig's arm in
  // its shoulder, a hand on its wrist, a hand round a bar). Read from each
  // part's description and pieces (the library's text, or the document's own
  // file for a submodel), in the background. A part dragged or dropped near
  // a connector it fits jumps into place (⌥: not); dragging a part takes
  // what it is joined to only with ⇧ (an arm its hand, a torso the whole figure).

  /** Library parts' descriptions and pieces, by name, once read (null: not in the library). */
  private readonly partInfos = new Map<string, PartInfo | null>();
  /** The reads, by name: each done once the part and what it's made of are read (kept: done, it costs nothing to wait on). */
  private readonly infoWaits = new Map<string, Promise<void>>();

  /** Reads the library's `names` (and the parts they're made of) for their connectors; then changed. Done once they're all read. */
  private readPartInfos(names: readonly string[]): Promise<void> {
    const waits = new Set<Promise<void>>();
    const fresh: string[] = [];
    for (const n of new Set(names.map(normaliseName))) {
      const wait = this.infoWaits.get(n);
      if (wait) waits.add(wait);
      else if (!this.partInfos.has(n)) fresh.push(n);
    }
    if (fresh.length > 0) {
      const read = this.readInfoBatch(fresh);
      fresh.forEach((n) => this.infoWaits.set(n, read));
      waits.add(read);
    }
    return Promise.all(waits).then(() => undefined);
  }

  private async readInfoBatch(want: readonly string[]) {
    const texts = await this.partTexts([...want]).catch(() => new Map<string, string | null>());
    const next = new Set<string>();
    for (const n of want) {
      const text = texts.get(n) ?? null;
      if (!text) {
        this.partInfos.set(n, null);
        continue;
      }
      const refs = refsOf(parseDocument(text, n).files[0]).map((r) => ({ file: r.file, m: r.m }));
      this.partInfos.set(n, { description: firstLine(text), refs });
      for (const r of refs) if (isPart(normaliseName(r.file))) next.add(normaliseName(r.file));
    }
    // What they're made of, read here (even if another read has one under way: two reads never wait on each other).
    const kids = [...next].filter((k) => !this.partInfos.has(k));
    if (kids.length > 0) {
      const read = this.readInfoBatch(kids);
      for (const k of kids) if (!this.infoWaits.has(k)) this.infoWaits.set(k, read);
      await read;
    }
    this.refreshPartDrag();
    this.updatePathHandles();
    this.changed();
  }

  /**
   * Parts read during a drag (started before what they're made of was read, as
   * straight after a paste): what it joins, is stopped by and rides on, as now
   * known, for the rest of it. Where it has got to stays.
   */
  private refreshPartDrag() {
    const edit = this.partDrag;
    if (!edit) return;
    // (Worked out from where the parts started, as when it began.)
    edit.op?.revert(this.doc);
    edit.graph = connect(this.jointNodes());
    Object.assign(edit, this.dragging(edit.graph, edit.moving));
    edit.op?.apply(this.doc);
  }

  /** Starts reading what the edited file's parts are made of, for their connectors. */
  private readJointParts() {
    const names = new Set<string>();
    for (const r of refsOf(this.resolved().file)) if (!findFile(this.doc, r.file)) names.add(normaliseName(r.file));
    const missing = [...names].filter((n) => !this.partInfos.has(n));
    if (missing.length > 0) void this.readPartInfos(missing);
  }

  /** A part's connectors in its own space (a submodel's: its parts' free ones), as far as they're read yet. */
  private connectorsFor(file: string): Joinable[] {
    const missing: string[] = [];
    const read = (name: string): PartInfo | null => {
      const f = findFile(this.doc, name);
      if (f) return { description: fileDescription(f), refs: refsOf(f).map((r) => ({ file: r.file, m: r.m })) };
      const n = normaliseName(name);
      const info = this.partInfos.get(n);
      if (info === undefined) missing.push(n);
      return info ?? null;
    };
    const out = [
      ...connectorsOf(file, read, (d, part) => [...minifigConnectors(d, part), ...trackConnectors(part), ...magnetConnectors(part)]),
    ];
    if (missing.length > 0) void this.readPartInfos(missing);
    if (!findFile(this.doc, file)) {
      const ports = this.viewer.partPorts(normaliseName(file));
      out.push(
        ...barSockets(ports),
        ...clipPegs(ports),
        ...clickHingeConnectors(ports),
        ...swivelConnectors(ports),
        ...motorConnectors(normaliseName(file), technicConnectors(ports)),
      );
    }
    return out;
  }

  /** The edited file's parts as the joint graph's nodes (ids: the references'). */
  private jointNodes(): JointNode[] {
    return refsOf(this.resolved().file).map((r) => ({ id: r.id, m: r.m, connectors: this.connectorsFor(r.file) }));
  }

  /**
   * The free connectors of the moving parts (`moving`: ids; not joined to
   * each other), and those of the rest they could join (not joined to any
   * of the rest), placed (the context's space).
   */
  private jointCandidates(graph: Graph, moving: ReadonlySet<number>) {
    const used = new Set<string>();
    for (const l of graph.links) {
      const a = moving.has(graph.nodes[l.socket.node].id);
      const b = moving.has(graph.nodes[l.peg.node].id);
      // Joined inside either group: taken. (A moving part leaving another lets go.)
      if (a === b) {
        used.add(`${l.socket.node}:${l.socket.connector}`);
        used.add(`${l.peg.node}:${l.peg.connector}`);
      }
    }
    // (A hinge's sockets either way up are one: one taken, both are. Not a pin's halves, which are both at its middle.)
    for (const key of [...used]) {
      const [i, k] = key.split(":").map(Number);
      const c = graph.nodes[i].connectors[k];
      if (!EITHER_WAY_UP.has(c.kind)) continue;
      graph.nodes[i].connectors.forEach((o, j) => {
        const at = Math.hypot(o.m[9] - c.m[9], o.m[10] - c.m[10], o.m[11] - c.m[11]);
        if (j !== k && o.kind === c.kind && o.role === c.role && at <= MEET) used.add(`${i}:${j}`);
      });
    }
    const mine: Joinable[] = [];
    const theirs: { c: Joinable; id: number }[] = [];
    graph.nodes.forEach((n, i) =>
      n.connectors.forEach((c, k) => {
        if (used.has(`${i}:${k}`)) return;
        if (moving.has(n.id)) mine.push(placed(c, n.m));
        else theirs.push({ c: placed(c, n.m), id: n.id });
      }),
    );
    return { mine, theirs };
  }

  /**
   * Joint snapping: `moved` (a transform of the context's space, for parts
   * whose free connectors are `mine`, placed before it) changed so that one
   * of them meets one of `theirs` it fits: the pair nearest each other, or
   * whose connector is nearest `near` (the pointer, on a part), within
   * JOINT_REACH, of those `accept` lets be (given the move and the part
   * joined). The part under the pointer (`over`, by id) comes first, its
   * joints within OVER_REACH of the pointer. Of the ways onto one of theirs,
   * the one that tips it over least (a beam onto a pin by whichever face of
   * the hole keeps it the way up it was), then the nearest. It keeps its angle about the joint (`keep`), in the joint's
   * steps; else (a part just added, or a fixed joint) it goes in as the
   * table has it (at the joint's rest: a swivel plate's top in line). Null if none.
   */
  private jointSnap(
    mine: readonly Joinable[],
    theirs: readonly { c: Joinable; id: number }[],
    moved: Mat,
    near: readonly number[] | null,
    keep: boolean,
    accept?: (moved: Mat, joined: number) => boolean,
    over: number | null = null,
  ): Mat | null {
    const pairs: { a: Joinable; b: Joinable; id: number; d: number; own: number; tilt: number; first: boolean }[] = [];
    const origin = (m: Mat) => [m[9], m[10], m[11]];
    const dist = (p: readonly number[], q: readonly number[]) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
    for (const c of mine) {
      const a = placed(c, moved);
      for (const { c: b, id } of theirs) {
        if (a.kind !== b.kind || a.role === b.role) continue;
        const own = dist(origin(a.m), origin(b.m));
        const d = Math.min(own, near ? dist(near, origin(b.m)) : Infinity);
        const first = id === over && !!near && dist(near, origin(b.m)) <= OVER_REACH;
        // (How far it would tip over to join: its axis's angle to theirs, as 1 - cos; a hinge's, with a socket either way
        // up, how far its up (-Y) would turn, the turn taking its frame to theirs (theirs times its inverse): so it goes
        // on by the one that keeps it the way up it was, whichever way its axis lies.)
        const tilt = EITHER_WAY_UP.has(a.kind)
          ? 1 - (b.m[3] * a.m[3] + b.m[4] * a.m[4] + b.m[5] * a.m[5])
          : 1 - (a.m[1] * b.m[1] + a.m[4] * b.m[4] + a.m[7] * b.m[7]);
        if (first || d <= JOINT_REACH) pairs.push({ a, b, id, d, own, tilt, first });
      }
    }
    // (Their connector's nearest: so of the ways onto it, the one that tips it least.)
    const nearest = new Map<Joinable, number>();
    for (const p of pairs) nearest.set(p.b, Math.min(nearest.get(p.b) ?? Infinity, p.d));
    const by = (p: (typeof pairs)[number]) => nearest.get(p.b)!;
    pairs.sort((x, y) => Number(y.first) - Number(x.first) || by(x) - by(y) || x.tilt - y.tilt || x.d - y.d || x.own - y.own);
    for (const { a, b, id } of pairs) {
      const socket = a.role === "socket" ? a : b;
      const peg = a.role === "socket" ? b : a;
      const rel = compose(inverse(socket.m), peg.m);
      const motion = socket.motion;
      // (A part just put on: at the joint's rest.)
      let angle = motion.kind === "turn" ? (motion.rest ?? 0) : 0;
      if (keep && motion.kind !== "fixed") angle = snappedAngle(motion, (Math.atan2(rel[2], rel[0]) * 180) / Math.PI);
      const r = turn([0, 1, 0], angle, [0, 0, 0]);
      // Where the moving connector should be, and the change that puts it there.
      const want = a === peg ? compose(socket.m, r) : compose(peg.m, inverse(r));
      const snapped = compose(compose(want, inverse(a.m)), moved).map(clean);
      if (!accept || accept(snapped, id)) return snapped;
    }
    return null;
  }

  // Turning a joint (Properties, or its handle: a point on a ring about the
  // joint's axis) turns what is on its child's side (see core/connect/graph:
  // an arm and its hand in a shoulder), one undo step. With collision
  // detection on, it stops where it would go into something.

  /**
   * The one part selected and its joints that turn, by name: the links it is
   * in, and those of what it is held on by an axle (a gear's: the axle's in
   * a beam), one for each two parts joined (an axle through both faces of a
   * hole: one). An axle and what it holds, joined to nothing else: it
   * spinning on its own line (SPIN_JOINT). Null if none.
   */
  private selectedJoints(): {
    graph: Graph;
    joints: { link: Link; name: string; min: number; max: number; stops?: readonly number[]; side: ReturnType<typeof beyond> }[];
  } | null {
    const refs = this.selectedRefs();
    if (refs.length !== 1) return null;
    const graph = connect(this.jointNodes());
    const i = graph.nodes.findIndex((n) => n.id === refs[0].id);
    const held = this.heldWith(graph, i);
    const crossing = graph.links.filter((l) => held.has(l.socket.node) !== held.has(l.peg.node));
    if (i >= 0 && crossing.length === 0) {
      const spin = spinJoint(graph, held);
      const side = spin && beyond(spin.graph, spin.link);
      return spin && side ? { graph: spin.graph, joints: [{ link: spin.link, name: SPIN_JOINT, min: -180, max: 180, side }] } : null;
    }
    const pairs = new Set<string>();
    const joints = crossing
      .filter((l) => {
        const pair = [l.socket.node, l.peg.node].sort((a, b) => a - b).join(":");
        return !pairs.has(pair) && !!pairs.add(pair);
      })
      .map((link) => {
        const { name, kind, motion } = socketOf(graph, link);
        const [min, max] = motion.kind === "turn" ? [motion.min, motion.max] : [-180, 180];
        const stops = motion.kind === "turn" ? motion.stops : undefined;
        return { link, name: name ?? kind, min, max, stops, side: turns(motion) ? beyond(graph, link) : null, fixed: !turns(motion) };
      })
      .filter((j) => !j.fixed)
      .sort((a, b) => a.name.localeCompare(b.name));
    return i >= 0 && joints.length > 0 ? { graph, joints } : null;
  }

  /** Node `i` and what is held on the same axle as it, through axle holes (a gear, its axle, the gears beside it): -1, none. */
  private heldWith(graph: Graph, i: number): Set<number> {
    const out = new Set<number>(i >= 0 ? [i] : []);
    const todo = [...out];
    while (todo.length > 0) {
      const n = todo.pop()!;
      for (const l of graph.links) {
        const other = l.socket.node === n ? l.peg.node : l.peg.node === n ? l.socket.node : -1;
        if (other < 0 || out.has(other) || socketOf(graph, l).motion.kind !== "slide") continue;
        out.add(other);
        todo.push(other);
      }
    }
    return out;
  }

  /** The figure the one part selected is in (everything joined to it), if it has joints a pose names; else null. */
  private selectedFigure(): { graph: Graph; nodes: Set<number> } | null {
    const refs = this.selectedRefs();
    if (refs.length !== 1) return null;
    const graph = connect(this.jointNodes());
    const i = graph.nodes.findIndex((n) => n.id === refs[0].id);
    if (i < 0) return null;
    const nodes = assembly(graph, i);
    const named = new Set(MINIFIG_POSES.flatMap((p) => Object.keys(p.angles)));
    const posable = graph.links.some((l) => nodes.has(l.socket.node) && named.has(socketOf(graph, l).name ?? ""));
    return posable ? { graph, nodes } : null;
  }

  /** Puts the figure the selected part is in into pose `name` (MINIFIG_POSES). One undo step ("Pose Minifig"). */
  poseMinifig(name: string) {
    const figure = this.selectedFigure();
    const pose = MINIFIG_POSES.find((p) => p.name === name);
    if (!figure || !pose) return;
    const changes = new Map<number, Mat>();
    for (const [n, m] of posedFigure(figure.graph, figure.nodes, pose.angles)) {
      const was = figure.graph.nodes[n];
      const now = m.map(clean);
      if (now.some((v, k) => Math.abs(v - was.m[k]) > 1e-9)) changes.set(was.id, now);
    }
    if (changes.size > 0) this.apply(this.moveOp("Pose Minifig", changes));
  }

  /** The selected part's joints, for the Properties panel, else null. */
  private jointProperties(): SelectionProperties["joints"] {
    const j = this.selectedJoints();
    return j
      ? j.joints.map(({ link, name, min, max, side }) => ({
          name,
          min,
          max,
          value: Math.round(this.shownJointAngle(j.graph, link) * 100) / 100 || 0,
          turns: side !== null,
        }))
      : null;
  }

  /** A joint's angle as Properties shows it: as it was last turned to (−180, not 180, turned there from below), else as it is. */
  private shownJointAngle(graph: Graph, link: Link): number {
    const shown = this.jointShown;
    const key = `${graph.nodes[link.socket.node].id}:${graph.nodes[link.peg.node].id}`;
    if (!shown || shown.key !== key) return link.angle;
    const off = Math.abs(shown.value - link.angle) % 360;
    return Math.min(off, 360 - off) < 0.005 ? shown.value : link.angle;
  }

  /**
   * Turns joint `joint` (of the selected part's, in Properties' order) to
   * `angle` degrees (kept within its range; a click hinge, its nearest
   * click), as far as it fits: shown at
   * once, one undo step when endJoint commits it.
   */
  previewJoint(angle: number, joint = 0) {
    if (!Number.isFinite(angle)) return;
    this.stopMotors();
    if (this.jointEdit && this.jointEdit.joint !== joint) this.endJoint(true);
    if (!this.jointEdit) {
      const found = this.selectedJoints();
      const j = found?.joints[joint];
      if (!found || !j?.side) return;
      const edit: NonNullable<Editor["jointEdit"]> = {
        joint,
        graph: found.graph,
        link: j.link,
        side: j.side.side,
        ids: this.turnedWith(found.graph, j.link, j.side.nodes),
        driven: this.drivenBy(found.graph, j.link),
        range: [j.min, j.max],
        stops: j.stops,
        target: j.link.angle,
        fits: null,
        op: null,
        stopped: false,
      };
      edit.fits = this.jointFits(edit);
      this.jointEdit = edit;
    }
    const edit = this.jointEdit;
    edit.op?.revert(this.doc);
    edit.op = null;
    // Right round: the way nearest where it was (179 to -179 is on by 2, not back by 358: what it drives would jump); else within its range.
    const round = edit.range[1] - edit.range[0] >= 360;
    const [min, max] = edit.range;
    const target = round
      ? angle + 360 * Math.round((edit.target - angle) / 360)
      : edit.stops
        ? snappedAngle({ kind: "turn", min, max, step: 1, stops: edit.stops }, angle)
        : Math.min(max, Math.max(min, angle));
    edit.target = target;
    // (Gears it drives that jam: it stays.)
    const to = edit.driven ? (edit.fits?.(target) ?? target) : edit.link.angle;
    edit.stopped = to !== target;
    if (Math.abs(to - edit.link.angle) > 1e-9) {
      const t = turnTo(edit.graph, edit.link, to, edit.side);
      const changes = new Map<number, Mat>();
      for (const n of edit.graph.nodes) if (edit.ids.has(n.id)) changes.set(n.id, compose(t, n.m).map(clean));
      // The gears it drives: each about its own line and axis, by its share of the turn (the way the joint's side turns).
      const by = (edit.side === "peg" ? 1 : -1) * (to - edit.link.angle);
      for (const d of edit.driven ?? []) {
        const r = turn(d.axis as [number, number, number], d.factor * by, d.centre as [number, number, number]);
        for (const n of edit.graph.nodes) if (d.ids.has(n.id) && !changes.has(n.id)) changes.set(n.id, compose(r, n.m).map(clean));
      }
      edit.op = this.moveOp("Turn Joint", changes, false);
      edit.op.apply(this.doc);
    }
    void this.afterEdit();
  }

  /**
   * What turns with a joint (by id): its child's side (`side`, by node), and
   * what is stacked on that (a brick on a beam turning about a pin) and
   * joined to those beyond the joint, but not what is joined back to the
   * other side through them.
   */
  private turnedWith(graph: Graph, link: Link, side: ReadonlySet<number>): Set<number> {
    const ids = new Set([...side].map((n) => graph.nodes[n].id));
    const fixed = side.has(link.peg.node) ? link.socket.node : link.peg.node;
    const index = new Map(graph.nodes.map((n, i) => [n.id, i]));
    const cut = coaxial(graph, link);
    /** Joined to a part, not through the joint (nor others on its line); null if the other side is among them. */
    const beyondIt = (id: number) => {
      const i = index.get(id);
      if (i === undefined) return [id];
      const reached = apart(graph, i, cut);
      return reached.has(fixed) ? null : [...reached].map((n) => graph.nodes[n].id);
    };
    for (const id of stackedOn(this.stackables(), ids, (id) => beyondIt(id) ?? [])) if (beyondIt(id)) ids.add(id);
    return ids;
  }

  /**
   * With collision detection on, how far `edit`'s joint turns towards an
   * angle before what it turns would go into another part (a degree at a
   * time, then to the hundredth): the parts it is in already, and the part
   * it is joined to, don't count. Null with it off.
   */
  private jointFits(edit: NonNullable<Editor["jointEdit"]>): ((to: number) => number) | null {
    const other = edit.side === "peg" ? edit.link.socket.node : edit.link.peg.node;
    // (The gears it drives move too: not in its way. Where they go isn't checked.)
    const moving = new Set([...edit.ids, ...(edit.driven ?? []).flatMap((d) => [...d.ids])]);
    const blocked = this.movingBlocker(moving, edit.graph.nodes[other].id);
    if (!blocked) return null;
    const from = edit.link.angle;
    const hits = (a: number) => blocked(turnTo(edit.graph, edit.link, a, edit.side));
    return (to) => {
      const n = Math.min(360, Math.ceil(Math.abs(to - from)));
      let free = from;
      for (let k = 1; k <= n; k++) {
        const a = from + ((to - from) * k) / n;
        if (!hits(a)) {
          free = a;
          continue;
        }
        let hit = a;
        for (let i = 0; i < 10; i++) {
          const mid = (free + hit) / 2;
          if (hits(mid)) hit = mid;
          else free = mid;
        }
        return (to >= from ? Math.floor(free * 100) : Math.ceil(free * 100)) / 100;
      }
      return to;
    };
  }

  /** Ends turning a joint: kept as one undo step (`commit`), or put back. */
  endJoint(commit: boolean) {
    const edit = this.jointEdit;
    this.jointEdit = null;
    if (edit && commit) {
      const { socket, peg } = edit.link;
      this.jointShown = { key: `${edit.graph.nodes[socket.node].id}:${edit.graph.nodes[peg.node].id}`, value: shownAngle(edit.target) };
    }
    if (!edit?.op) return;
    if (commit) this.history.record(this.restAfterDrag(edit.op));
    else edit.op.revert(this.doc);
    void this.afterEdit();
  }

  /** Turns joint `joint` of the selected part to `angle` degrees. One undo step; a notice if it stopped short. */
  setJoint(angle: number, joint = 0) {
    this.previewJoint(angle, joint);
    const stopped = this.jointEdit?.stopped;
    const jammed = this.jointEdit && !this.jointEdit.driven;
    this.endJoint(true);
    if (jammed) this.onBlocked("It can't turn: the gears it turns are held.");
    else if (stopped) this.onBlocked("Stopped where it would go into another part. (Collision detection is on, in the grid settings.)");
  }

  // ---- Motors ---------------------------------------------------------------------

  /** A motor's speed (rpm): as set, else its own (motors.json); 0 if it isn't one. */
  motorSpeed(id: number): number {
    const ref = refsOf(this.resolved().file).find((r) => r.id === id);
    const spec = ref && !findFile(this.doc, ref.file) ? motorSpec(normaliseName(ref.file)) : null;
    return this.motorSpeeds.get(id) ?? spec?.rpm ?? (ref && this.trainSpecOf(ref)?.rpm) ?? 0;
  }

  /** The selected motor, for the Properties panel, else null. */
  private motorProperties(): SelectionProperties["motor"] {
    const refs = this.selectedRefs();
    const spec = refs.length === 1 && !findFile(this.doc, refs[0].file) ? motorSpec(normaliseName(refs[0].file)) : null;
    return spec && { name: spec.name, rpm: this.motorSpeed(refs[0].id) };
  }

  /** Sets the selected motor's speed (rpm; negative: the other way). Running, it changes at once. Not an edit: it isn't saved. */
  setMotorSpeed(rpm: number) {
    const refs = this.selectedRefs();
    if (refs.length !== 1 || !Number.isFinite(rpm) || (!this.motorProperties() && !this.trainSpecOf(refs[0]))) return;
    this.motorSpeeds.set(refs[0].id, rpm);
    this.changed();
  }

  /** Whether the motors are running. */
  get motorsRunning(): boolean {
    return this.motorRun !== null;
  }

  /**
   * Runs the motors with an axle in their output: each turns it, and what it
   * holds and the gears they drive, at its speed, until stopMotors (or an
   * edit) stops them and puts all back. False (and a notice) if none can.
   */
  runMotors(): boolean {
    if (this.motorRun) return true;
    this.endJoint(true);
    this.endWheels(true);
    const graph = connect(this.jointNodes());
    const files = new Map(refsOf(this.resolved().file).map((r) => [r.id, r.file]));
    const drives: NonNullable<Editor["motorRun"]>["drives"] = [];
    const seen = new Set<number>();
    let jammed = false;
    for (const link of graph.links) {
      const motor = graph.nodes[link.socket.node];
      if (motor.connectors[link.socket.connector].name !== MOTOR_JOINT || seen.has(link.socket.node)) continue;
      const file = files.get(motor.id);
      const spec = file ? motorSpec(normaliseName(file)) : null;
      const side = beyond(graph, link);
      if (!spec || !side) continue;
      seen.add(link.socket.node);
      const driven = this.drivenBy(graph, link);
      if (!driven) {
        jammed = true;
        continue;
      }
      // Forward: about the output's line from its first point to its second (the motor's, placed), whichever face the axle is in.
      const s = socketOf(graph, link).m;
      const { from, to } = spec.output;
      const d = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
      const m = motor.m;
      const along = [0, 1, 2].map((r) => m[r * 3] * d[0] + m[r * 3 + 1] * d[1] + m[r * 3 + 2] * d[2]);
      const way = s[1] * along[0] + s[4] * along[1] + s[7] * along[2] < 0 ? -1 : 1;
      drives.push({ id: motor.id, link, side: side.side, way, ids: this.turnedWith(graph, link, side.nodes), driven, angle: 0 });
    }
    // Train motors on track: along it.
    const trains: NonNullable<Editor["motorRun"]>["trains"] = [];
    let offTrack = false;
    for (const r of refsOf(this.resolved().file)) {
      if (!this.trainSpecOf(r)) continue;
      const t = this.trainOn(r.id, graph);
      if (t?.place) trains.push({ ...t, place: t.place, gone: 0 });
      else offTrack = true;
    }
    if (drives.length === 0 && trains.length === 0) {
      this.onBlocked(
        jammed
          ? "It can't turn: the gears it turns are held."
          : offTrack
            ? "No train motor is on a track, and no motor has an axle in its output to turn."
            : "No motor has an axle in its output to turn.",
      );
      return false;
    }
    this.motorRun = { graph, drives, trains, last: null, op: null, frame: requestAnimationFrame((t) => this.runFrame(t)) };
    this.changed();
    return true;
  }

  /** Turns the running motors on by the time since the last frame. */
  private runFrame(now: number) {
    const run = this.motorRun;
    if (!run) return;
    const dt = run.last === null ? 0 : Math.min(0.1, (now - run.last) / 1000);
    run.last = now;
    run.op?.revert(this.doc);
    run.op = null;
    const changes = new Map<number, Mat>();
    for (const d of run.drives) {
      // (rpm: 6° a second each. Not kept within a turn: what it drives turns by a share of it, and would jump back.)
      d.angle += 6 * this.motorSpeed(d.id) * d.way * dt;
      const t = turnTo(run.graph, d.link, d.link.angle + d.angle, d.side);
      for (const n of run.graph.nodes) if (d.ids.has(n.id) && !changes.has(n.id)) changes.set(n.id, compose(t, n.m).map(clean));
      const by = (d.side === "peg" ? 1 : -1) * d.angle;
      for (const g of d.driven) {
        const r = turn(g.axis as [number, number, number], g.factor * by, g.centre as [number, number, number]);
        for (const n of run.graph.nodes) if (g.ids.has(n.id) && !changes.has(n.id)) changes.set(n.id, compose(r, n.m).map(clean));
      }
    }
    const turned: TrainState[] = [];
    for (const t of run.trains) {
      // (rpm: 6° a second; a degree moves it a degree's worth of its wheels' round. At the track's end, it stays there.)
      t.gone += ((6 * this.motorSpeed(t.id) * dt * Math.PI) / 180) * t.spec.wheels.radius;
      const went = this.trainAlong(t, t.gone);
      if (!went) continue;
      t.gone = went.ds;
      this.trainChanges(t, went, changes);
      turned.push(went);
    }
    if (changes.size > 0) {
      // (Its couplings turned on their pins, after: posed for where the beams are now.)
      const move = this.moveOp("Run Motors", changes, false);
      const poses = turned.flatMap((state) => this.couplerOps(state));
      run.op = poses.length > 0 ? new Compound("Run Motors", [move, ...poses]) : move;
      this.unrested = null;
      run.op.apply(this.doc);
      void this.afterEdit();
    }
    run.frame = requestAnimationFrame((t) => this.runFrame(t));
  }

  /** Stops the motors, putting back all they turned (`update`: and shows it). */
  stopMotors(update = true) {
    const run = this.motorRun;
    if (!run) return;
    this.motorRun = null;
    cancelAnimationFrame(run.frame);
    run.op?.revert(this.doc);
    if (update) void this.afterEdit();
  }

  // ---- Trains ---------------------------------------------------------------------
  // Track pieces snap end to end (core/connect/tracks: their ends are
  // connectors). A train motor on track rides along it: turning its wheels
  // (Properties, or Run) moves it, and the rest of the train (trainParts:
  // all held to it by studs or joints) that far along: its wagons, split off
  // at couplings whose beams turn on pins (trainWagons), each following on
  // its bogies with its couplings turned (trainAt). Dragged or dropped by a
  // track, it goes onto it.

  /** A part's lanes (core/connect/tracks), in its own space, as far as they're read yet; none for a submodel. */
  private lanesFor(file: string): readonly Lane[] {
    if (findFile(this.doc, file)) return [];
    const missing: string[] = [];
    const read = (name: string): PartInfo | null => {
      const n = normaliseName(name);
      const info = this.partInfos.get(n);
      if (info === undefined) missing.push(n);
      return info ?? null;
    };
    const out = lanesOf(file, read);
    if (missing.length > 0) void this.readPartInfos(missing);
    return out;
  }

  /** The track in the file being edited, but the parts `skip` (by id), placed. */
  private trackNetOf(skip: ReadonlySet<number>): TrackNet {
    const lanes: PlacedLane[] = [];
    for (const r of refsOf(this.resolved().file)) if (!skip.has(r.id)) lanes.push(...placeLanes(r.id, r.m, this.lanesFor(r.file)));
    return trackNet(lanes);
  }

  /** A reference's train motor (tracks.json), if it is one (a library part). */
  private trainSpecOf(ref: { file: string }): TrainSpec | null {
    return findFile(this.doc, ref.file) ? null : trainSpec(normaliseName(ref.file));
  }

  /**
   * Train motor `id` as it stands: what goes with it (see trainParts), the
   * track but those, and where on it it stands (null: it isn't on track).
   * Null if it isn't a train motor.
   */
  private trainOn(id: number, graph = connect(this.jointNodes())): (Ride & { place: TrackPlace | null }) | null {
    const refs = refsOf(this.resolved().file);
    const ref = refs.find((r) => r.id === id);
    const spec = ref && this.trainSpecOf(ref);
    if (!ref || !spec) return null;
    const ids = this.trainParts(id, refs, graph);
    const net = this.trackNetOf(ids);
    const { lead, wagons } = this.trainWagons(id, ids, refs, graph, net);
    return {
      id,
      spec,
      net,
      place: trainPlace(net, ref.m, spec.wheels, TRAIN_REACH),
      m: ref.m.slice(),
      refs: refs.filter((r) => lead.has(r.id)).map((r) => ({ id: r.id, m: r.m.slice() })),
      wagons,
    };
  }

  /** The buffer beam a reference is, if its coupling turns on a pin (its pose subfile's too): its pin. */
  private couplerOf(ref: { file: string }): StackVec | null {
    const f = findFile(this.doc, ref.file);
    const name = f ? (isPosedFile(f) ? readPose(f)!.part : null) : ref.file;
    return name ? (couplerSpec(normaliseName(name))?.pin ?? null) : null;
  }

  /**
   * Train motor `id`'s parts (`ids`) split at its couplings into what goes
   * with the motor and its wagons. A coupling is a pair of magnets (the
   * graph's links) one of whose beams' couplings turns on its pin; what is
   * held together but by those is a wagon, if it has a bogie on the track
   * (else it goes with what it is coupled to). Each wagon, out from the
   * motor, follows what it is coupled to: its bogies on the track, the
   * coupling's ends as far apart as they are (see trainAt).
   */
  private trainWagons(
    id: number,
    ids: ReadonlySet<number>,
    refs: readonly PartRef[],
    graph: Graph,
    net: TrackNet,
  ): { lead: Set<number>; wagons: Wagon[] } {
    const byId = new Map(refs.filter((r) => ids.has(r.id)).map((r) => [r.id, r]));
    const kindOf = (end: { node: number; connector: number }) => graph.nodes[end.node].connectors[end.connector];
    // The couplings: (part, part) and where their magnets meet.
    const couplings = new Map<string, { a: number; b: number; at: StackVec }>();
    const cut = new Set<string>();
    for (const l of graph.links) {
      const a = graph.nodes[l.peg.node].id;
      const b = graph.nodes[l.socket.node].id;
      if (a === b || !byId.has(a) || !byId.has(b) || kindOf(l.peg).kind !== MAGNET) continue;
      if (!this.couplerOf(byId.get(a)!) && !this.couplerOf(byId.get(b)!)) continue;
      const key = a < b ? `${a} ${b}` : `${b} ${a}`;
      cut.add(key);
      if (!couplings.has(key))
        couplings.set(key, { a, b, at: transformPoint(graph.nodes[l.peg.node].m, kindOf(l.peg).m.slice(9, 12)) as StackVec });
    }
    // What holds together but by them.
    const next = new Map<number, Set<number>>();
    const join = (a: number, b: number) => {
      if (a === b || !byId.has(a) || !byId.has(b) || cut.has(a < b ? `${a} ${b}` : `${b} ${a}`)) return;
      for (const [x, y] of [
        [a, b],
        [b, a],
      ]) {
        const set = next.get(x);
        if (set) set.add(y);
        else next.set(x, new Set([y]));
      }
    };
    for (const l of graph.links) join(graph.nodes[l.peg.node].id, graph.nodes[l.socket.node].id);
    for (const [a, bs] of studNeighbours(this.stackables())) for (const b of bs) join(a, b);
    const groupOf = (from: number) => {
      const out = new Set([from]);
      const todo = [from];
      while (todo.length)
        for (const m of next.get(todo.pop()!) ?? [])
          if (!out.has(m)) {
            out.add(m);
            todo.push(m);
          }
      return out;
    };
    const lead = groupOf(id);
    const wagons: (Wagon & { ids: Set<number> })[] = [];
    // Out from the motor, coupling by coupling: each group's (a wagon's, or the lead's) at its own part.
    // (-1: the motor's; a wagon's index; -2: neither yet.)
    const owner = (part: number): number => {
      if (lead.has(part)) return -1;
      const w = wagons.findIndex((x) => x.ids.has(part));
      return w >= 0 ? w : -2;
    };
    const done = new Set<string>();
    for (let progress = true; progress;) {
      progress = false;
      for (const [key, c] of couplings) {
        if (done.has(key)) continue;
        const [front, back] = owner(c.a) >= -1 ? [c.a, c.b] : [c.b, c.a];
        const fo = owner(front);
        if (fo < -1 || owner(back) >= -1) continue;
        done.add(key);
        progress = true;
        const group = groupOf(back);
        const pivot = (part: number): StackVec => {
          const pin = this.couplerOf(byId.get(part)!);
          return pin ? (transformPoint(byId.get(part)!.m, pin) as StackVec) : c.at;
        };
        const pivots: [StackVec, StackVec] = [pivot(front), pivot(back)];
        const stand = this.wagonStand(
          [...group].map((g) => byId.get(g)!),
          net,
        );
        if (!stand) {
          // No bogie on the track: it goes with what it is coupled to.
          for (const g of group) (fo === -1 ? lead : wagons[fo].ids).add(g);
          continue;
        }
        wagons.push({
          ...stand,
          ids: group,
          refs: [...group].map((g) => ({ id: g, m: byId.get(g)!.m.slice() })),
          front: fo,
          pivots,
          length: Math.hypot(pivots[1][0] - pivots[0][0], pivots[1][2] - pivots[0][2]),
          couplers: [this.couplerOf(byId.get(front)!) ? front : null, this.couplerOf(byId.get(back)!) ? back : null],
        });
      }
    }
    // (A wagon merged into one before it after its refs were taken: its own refs, as they are now.)
    for (const w of wagons) w.refs = [...w.ids].map((g) => ({ id: g, m: byId.get(g)!.m.slice() }));
    // The couplers' movements, read now for when they turn (see couplerOps).
    for (const r of byId.values()) if (this.couplerOf(r)) this.movableOf(r);
    return { lead, wagons: wagons.map(({ ids: _ids, ...w }) => w) };
  }

  /**
   * How a wagon (its parts) stands on the track by its bogies: its frame
   * (one bogie's own; two: along from the second to the first, upright) on
   * the track as near as it is, the wheels in it (touching the rails where
   * they do now), and where. Null without a bogie on the track.
   */
  private wagonStand(parts: readonly PartRef[], net: TrackNet): Pick<Wagon, "frame" | "wheels" | "place"> | null {
    const stood = this.bogieFrame(parts);
    if (!stood) return null;
    const { m, wheels } = stood;
    const place = trainPlace(net, m, { ...wheels, radius: 1 }, TRAIN_REACH);
    if (!place) return null;
    // Its wheels where they touch now: how far above the track its frame is.
    const at = pointAt(net, place);
    const mid = (wheels.axles[0] + wheels.axles[1]) / 2;
    const o = transformPoint(m, [0, 0, mid]);
    const len = Math.hypot(m[1], m[4], m[7]) || 1;
    const contact = ((at[0] - o[0]) * m[1] + (at[1] - o[1]) * m[4] + (at[2] - o[2]) * m[7]) / len;
    const touching = { axles: wheels.axles, contact };
    const frame = trainPose(net, place, touching);
    return frame && { frame, wheels: touching, place };
  }

  /**
   * How the bogies among `parts` (tracks.json "bogies") stand: one bogie's
   * own frame and wheels, or for two or more, a frame along from the
   * second's wheels to the first's (where each touches the rails, midway
   * between its axles), its wheels at both. Null without a bogie.
   */
  private bogieFrame(parts: readonly { m: Mat; file: string }[]): { m: Mat; wheels: { axles: [number, number]; contact: number } } | null {
    const bogies = parts.flatMap((r) => {
      const spec = findFile(this.doc, r.file) ? null : bogieSpec(normaliseName(r.file));
      return spec ? [{ m: r.m, wheels: spec.wheels }] : [];
    });
    if (bogies.length === 0) return null;
    if (bogies.length === 1) return bogies[0];
    const [p, q] = bogies.slice(0, 2).map((b) => transformPoint(b.m, [0, b.wheels.contact, (b.wheels.axles[0] + b.wheels.axles[1]) / 2]));
    const across = Math.hypot(p[0] - q[0], p[2] - q[2]);
    if (across < 1e-6) return null;
    const z = [(p[0] - q[0]) / across, 0, (p[2] - q[2]) / across];
    const contact = bogies[0].wheels.contact;
    // X = Y x Z, Y down (LDraw), origin above the second's contact.
    return { m: [z[2], 0, z[0], 0, 1, 0, -z[0], 0, z[2], q[0], q[1] - contact, q[2]], wheels: { axles: [0, across], contact } };
  }

  /**
   * The parts of the train motor `id` (and it): all that holds to it, by
   * studs either way (what is on it, and what it or that is on: a wagon's
   * bricks and its bogies) or by joints (a coupling's magnets: the wagons
   * behind), and so on, but not through track (or the trains on it too).
   */
  private trainParts(id: number, refs: readonly { id: number; file: string }[], graph: Graph): Set<number> {
    const files = new Map(refs.map((r) => [r.id, r.file]));
    const track = (n: number) => n !== id && this.lanesFor(files.get(n) ?? "").length > 0;
    const joined = this.joinedIn(graph);
    const studs = studNeighbours(this.stackables());
    const out = new Set([id]);
    const todo = [id];
    while (todo.length > 0) {
      const n = todo.pop()!;
      for (const m of [...joined(n), ...(studs.get(n) ?? [])])
        if (!out.has(m) && files.has(m) && !track(m)) {
          out.add(m);
          todo.push(m);
        }
    }
    return out;
  }

  /**
   * Where train `t` stands gone `ds` (LDU, negative: back) along the track
   * from where it stood (see trainAt), and how far it went (less, if it
   * stopped at the track's end, or a wagon would). Null if it can't stand
   * anywhere on it.
   */
  private trainAlong(t: Ride & { place: TrackPlace }, ds: number): TrainState | null {
    const state = this.trainAt(t, ds);
    if (state) return state;
    // Short of the end: as far as all its axles stay on.
    let ok = 0;
    let bad = ds;
    for (let i = 0; i < 30; i++) {
      const mid = (ok + bad) / 2;
      if (this.trainAt(t, mid)) ok = mid;
      else bad = mid;
    }
    return this.trainAt(t, ok);
  }

  /**
   * Train `t` gone `ds` along the track: its motor's parts where its pose
   * there puts them; each wagon, out from it, where its bogies are on the
   * track with its coupling's ends as far apart as they were (the nearest
   * such place to where it would be gone as far); and each coupling's turn
   * on its pins, as the line between its ends turns. Null if any of it would
   * be off the track.
   */
  private trainAt(t: Ride & { place: TrackPlace }, ds: number): TrainState | null {
    const a = along(t.net, t.place, ds);
    const pose = a.short > 1e-6 ? null : trainPose(t.net, a.place, t.spec.wheels);
    if (!pose) return null;
    const lead = compose(pose, inverse(t.m));
    const moves: Mat[] = [];
    const gone: number[] = [];
    const couplers: TrainState["couplers"] = [];
    const turnIn = (by: Mat, v: readonly number[]) => transformPoint([...inverse(by).slice(0, 9), 0, 0, 0], v);
    for (const w of t.wagons) {
      const front = w.front < 0 ? lead : moves[w.front];
      const pin = transformPoint(front, w.pivots[0]);
      const at = (d: number): Mat | null => {
        const b = along(t.net, w.place, d);
        const p = b.short > 1e-6 ? null : trainPose(t.net, b.place, w.wheels);
        return p && compose(p, inverse(w.frame));
      };
      const over = (d: number) => {
        const by = at(d);
        if (!by) return null;
        const own = transformPoint(by, w.pivots[1]);
        return Math.hypot(own[0] - pin[0], own[2] - pin[2]) - w.length;
      };
      const guess = w.front < 0 ? ds : gone[w.front];
      const d = zeroNear(over, guess, 2 * w.length + 40);
      const by = d === null ? null : at(d);
      if (d === null || !by) return null;
      moves.push(by);
      gone.push(d);
      // The coupling's line, from the front's pivot to its own, in each end's own space (as it moved): how far it turned.
      const own = transformPoint(by, w.pivots[1]);
      const was = [w.pivots[1][0] - w.pivots[0][0], 0, w.pivots[1][2] - w.pivots[0][2]];
      const now = [own[0] - pin[0], 0, own[2] - pin[2]];
      if (w.couplers[0] !== null) couplers.push({ id: w.couplers[0], by: within180(yawOf(turnIn(front, now)) - yawOf(was)) });
      if (w.couplers[1] !== null) couplers.push({ id: w.couplers[1], by: within180(yawOf(turnIn(by, now)) - yawOf(was)) });
    }
    return { ds, lead, wagons: moves, couplers };
  }

  /** `changes` with train `t`'s parts where `state` puts them (but those already in them). */
  private trainChanges(t: Ride, state: TrainState, changes = new Map<number, Mat>()): Map<number, Mat> {
    const put = (by: Mat, refs: readonly { id: number; m: Mat }[]) => {
      for (const r of refs) if (!changes.has(r.id)) changes.set(r.id, compose(by, r.m).map(clean));
    };
    put(state.lead, t.refs);
    t.wagons.forEach((w, k) => put(state.wagons[k], w.refs));
    return changes;
  }

  /**
   * The edits that turn train `t`'s couplings on their pins as `state` has
   * them (each beam's coupling posed: see poseOp), as far as their
   * movements are read.
   */
  private couplerOps(state: TrainState): Operation[] {
    const refs = new Map(refsOf(this.resolved().file).map((r) => [r.id, r]));
    const ops: Operation[] = [];
    for (const c of state.couplers) {
      const ref = refs.get(c.id);
      const m = ref && this.movableOf(ref);
      if (!m || m.mechanism.joints.length === 0) continue;
      const way = this.couplerWay(m);
      if (way === 0) continue;
      const values = m.values.map((v, j) => (j === 0 ? v + way * c.by : v));
      const op = this.poseOp(m, clampValues(m.mechanism, values));
      // (Each made with those before it done: a pose subfile's name each its own.)
      if (op) {
        op.apply(this.doc);
        ops.push(op);
      }
    }
    for (const op of [...ops].reverse()) op.revert(this.doc);
    return ops;
  }

  /**
   * Which way a beam's coupling turns as its joint's value goes up, seen
   * across its line (as the coupling's line turns: yawOf, the context's
   * space): 1, -1, or 0 if it doesn't turn about it.
   */
  private couplerWay(m: NonNullable<ReturnType<Editor["movableOf"]>>): number {
    const mech = m.mechanism;
    const index = mech.joints[0].movement.moving[0]?.index;
    if (index === undefined) return 0;
    const yaw = (v: number) => {
      const p = compose(
        m.ref.m,
        posedMechanism(
          mech,
          m.values.map((x, j) => (j === 0 ? v : x)),
          this.poseExtent,
        )[index].m,
      );
      return yawOf([p[0], p[3], p[6]]);
    };
    const v = m.values[0];
    const step = v + 10 <= mech.joints[0].movement.max ? 10 : -10;
    const turned = within180(yaw(v + step) - yaw(v)) * Math.sign(step);
    return Math.abs(turned) < 1e-3 ? 0 : Math.sign(turned);
  }

  /** The edit that puts train `t` as `state` has it: its parts moved (`rest`: see moveOp), its couplings turned. */
  private trainOp(t: Ride, state: TrainState, label: string, rest: boolean): Operation {
    const move = this.moveOp(label, this.trainChanges(t, state), rest);
    const poses = this.couplerOps(state);
    return poses.length > 0 ? new Compound(label, [move, ...poses]) : move;
  }

  /** How far train `t`'s wheels have turned (degrees, not within a turn): how far along the track it is (see travelled). */
  private wheelAngle(t: Ride & { place: TrackPlace }): number {
    return ((travelled(t.net, t.place) / t.spec.wheels.radius) * 180) / Math.PI;
  }

  /** The selected train motor, for the Properties panel, else null. */
  private trainProperties(): SelectionProperties["train"] {
    const refs = this.selectedRefs();
    if (refs.length !== 1 || !this.trainSpecOf(refs[0])) return null;
    const t = this.trainOn(refs[0].id)!;
    const wheels = t.place ? Math.round(this.wheelAngle({ ...t, place: t.place }) * 100) / 100 || 0 : null;
    return { name: t.spec.name, rpm: this.motorSpeed(t.id), wheels };
  }

  /**
   * Turns the selected train motor's wheels to `angle` degrees (see
   * trainProperties), moving it along the track, and what goes with it; with
   * `nearest` (a slider, within a turn), to the angle nearest where they were
   * of those a whole number of turns from it (179 to -179: on by 2). Shown at
   * once, one undo step when endWheels commits it; at the track's end, it
   * stops.
   */
  previewWheels(angle: number, nearest = true) {
    if (!Number.isFinite(angle)) return;
    this.stopMotors();
    if (!this.wheelEdit) {
      const refs = this.selectedRefs();
      const t = refs.length === 1 ? this.trainOn(refs[0].id) : null;
      if (!t?.place) return;
      const ride = { ...t, place: t.place };
      const from = this.wheelAngle(ride);
      this.wheelEdit = { ride, from, target: from, op: null, state: null, stopped: false };
    }
    const edit = this.wheelEdit;
    edit.op?.revert(this.doc);
    edit.op = null;
    edit.target = nearest ? angle + 360 * Math.round((edit.target - angle) / 360) : angle;
    const ds = (((edit.target - edit.from) * Math.PI) / 180) * edit.ride.spec.wheels.radius;
    const went = this.trainAlong(edit.ride, ds);
    edit.stopped = !went || Math.abs(went.ds - ds) > 1e-6;
    edit.state = went;
    if (went) {
      edit.op = this.trainOp(edit.ride, went, "Turn Wheels", false);
      edit.op.apply(this.doc);
    }
    void this.afterEdit();
  }

  /** Ends turning a train motor's wheels: kept as one undo step (`commit`), or put back. */
  endWheels(commit: boolean) {
    const edit = this.wheelEdit;
    this.wheelEdit = null;
    if (!edit?.op) return;
    edit.op.revert(this.doc);
    this.unrested = null;
    if (commit && edit.state) {
      // At rest (see moveOp), its couplings as they were turned.
      const op = this.trainOp(edit.ride, edit.state, "Turn Wheels", true);
      op.apply(this.doc);
      this.history.record(op);
    }
    void this.afterEdit();
  }

  /** Turns the selected train motor's wheels to `angle` degrees: by the difference (see previewWheels). One undo step; a notice at the track's end. */
  setWheels(angle: number) {
    this.previewWheels(angle, false);
    const stopped = this.wheelEdit?.stopped;
    this.endWheels(true);
    if (stopped) this.onBlocked("It stopped at the end of the track.");
  }

  /** The train motor of the parts dragged (`moving`: the selection's one, if only one is), and the track but them; null if none. */
  private trainDragged(moving: ReadonlySet<number>): NonNullable<Editor["partDrag"]>["train"] {
    const refs = this.selectedRefs();
    const trains = refs.filter((r) => this.trainSpecOf(r));
    if (trains.length === 1) return { wheels: this.trainSpecOf(trains[0])!.wheels, m: trains[0].m.slice(), net: this.trackNetOf(moving) };
    if (trains.length > 1) return null;
    // A wagon, or its bogie (or a train base, or wheels on an axle): by its bogies' wheels.
    const frame = this.bogieFrame(refs);
    return frame && { wheels: frame.wheels, m: frame.m.slice(), net: this.trackNetOf(moving) };
  }

  /**
   * A train motor dragged by `moved` (a change of the context's space) onto
   * the track: where the pointer is on it (`pick`), or where it would stand
   * near it; the change that puts it there, facing along it the way nearest
   * it was. Null if it isn't near track.
   */
  private trainSnap(train: NonNullable<NonNullable<Editor["partDrag"]>["train"]>, moved: Mat, pick: PickHit | null): Mat | null {
    const m = compose(moved, train.m);
    const near = pick ? transformPoint(inverse(this.resolved().m), pick.point.toArray()) : null;
    const place =
      (near && locate(train.net, near, [m[2], m[5], m[8]], TRAIN_SNAP)) ??
      trainPlace(train.net, m, { radius: 1, ...train.wheels }, TRAIN_REACH);
    const pose = place && trainPose(train.net, place, train.wheels);
    return pose && compose(pose, inverse(train.m)).map(clean);
  }

  /**
   * The gears turning `link`'s joint drives (core/connect/gears), by id:
   * each group's, the line it turns about, by how much of the joint's turn;
   * none if it spins no gear that meshes; null if they jam.
   */
  private drivenBy(graph: Graph, link: Link): { ids: Set<number>; centre: number[]; axis: number[]; factor: number }[] | null {
    const gears = this.gearsOf(graph).map(({ node, shape }) => placeGear(node, shape, graph.nodes[node].m));
    if (gears.length < 2) return [];
    const train = gearTrain(graph, gears, link);
    return (
      train &&
      train.map((g) => ({ ids: new Set([...g.nodes].map((n) => graph.nodes[n].id)), centre: g.centre, axis: g.axis, factor: g.factor }))
    );
  }

  /** The gears among `graph`'s nodes (library parts gears.ts takes for gears): each node's index and its gear. */
  private gearsOf(graph: Graph): { node: number; shape: GearShape }[] {
    const files = new Map(refsOf(this.resolved().file).map((r) => [r.id, r.file]));
    const out: { node: number; shape: GearShape }[] = [];
    graph.nodes.forEach((n, node) => {
      const file = files.get(n.id);
      if (!file || findFile(this.doc, file)) return;
      const part = normaliseName(file);
      const shape = gearShape(this.viewer.partDescription(part) ?? "", this.viewer.partPorts(part), part);
      if (shape) out.push({ node, shape });
    });
    return out;
  }

  /**
   * Whether a move of the parts `moving` (ids; a transform of the context's
   * space) would put a gear of theirs into one of the rest's (see gears.ts
   * clashes); null if none of them is a gear, or the rest have none.
   */
  private gearClash(graph: Graph, moving: ReadonlySet<number>): ((moved: Mat) => boolean) | null {
    const gears = this.gearsOf(graph);
    const mine = gears.filter((g) => moving.has(graph.nodes[g.node].id));
    const rest = gears.filter((g) => !moving.has(graph.nodes[g.node].id)).map((g) => placeGear(g.node, g.shape, graph.nodes[g.node].m));
    if (mine.length === 0 || rest.length === 0) return null;
    return (moved) =>
      mine.some((g) => {
        const a = placeGear(g.node, g.shape, compose(moved, graph.nodes[g.node].m));
        return rest.some((b) => clashes(a, b));
      });
  }

  /**
   * The selected part's joints' handles (see above): for each, a point on a
   * ring about its axis, where what it turns is (or beside it, for a part
   * on the axis, as a head is), at each angle of its range.
   */
  private updateJointHandles() {
    const found = this.selectedJoints();
    const handles = found?.joints.filter((j) => j.side) ?? [];
    if (!found || handles.length === 0 || this.selectedRefs().length !== 1) {
      this.poseHandle = null;
      return this.viewer.setPathHandles(null, null);
    }
    const toModel = this.resolved().m;
    const ref = this.selectedRefs()[0].id;
    const joints = found.joints.flatMap(({ link, min, max, side }, joint) => {
      if (!side) return [];
      const s = socketOf(found.graph, link).m;
      const axis = [s[1], s[4], s[7]];
      const pivot = [s[9], s[10], s[11]];
      // From the pivot to the middle of the part it turns, off the axis.
      const child = found.graph.nodes[side.side === "socket" ? link.socket.node : link.peg.node];
      const box = this.viewer.partBounds(normaliseName(refsOf(this.resolved().file).find((r) => r.id === child.id)?.file ?? ""));
      const centre = box.isEmpty() ? pivot : transformPoint(child.m, box.getCenter(new Vector3()).toArray());
      let v = centre.map((c, k) => c - pivot[k]);
      const along = v[0] * axis[0] + v[1] * axis[1] + v[2] * axis[2];
      v = v.map((c, k) => c - along * axis[k]);
      const length = Math.hypot(...v);
      v =
        length < 4 ? [s[0] * JOINT_RING, s[3] * JOINT_RING, s[6] * JOINT_RING] : v.map((c) => (c * Math.max(length, JOINT_RING)) / length);
      const sign = side.side === "socket" ? -1 : 1;
      const place = (a: number) => {
        const r = turn(axis as [number, number, number], sign * (a - link.angle), [0, 0, 0]);
        return new Vector3(
          ...transformPoint(
            toModel,
            transformPoint(r, v).map((c, k) => c + pivot[k]),
          ),
        );
      };
      const values = Array.from({ length: JOINT_SAMPLES + 1 }, (_, k) => min + ((max - min) * k) / JOINT_SAMPLES);
      return [{ values, points: values.map(place), at: place(link.angle), joint }];
    });
    const shown = this.poseHandle?.kind === "joint" && this.poseHandle.ref === ref ? Math.min(this.poseHandle.shown, joints.length - 1) : 0;
    this.poseHandle = { kind: "joint", ref, joints, shown };
    this.viewer.setPathHandles(
      joints.map((j) => j.at),
      null,
      joints[shown].points,
    );
  }

  // ---- Stud snapping ----------------------------------------------------------------

  /**
   * A part to snap onto studs (see core/ldraw/studSnap.ts): placed by `m`
   * (the context's space), to end up with `handle` (the context's space)
   * nearest the pointer. Null if its geometry isn't loaded.
   */
  private placing(part: string, m: Mat, handle: readonly number[]): Placing | null {
    const box = this.viewer.partBounds(part);
    if (box.isEmpty()) return null;
    const [min, max] = [box.min.toArray(), box.max.toArray()];
    const duplo = this.viewer.partDuploStuds(part);
    return {
      sockets: undersideSpec(part) ?? socketsOf(min, max, this.viewer.partStuds(part), this.viewer.partTubes(part)),
      // A Duplo part (its studs Duplo's): its underside a Duplo stud apart too, for Duplo studs.
      ...(duplo.length > 0 ? { duplo: socketsOf(min, max, duplo, [], DUPLO_STUD), duploStuds: duplo } : {}),
      studs: this.viewer.partStuds(part),
      open: this.openStuds(part),
      pegs: pegsOf(this.viewer.partPegs(part)),
      handle: transformPoint(inverse(m), handle),
      m,
    };
  }

  /** Which of a part's studs (as partStuds lists them) are open, a peg going down into them (see isOpenStud). */
  private openStuds(part: string): boolean[] {
    const at = (s: readonly number[]) =>
      s
        .slice(9, 12)
        .map((v) => Math.round(v * 10))
        .join(" ");
    const open = new Set(this.viewer.partOpenStuds(part).map(at));
    return this.viewer.partStuds(part).map((s) => open.has(at(s)));
  }

  /**
   * Where `placing` goes onto the studs of the part `hit` (in the context's
   * space), or with its own studs up into the sockets under it: whichever of
   * the hit part's studs and sockets is nearer the point hit, the sockets only
   * when seen from below (not a tile's, from above its top). Null: stud
   * snapping off, nothing hit, or neither within reach of the point hit (the
   * side of a tall part, say).
   */
  private studSnap(hit: PickHit | null, placing: Placing, accept?: (m: Mat) => boolean): Mat | null {
    if (!hit || !this.grid.studs) return null;
    const on = this.sync.placements.find((p) => p.key === hit.key);
    if (!on) return null;
    const toContext = inverse(this.resolved().m);
    const point = transformPoint(toContext, hit.point.toArray());
    const away = (at: readonly number[]) => Math.hypot(at[0] - point[0], at[1] - point[1], at[2] - point[2]);
    // Onto its studs. A Duplo part onto Duplo studs, by its Duplo underside; else onto ordinary studs (a Duplo part
    // too, over four of them).
    const duplo = placing.duplo ? this.viewer.partDuploStuds(on.part) : [];
    const ontoDuplo = placing.duplo !== undefined && duplo.length > 0;
    const [own, sockets] = ontoDuplo ? [duplo, placing.duplo!] : [this.viewer.partStuds(on.part), placing.sockets];
    const studs = own.map((s) => compose(toContext, compose(on.m, s)));
    const reach = duplo.length > 0 ? DUPLO_REACH : STUD_REACH;
    const toStud = Math.min(...studs.map((s) => away(s.slice(9, 12))));
    // Under it: its sockets on the part's own studs (Duplo's on Duplo's).
    const onM = compose(toContext, on.m);
    const below = this.placing(on.part, onM, point);
    const under =
      below && placing.duploStuds?.length && below.duplo
        ? { studs: placing.duploStuds, sockets: below.duplo, reach: DUPLO_REACH }
        : below && placing.studs?.length
          ? { studs: placing.studs, sockets: below.sockets, pegs: below.pegs, reach: STUD_REACH }
          : null;
    let toSocket = Infinity;
    // Looking up, in the part's own space (LDraw's -Y is up): at its underside.
    const up = transformPoint([...onM.slice(0, 9), 0, 0, 0], [0, -1, 0]);
    const d = hit.direction;
    const dir = d ? directionInContext(this.resolved().m, [d.x, d.y, d.z]) : null;
    const fromBelow = dir !== null && dir[0] * up[0] + dir[1] * up[1] + dir[2] * up[2] > 0;
    if (under && fromBelow)
      for (const x of under.sockets.xs)
        for (const z of under.sockets.zs) toSocket = Math.min(toSocket, away(transformPoint(onM, [x, under.sockets.y, z])));
    // (Its pegs too, where the part going under has open studs.)
    const pegs = under && "pegs" in under && placing.open?.some(Boolean) ? under.pegs : undefined;
    if (under && fromBelow && pegs)
      for (const [x, z] of pegs) toSocket = Math.min(toSocket, away(transformPoint(onM, [x, under.sockets.y, z])));
    if (under && toSocket <= under.reach && toSocket < toStud) {
      const snap = snapUnder(placing, under.studs, { sockets: under.sockets, m: onM, pegs }, point, accept);
      return snap ? snap.m.map(clean) : null;
    }
    if (toStud > reach) return null;
    // A Duplo part on Duplo studs has no pegs; else the hit part's open studs take the pegs.
    const snap = ontoDuplo
      ? snapToStuds({ ...placing, sockets, pegs: undefined }, studs, point, accept)
      : snapToStuds({ ...placing, sockets }, studs, point, accept, this.openStuds(on.part));
    return snap ? snap.m.map(clean) : null;
  }

  // ---- Collision detection --------------------------------------------------------
  // With it on (the grid settings), a move or turn that would put parts into
  // others doesn't happen (core/ldraw/collision.ts): keys and the toolbar
  // refuse it (onBlocked), drags of the gizmo or a part stay where they last
  // fitted, stud snapping takes the nearest free studs, and a new or pasted
  // part that would land in something goes up until it is clear. Parts hidden
  // with H don't count; parts the moving ones are already in (a model's own
  // overlaps) don't stop them moving. A movable part's pieces, posed, stop
  // where they'd go into something (see poseFits). The Properties panel's
  // exact values and Snap to Grid aren't checked.

  /** A part's body as placed (LDraw model space), or null (no geometry, or nothing but studs and joints). */
  private solidOf(part: string, m: Mat): Solid | null {
    const boxes = this.viewer.partShape(part);
    if (!boxes || boxes.length === 0) return null;
    const min: [number, number, number] = [Infinity, Infinity, Infinity];
    const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i + 6 <= boxes.length; i += 6)
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k], boxes[i + k]);
        max[k] = Math.max(max[k], boxes[i + 3 + k]);
      }
    return { body: { min, max, boxes }, m };
  }

  /** Every part as the document has it now (it may be ahead of the drawing), but hidden ones. */
  private placedSolids(): { key: string; solid: Solid }[] {
    const out: { key: string; solid: Solid }[] = [];
    for (const p of flatten(this.doc).placements) {
      if (this.isHidden(p.key)) continue;
      const solid = this.solidOf(p.part, p.m);
      if (solid) out.push({ key: p.key, solid });
    }
    return out;
  }

  /**
   * A test for moving `moving` (model space) by a transform of the context's
   * space: whether it would go into another part (all but those `isMoving`
   * says yes to). With `already`, parts they're in now don't count. Null with
   * collision detection off.
   */
  private blocker(moving: Solid[], isMoving: (key: string) => boolean, already: boolean, all = this.placedSolids()): Blocker | null {
    if (!this.grid.collide || moving.length === 0) return null;
    const own = already ? new Obstacles(moving) : null;
    const obstacles = new Obstacles(all.filter((p) => !isMoving(p.key) && !own?.hit([p.solid])).map((p) => p.solid));
    const c = this.resolved().m;
    const toContext = inverse(c);
    return (moved) => {
      const m = compose(c, compose(moved, toContext));
      return obstacles.hit(moving.map((s) => ({ body: s.body, m: compose(m, s.m) })));
    };
  }

  /** A blocker (see blocker) for the parts `ids` (the context's references), but for part `joined` (one they're joined to). */
  private movingBlocker(ids: ReadonlySet<number>, joined?: number): Blocker | null {
    if (!this.grid.collide) return null;
    const of = (key: string) => childInContext(key, this.context);
    const isMoving = (key: string) => {
      const c = of(key);
      return c !== null && ids.has(c);
    };
    const all = this.placedSolids();
    const moving = all.filter((p) => isMoving(p.key)).map((p) => p.solid);
    return this.blocker(moving, (key) => isMoving(key) || (joined !== undefined && of(key) === joined), true, all);
  }

  /**
   * `moved`, raised (the context's -Y) a step at a time until `blocked` lets
   * it be, for a new or pasted part that would land in something. As it was
   * if nothing within 50 steps is clear.
   */
  private lifted(moved: Mat, blocked: Blocker | null, step: number): Mat {
    if (!blocked?.(moved)) return moved;
    for (let i = 1; i <= 50; i++) {
      const up = translated(moved, 0, -i * step, 0).map(clean);
      if (!blocked(up)) return up;
    }
    return moved;
  }

  /** Rounds the selection's positions to the grid (a picked path point's, if one is). */
  snapToGrid() {
    const g = snapSteps(this.grid);
    const snap = (v: number, step: number) => clean(Math.round(v / step) * step);
    const picked = this.pickedPoint();
    if (picked) {
      // A path point: its position (the context's).
      const [x, y, z] = [picked.placed[9], picked.placed[10], picked.placed[11]];
      const d: [number, number, number] = [snap(x, g.across) - x, snap(y, g.vertical) - y, snap(z, g.across) - z];
      if (d.some((v) => Math.abs(v) > 1e-9)) this.transformPickedPoint("Move Point", translated(IDENTITY, ...d));
      return;
    }
    this.transformSelection("Snap to Grid", (m) => {
      const out = m.slice();
      out[9] = snap(out[9], g.across);
      out[10] = snap(out[10], g.vertical);
      out[11] = snap(out[11], g.across);
      return out;
    });
  }

  deleteSelection() {
    // Editing a path point: that point goes (not an end), not the part.
    if (this.pathPoint) return void this.deletePathPoint();
    const ids = this.selectedRefs().map((r) => r.id);
    if (ids.length === 0) return;
    this.apply(new RemoveRefs(ids.length === 1 ? "Delete Part" : "Delete Parts", ids));
  }

  /** The file a reference (by id) refers to, as written ("Engine.ldr"). */
  fileOfRef(id: number): string | null {
    return indexRefs(this.doc).get(id)?.ref.file ?? null;
  }

  /**
   * Deletes references by id, wherever they are (the Model Tree's delete
   * button). One inside a submodel goes from its file, so from every copy.
   */
  deleteRefs(ids: readonly number[]) {
    const live = indexRefs(this.doc);
    const found = ids.filter((id) => live.has(id));
    if (found.length === 0) return;
    this.apply(new RemoveRefs(found.length === 1 ? "Delete Part" : "Delete Parts", found));
  }

  recolourSelection(color: number) {
    const refs = this.selectedRefs();
    if (refs.length === 0) return;
    this.apply(new UpdateRefs("Change Colour", this.doc, new Map(refs.map((r) => [r.id, { color }]))));
  }

  // ---- Replacing parts with fewer (see core/document/replaceParts and replaceSlopes) ----

  /**
   * The ways to replace the selected bricks, plates, tiles and slopes with
   * fewer that fill the same space, best first, or why there are none.
   * Bricks, plates and tiles are filled again together; slopes side by side
   * become wider ones. Parts neither changes are kept.
   */
  async replacementOptions(): Promise<ReplacementOption[] | string> {
    this.endReplacement(false);
    const refs = this.selectedRefs();
    if (refs.length < 2) return "Select two or more bricks, plates, tiles or slopes to replace with fewer.";
    const sub = refs.find((r) => findFile(this.doc, r.file));
    if (sub) return `${contextName(sub)} is a submodel: only bricks, plates, tiles and slopes can be replaced.`;
    const parts = [...new Set(refs.map((r) => normaliseName(r.file)))];
    await Promise.all([this.sync.prepare(parts), this.readPartInfos(parts)]);
    // A moved part ("~Moved to 3023b") is the shape of the part it stands for (and draws); an alias ("=…") its own.
    const said = (part: string) => (this.viewer.partDescription(part) ?? part).replace(/\s+/g, " ").trim();
    const movedTo = (part: string) => /^~moved to (\S+)/i.exec(said(part))?.[1];
    const targets = parts.flatMap((p) => movedTo(p) ?? []).map((t) => normaliseName(`${t.replace(/\.dat$/i, "")}.dat`));
    if (targets.length) await Promise.all([this.sync.prepare(targets), this.readPartInfos(targets)]);
    const describe = (part: string) => {
      const to = movedTo(part);
      return (to ? said(normaliseName(`${to.replace(/\.dat$/i, "")}.dat`)) : said(part)).replace(/^=\s*/, "");
    };
    const bodies: Body[] = [];
    const bases: Body[] = [];
    const slopes: SlopeBody[] = [];
    for (const r of refs) {
      const part = normaliseName(r.file);
      const description = describe(part);
      const box = this.viewer.partBounds(part);
      const shape = basicShape(description);
      const slope = shape ? null : slopeShape(description);
      // (A corner's cells are read from its geometry.)
      const own = shape?.corner ? this.partCells(part, shape) : null;
      const body = shape ? (shape.corner && !own ? null : bodyOf(r, shape, box, own?.centres)) : slope ? slopeBodyOf(r, slope, box) : null;
      if (!body) {
        const known = shape || (slope && slopeFits(slope, box));
        return known
          ? `${description} isn't upright and square to the grid: only those can be replaced.`
          : `${description} isn't a plain brick, plate, tile, baseplate or slope: only those can be replaced.`;
      }
      if (!shape) slopes.push(body as SlopeBody);
      else if (shape.kind === "baseplate") bases.push(body as Body);
      else bodies.push(body as Body);
    }

    const catalogue = await this.replacementCatalogue();
    // The ways of each group: bricks, plates and tiles; baseplates at each height; slopes.
    const groups: ReplacementWay[][] = [];
    let problem: string | null = null;
    const fill = async (list: Body[], layer: number) => {
      if (list.length < 2) return;
      const space = spaceOf(list, layer);
      if (typeof space === "string") problem ??= space;
      else groups.push(await this.plainWays(space, refs, catalogue));
    };
    await fill(bodies, PLATE);
    // Baseplates on a grid of their own, a layer as thick as they are, each height apart.
    const levels = new Map<string, Body[]>();
    for (const b of bases) {
      const key = `${Math.round(b.min[1])} ${Math.round(b.max[1])}`;
      levels.set(key, [...(levels.get(key) ?? []), b]);
    }
    for (const list of levels.values()) await fill(list, list[0].max[1] - list[0].min[1]);
    groups.push(await this.slopeWays(slopeRuns(slopes), catalogue));
    const live = groups.filter((g) => g.length > 0);
    if (live.length === 0) return problem && slopes.length === 0 ? problem : "No fewer parts fill the space these parts do.";

    // Each way of each group (or none of it) with each of the others'.
    let combos: (ReplacementWay | null)[][] = [[]];
    for (const g of live) combos = combos.flatMap((c) => [null, ...g].map((w) => [...c, w]));
    const out: (ReplacementOption & { total: number })[] = [];
    for (const c of combos) {
      const ways = c.filter((w) => w !== null);
      if (ways.length === 0) continue;
      const removes = ways.flatMap((w) => w.removes);
      const kept = refs.length - removes.length;
      const notes = new Set(ways.flatMap((w) => w.notes));
      if (kept > 0) notes.add(`Keeps ${kept} of the parts as they are`);
      const counts = new Map<string, number>();
      for (const n of ways.flatMap((w) => w.names)) counts.set(n, (counts.get(n) ?? 0) + 1);
      const named = [...counts].map(([n, k]) => (k > 1 ? `${k} × ${n}` : n));
      const label = named.length > 4 ? `${named.slice(0, 3).join(", ")} and ${named.length - 3} more kinds` : named.join(", ");
      const placed = ways.flatMap((w) => w.parts);
      out.push({ label, parts: placed, notes: [...notes], replaces: removes.length, removes, total: placed.length + kept });
    }
    out.sort((a, b) => a.total - b.total || a.notes.length - b.notes.length);
    return out.slice(0, 8).map(({ total: _, ...o }) => o);
  }

  /**
   * The library's plain bricks, plates, tiles and baseplates by kind and form
   * (corners' forms read from their geometry), and its slopes by family,
   * depth and width: the one to use first.
   */
  private async replacementCatalogue() {
    const plain = new Map<string, string[]>();
    const forms: { kind: BasicKind; form: Form }[] = [];
    const add = (kind: BasicKind, form: Form, file: string) => {
      const key = `${kind}|${formKey(form)}`;
      const list = plain.get(key);
      if (list) list.push(file);
      else {
        plain.set(key, [file]);
        forms.push({ kind, form });
      }
    };
    const corners: { file: string; shape: BasicShape }[] = [];
    const slopes = new Map<string, Map<number, string[]>>();
    for (const p of this.basicParts()) {
      const s = basicShape(p.description, false);
      if (s?.corner) corners.push({ file: p.file, shape: s });
      else if (s) add(s.kind, boxForm(s.a, s.plates, s.b), p.file);
      if (s) continue;
      const t = slopeShape(p.description, false);
      if (!t) continue;
      const key = `${t.family}|${t.depth}`;
      let widths = slopes.get(key);
      if (!widths) slopes.set(key, (widths = new Map()));
      widths.set(t.width, [...(widths.get(t.width) ?? []), p.file]);
    }
    if (corners.length) {
      const names = corners.map((c) => normaliseName(c.file));
      await Promise.all([this.sync.prepare(names), this.readPartInfos(names)]);
      for (const c of corners) {
        const cells = this.partCells(normaliseName(c.file), c.shape);
        if (cells) add(c.shape.kind, cells.form, c.file);
      }
    }
    return { plain, sizes: formSizes(forms), slopes };
  }

  /**
   * The cells a part fills in its own space (see solidCells), its form and
   * their centres, or null if its geometry isn't loaded. For a corner, whose
   * name doesn't say which cells.
   */
  private partCells(part: string, shape: BasicShape): { form: Form; centres: number[][] } | null {
    const box = this.viewer.partBounds(part);
    const solid = this.viewer.partSolid(part);
    if (box.isEmpty() || !solid) return null;
    const top = box.max.y - shape.plates * PLATE;
    const w = Math.round((box.max.x - box.min.x) / STUD);
    const d = Math.round((box.max.z - box.min.z) / STUD);
    const cells = solidCells(solid.centres, SOLID_CELL, [box.min.x, top, box.min.z], w, shape.plates, d, PLATE);
    if (cells.length === 0) return null;
    const centres = cells.map(([i, j, k]) => [box.min.x + (i + 0.5) * STUD, top + (j + 0.5) * PLATE, box.min.z + (k + 0.5) * STUD]);
    return { form: formOf(w, shape.plates, d, cells), centres };
  }

  /** A piece's parts, made in its colour first. */
  private madeFirst(files: readonly string[], color: number): string[] {
    const made = files.filter((f) => this.madeIn(f)?.has(color));
    return [...made, ...files.filter((f) => !made.includes(f))];
  }

  /** A part's description as a label gives it ("Brick 2 x 4"). */
  private partName(file: string): string {
    return (this.viewer.partDescription(normaliseName(file)) ?? file).replace(/\s+/g, " ").replace(/^Slope Brick /, "Slope ");
  }

  /** The ways fewer bricks, plates, tiles or baseplates fill the cells of the selected ones (see replaceParts). */
  private async plainWays(
    space: Space,
    refs: readonly PartRef[],
    catalogue: Awaited<ReturnType<Editor["replacementCatalogue"]>>,
  ): Promise<ReplacementWay[]> {
    const fills = replacements(space, catalogue.sizes);
    const choices = (p: Piece) => this.madeFirst(catalogue.plain.get(`${p.kind}|${p.form.key}`) ?? [], p.color);
    const wanted = [...new Set(fills.flatMap((f) => f.pieces.flatMap(choices)).map(normaliseName))];
    await Promise.all([this.sync.prepare(wanted), this.readPartInfos(wanted)]);
    const turnOf = new Map(refs.map((r) => [r.id, r.m.slice(0, 9)]));
    const removes = space.bodies.map((b) => b.id);
    const out: ReplacementWay[] = [];
    for (const fill of fills) {
      const notes = new Set(fill.notes);
      const placed: NewRef[] = [];
      for (const p of fill.pieces) {
        const [fx, fy, fz] = p.form.cells[0];
        const owner = space.bodies[space.owner[cellIndex(space, p.i + fx, p.j + fy, p.k + fz)]];
        const target = pieceBounds(space, p);
        const turns = [turnOf.get(owner.id)!, ...QUARTER_TURNS];
        // A form that isn't its whole box (a corner): turned so its cells are the piece's.
        const whole = p.form.cells.length === p.w * p.h * p.d;
        const want = new Set(p.form.cells.map((c) => c.join(",")));
        let found: NewRef | null = null;
        for (const file of choices(p)) {
          const part = normaliseName(file);
          const own = whole ? null : this.partCells(part, { kind: p.kind, a: p.w, b: p.d, plates: p.h });
          if (!whole && !own) continue;
          const fits = (m: Mat) =>
            whole || own!.centres.every((c) => want.has(cellAt(transformPoint(m, c), target.min, space.layer).join(",")));
          const m = placedIn(this.viewer.partBounds(part), turns, target, fits);
          if (m) {
            found = { file, color: p.color, m };
            break;
          }
        }
        if (!found) break;
        const made = this.madeIn(found.file);
        if (made && !made.has(found.color)) notes.add("Not made in this colour");
        placed.push(found);
      }
      if (placed.length !== fill.pieces.length) continue;
      out.push({ parts: placed, removes, notes: [...notes], names: placed.map((p) => this.partName(p.file)) });
    }
    return out;
  }

  /**
   * The ways wider slopes replace the runs of slopes side by side (see
   * replaceSlopes): the first with each run in the fewest, the next with
   * each in its next way, as long as a run has one.
   */
  private async slopeWays(
    runs: readonly SlopeRun[],
    catalogue: Awaited<ReturnType<Editor["replacementCatalogue"]>>,
  ): Promise<ReplacementWay[]> {
    const live = runs
      .map((run) => {
        const widths = catalogue.slopes.get(`${run.family}|${run.depth}`);
        const ways = widths ? partitions(run.width, [...widths.keys()]).filter((w) => w.length < run.bodies.length) : [];
        return { run, widths, ways };
      })
      .filter((r) => r.ways.length > 0);
    if (live.length === 0) return [];
    const wanted = [...new Set(live.flatMap((r) => [...r.widths!.values()].flat()).map(normaliseName))];
    await Promise.all([this.sync.prepare(wanted), this.readPartInfos(wanted)]);
    const out: ReplacementWay[] = [];
    const seen = new Set<string>();
    for (let k = 0; k < Math.max(...live.map((r) => r.ways.length)); k++) {
      const way: ReplacementWay = { parts: [], removes: [], notes: [], names: [] };
      const notes = new Set<string>();
      let whole = true;
      for (const { run, widths, ways } of live) {
        const { pieces, mixed } = runPieces(run, ways[Math.min(k, ways.length - 1)]);
        if (mixed) notes.add("One colour where there were several");
        for (const p of pieces) {
          const min: [number, number, number] = [...run.min];
          const max: [number, number, number] = [...run.max];
          min[run.axis] = run.min[run.axis] + p.from * STUD;
          max[run.axis] = min[run.axis] + p.width * STUD;
          let found: NewRef | null = null;
          for (const file of this.madeFirst(widths!.get(p.width) ?? [], p.color)) {
            const m = fittedTo(this.viewer.partBounds(normaliseName(file)), run.turn, { min, max });
            if (m) {
              found = { file, color: p.color, m };
              break;
            }
          }
          if (!found) {
            whole = false;
            break;
          }
          const made = this.madeIn(found.file);
          if (made && !made.has(found.color)) notes.add("Not made in this colour");
          way.parts.push(found);
          way.names.push(this.partName(found.file));
        }
        if (!whole) break;
        way.removes.push(...run.bodies.map((b) => b.id));
      }
      if (!whole) continue;
      const key = way.parts.map((p) => `${p.file} ${p.color} ${p.m.join(",")}`).join(";");
      if (seen.has(key)) continue;
      seen.add(key);
      way.notes = [...notes];
      out.push(way);
    }
    return out;
  }

  /** Whether a replacement is being shown (see previewReplacement). */
  get replacing(): boolean {
    return this.replaceEdit !== null;
  }

  /**
   * Shows the selected parts replaced by `option` (null: as they are), until
   * endReplacement. The new parts are selected while it shows.
   */
  previewReplacement(option: ReplacementOption | null) {
    const edit = (this.replaceEdit ??= { ids: [...this.selection], op: null });
    edit.op?.revert(this.doc);
    edit.op = null;
    this.selection.clear();
    if (option) {
      // In the place of the first part replaced: in its step.
      const file = this.resolved().file;
      const ids = new Set(edit.ids);
      const gone = new Set(option.removes);
      const at = file.lines.findIndex((l) => l.kind === "ref" && gone.has(l.id));
      const label = option.replaces === 1 ? "Replace Part" : "Replace Parts";
      const insert = new InsertRefs(label, file.key, option.parts, at < 0 ? undefined : at);
      edit.op = new Compound(label, [insert, new RemoveRefs(label, option.removes)]);
      edit.op.apply(this.doc);
      // The new parts, and those it keeps.
      for (const r of insert.refs) this.selection.add(r.id);
      for (const id of ids) if (!gone.has(id)) this.selection.add(id);
    } else for (const id of edit.ids) this.selection.add(id);
    void this.afterEdit();
  }

  /** Ends showing a replacement: kept as one undo step (`commit`), or put back as it was, selected. */
  endReplacement(commit: boolean) {
    const edit = this.replaceEdit;
    if (!edit) return;
    this.replaceEdit = null;
    if (edit.op && commit) this.history.record(edit.op);
    else {
      edit.op?.revert(this.doc);
      this.selection.clear();
      for (const id of edit.ids) this.selection.add(id);
    }
    void this.afterEdit();
    this.onReplacementEnded();
  }

  /**
   * Adds a part where a screen point is: on the studs of the part under it
   * (stud snapping on), else standing on that part or on the ground plane
   * under the model, on the grid. The new part is selected.
   */
  async addPartAt(file: string, color: number, clientX: number, clientY: number) {
    const part = normaliseName(file);
    await Promise.all([this.sync.prepare([part]), this.readPartInfos([part])]);
    const box = this.viewer.partBounds(part);
    const ctx = this.resolved();
    // On studs: the middle of its underside nearest the pointer.
    const middle = box.isEmpty() ? null : box.getCenter(new Vector3()).setY(box.max.y).toArray();
    const placing = middle && this.placing(part, IDENTITY.slice(), middle);
    // Collision detection: the part at the identity in the context, so it is placed by m itself.
    const here = this.grid.collide ? this.solidOf(part, ctx.m.slice()) : null;
    const blocked = here && this.blocker([here], () => false, false);
    const accept = blocked ? (moved: Mat) => !blocked(moved) : undefined;
    let m = placing && this.studSnap(this.viewer.pick(clientX, clientY), placing, accept);
    if (!m) {
      const at = this.dropPoint(clientX, clientY);
      if (!at) return;
      at.y -= box.isEmpty() ? 0 : box.max.y; // the part's underside (its max Y, LDraw -Y up) on the surface
      // Into the context's file, in its own space.
      const [lx, ly, lz] = pointInContext(ctx.m, [at.x, at.y, at.z]);
      const g = this.placeSteps();
      const snap = (v: number, step: number) => clean(Math.round(v / step) * step);
      m = this.lifted(
        [1, 0, 0, 0, 1, 0, 0, 0, 1, snap(lx, g.across), snap(ly, g.vertical), snap(lz, g.across)],
        blocked,
        liftStep(g.vertical),
      );
    }
    // Onto a joint it fits, near the pointer or where it landed (an arm dropped by a shoulder).
    const graph = connect(this.jointNodes());
    const { theirs } = this.jointCandidates(graph, new Set());
    const hit = this.viewer.pick(clientX, clientY);
    const near = hit ? transformPoint(inverse(ctx.m), hit.point.toArray()) : null;
    const over = hit ? childInContext(hit.key, this.context) : null;
    // (A gear: not into another.)
    const name = normaliseName(part);
    const shape = findFile(this.doc, part) ? null : gearShape(this.viewer.partDescription(name) ?? "", this.viewer.partPorts(name), name);
    const gears = shape ? this.gearsOf(graph).map((g) => placeGear(g.node, g.shape, graph.nodes[g.node].m)) : [];
    const clear = shape && gears.length > 0 ? (at: Mat) => !gears.some((b) => clashes(placeGear(-1, shape, at), b)) : undefined;
    m = this.jointSnap(this.connectorsFor(part), theirs, m, near, false, clear, over) ?? m;
    // A train motor or a bogie (or a train base, or wheels on an axle) dropped on track: on it, along it.
    const wheels = findFile(this.doc, part) ? null : (trainSpec(name) ?? bogieSpec(name))?.wheels;
    if (wheels && near) {
      const net = this.trackNetOf(new Set());
      const place = locate(net, near, [m[2], m[5], m[8]], TRAIN_SNAP);
      const pose = place && trainPose(net, place, wheels);
      if (pose) m = pose.map(clean);
    }
    // A flexible part goes in as a path of its own (see core/flex), straight, as the library's part is.
    const description = this.viewer.partDescription(part) ?? "";
    const kind = flexKindOf(part, description);
    const layout = kind ? null : await this.layoutOf(part, description);
    const flexible = kind ? newPathFile(kind, this.newFlexName(part)) : layout ? pathFileFromLayout(layout, this.newFlexName(part)) : null;
    const op = new InsertRefs("Add Part", ctx.file.key, [{ color, m, file: flexible?.name ?? file }], this.insertIndex());
    this.history.apply(flexible ? new Compound("Add Part", [new InsertFiles("Add Part", [flexible]), op]) : op);
    this.selection.clear();
    this.selection.add(op.refs[0].id);
    await this.afterEdit();
  }

  /** A name for a new flexible part's path subfile: "<part>-flex-<n>.ldr", not yet in the document. */
  private newFlexName(part: string): string {
    return freeFlexName(partNumber(part), new Set(this.doc.files.map((f) => f.key)));
  }

  /** Where new and pasted parts snap to: the grid's lattice, or (snapping off) nearly anywhere. */
  private placeSteps() {
    return this.grid.snap ? snapSteps(this.grid) : { across: FREE.move, vertical: FREE.move };
  }

  /**
   * Where something dropped at a screen point lands (LDraw, model space): on
   * top of the part under the point, or on the ground plane under the model.
   */
  private dropPoint(clientX: number, clientY: number): Vector3 | null {
    const hit = this.viewer.pick(clientX, clientY);
    if (hit) return new Vector3(hit.point.x, this.viewer.boundsOf([hit.key]).min.y, hit.point.z);
    const model = this.modelBounds();
    const floor = model.isEmpty() ? 0 : model.max.y;
    const p = this.viewer.pointOnPlane(clientX, clientY, floor);
    return p && p.setY(floor);
  }

  // ---- Clipboard ------------------------------------------------------------------

  /** The selection as LDraw text, or null with nothing selected. */
  copySelection(): string | null {
    const refs = this.selectedRefs();
    return refs.length ? clipboardText(this.doc, refs, this.docId) : null;
  }

  // ---- Parts list ------------------------------------------------------------------

  /**
   * How many of each part in each colour: in the whole model, in the copy of
   * the submodel being edited, in the selection, or in the step shown (of the
   * file being edited; empty with all steps shown). Hidden parts count.
   */
  partsList(scope: PartsListScope): PartsListEntry[] {
    let ps = this.sync.placements;
    if (scope === "submodel") ps = ps.filter((p) => childInContext(p.key, this.context) !== null);
    else if (scope === "selection") ps = ps.filter((p) => this.selection.has(childInContext(p.key, this.context) ?? NaN));
    else if (scope === "step") {
      const shown = this.currentStep;
      const order = this.buildOrder();
      ps = shown === null ? [] : ps.filter((p) => addedIn(order, p.key, shown) && shownAt(order, p.key, shown));
    }
    return partsList(ps);
  }

  /**
   * The model as drawn, for 3D export: every copy shown (hidden parts and
   * later steps left out), with its part's model and colour.
   */
  exportSource(): ExportSource {
    const viewer = this.viewer;
    const models = new Map<string, ReturnType<Viewer["partModel"]>>();
    return {
      placements: this.sync.placements.filter((p) => viewer.hasGeometry(p.part) && !this.sync.hidden(p.key)),
      model: (part) => {
        if (!models.has(part)) models.set(part, viewer.partModel(part));
        return models.get(part);
      },
      label: (part) => {
        const d = viewer.partDescription(part)?.replace(/\s+/g, " ").trim();
        return d ? `${partNumber(part)} ${d}` : partNumber(part);
      },
      colour: (code) => viewer.colorOf(code),
      image: layerPixels,
    };
  }

  /** How many parts the model has, every copy counted (hidden ones and later steps too). */
  get partCount(): number {
    return this.sync.placements.length;
  }

  /** Selects the references of the file being edited that are this part in this colour. How many. */
  /** Selects the parts of the file being edited in a colour (those shown). Resolves to how many. */
  selectColour(color: number): number {
    this.select(
      refsOf(this.resolved().file)
        .filter((r) => r.color === color && this.isShown(this.pathOf(r.id)))
        .map((r) => r.id),
    );
    return this.selection.size;
  }

  selectPartAndColour(part: string, color: number): number {
    this.select(
      refsOf(this.resolved().file)
        .filter((r) => normaliseName(r.file) === part && r.color === color && this.isShown(this.pathOf(r.id)))
        .map((r) => r.id),
    );
    return this.selection.size;
  }

  // ---- Submodels ------------------------------------------------------------------
  // Each command is one undo step (see core/document/submodels.ts). New
  // submodels get a free name ("Submodel.ldr", "Submodel 2.ldr"...), to be
  // renamed in the Model Tree's Submodels list.

  /** The key of the submodel being edited, or null for the main model. */
  get contextFileKey(): string | null {
    return this.context.length ? this.resolved().file.key : null;
  }

  /** The selected references that are submodels (what Inline acts on). */
  selectedSubmodels(): PartRef[] {
    return this.selectedRefs().filter((r) => submodelOf(this.doc, r) !== null);
  }

  /**
   * A new, empty submodel, placed at the origin of the file being edited (in
   * the step shown), and entered, so parts added next go into it.
   */
  newSubmodel(): string {
    const ctx = this.resolved();
    const file = newSubmodelFile(freeSubmodelName(this.doc), []);
    const ref = new InsertRefs(
      "New Submodel",
      ctx.file.key,
      [{ color: 16, m: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], file: file.name }],
      this.insertIndex(),
    );
    this.history.apply(new Compound("New Submodel", [new InsertFiles("New Submodel", [file]), ref]));
    this.setContext([...this.context, ref.refs[0].id], []);
    void this.afterEdit();
    return file.name;
  }

  /**
   * Moves the selection into a new submodel, replaced by one reference to it
   * where the first of them was. The submodel's origin is the selection's
   * centre, on the grid's lattice, so it turns about its middle; it is not
   * turned. The new reference is selected. Resolves to the new file's name.
   */
  moveSelectionToNewSubmodel(): string | null {
    const refs = this.selectedRefs();
    if (refs.length === 0) return null;
    const ctx = this.resolved();
    const c = this.centreOf(refs);
    const g = snapSteps(this.grid);
    const snap = (v: number, step: number) => clean(Math.round(v / step) * step);
    const o = [snap(c.x, g.across), snap(c.y, g.vertical), snap(c.z, g.across)];
    const file = newSubmodelFile(
      freeSubmodelName(this.doc),
      refs.map((r) => ({ color: r.color, m: translated(r.m, -o[0], -o[1], -o[2]).map(clean), file: r.file })),
    );
    // Where the first selected part was: removing the selection leaves the lines before it as they were.
    const at = ctx.file.lines.findIndex((l) => l.kind === "ref" && l.id === refs[0].id);
    const label = "Move to New Submodel";
    const ref = new InsertRefs(label, ctx.file.key, [{ color: 16, m: [1, 0, 0, 0, 1, 0, 0, 0, 1, o[0], o[1], o[2]], file: file.name }], at);
    this.history.apply(
      new Compound(label, [
        new InsertFiles(label, [file]),
        new RemoveRefs(
          label,
          refs.map((r) => r.id),
        ),
        ref,
      ]),
    );
    this.selection.clear();
    this.selection.add(ref.refs[0].id);
    void this.afterEdit();
    return file.name;
  }

  /**
   * Replaces each selected submodel copy with its parts, placed and coloured
   * as the copy was, where the copy was. The submodel's file stays (other
   * copies may use it). The inlined parts are selected.
   */
  inlineSelection(): number {
    const subs = this.selectedSubmodels();
    if (subs.length === 0) return 0;
    const ctx = this.resolved();
    const label = subs.length === 1 ? "Inline Submodel" : "Inline Submodels";
    const index = (id: number) => ctx.file.lines.findIndex((l) => l.kind === "ref" && l.id === id);
    const ops: Operation[] = [];
    const inserted: InsertRefs[] = [];
    // Last first, so each one's place is still right when it is used.
    for (const ref of [...subs].sort((a, b) => index(b.id) - index(a.id))) {
      const insert = new InsertRefs(label, ctx.file.key, inlinedRefs(submodelOf(this.doc, ref)!, ref), index(ref.id));
      ops.push(new RemoveRefs(label, [ref.id]), insert);
      inserted.push(insert);
    }
    this.history.apply(new Compound(label, ops));
    this.selection.clear();
    for (const op of inserted) for (const r of op.refs) this.selection.add(r.id);
    void this.afterEdit();
    return this.selection.size;
  }

  /** The document's submodels, for the Submodels list: name, key, and how many references use each. */
  submodels(): { name: string; key: string; uses: number }[] {
    return submodelFiles(this.doc).map((f) => ({ name: f.name, key: f.key, uses: usesOf(this.doc, f.key).length }));
  }

  /** Why `name` can't be submodel `key`'s new name, or null if it can. */
  submodelNameProblem(key: string, name: string): string | null {
    return nameProblem(this.doc, key, name);
  }

  /** Renames a submodel (and every reference to it). Resolves to a problem with the name, or null when renamed. */
  renameSubmodel(key: string, name: string): string | null {
    const problem = nameProblem(this.doc, key, name);
    if (problem) return problem;
    const to = withExtension(name);
    const f = this.doc.files.find((x) => x.key === key);
    if (!f || f.name === to) return null;
    this.apply(new RenameFile("Rename Submodel", key, to));
    return null;
  }

  /** Moves a submodel up (-1) or down (1) in the file's order. */
  moveSubmodel(key: string, d: -1 | 1) {
    const at = this.doc.files.findIndex((f) => f.key === key);
    const order = submodelFiles(this.doc).map((f) => this.doc.files.indexOf(f));
    const i = order.indexOf(at);
    const j = i + d;
    if (i < 0 || j < 0 || j >= order.length) return;
    this.apply(new MoveFile("Reorder Submodels", key, order[j]));
  }

  /** Deletes a submodel, and every reference to it (one undo step). */
  deleteSubmodel(key: string) {
    if (!submodelFiles(this.doc).some((f) => f.key === key)) return;
    const ids = usesOf(this.doc, key).map((u) => u.ref.id);
    this.apply(new Compound("Delete Submodel", [new RemoveRefs("Delete Submodel", ids), new RemoveFile("Delete Submodel", key)]));
  }

  /** Edits a submodel in place, in its first copy. False if no copy of it is used. */
  editSubmodel(key: string): boolean {
    const path = pathToCopy(this.doc, key);
    if (!path) return false;
    this.setContext(path, []);
    return true;
  }

  /** Adds a copy of a submodel to the file being edited (as pasting one does). Resolves to whether it was added. */
  async addSubmodelCopy(key: string): Promise<boolean> {
    const f = this.doc.files.find((x) => x.key === key);
    if (!f) return false;
    return (await this.paste(`1 16 0 0 0 1 0 0 0 1 0 0 0 1 ${f.name}\n`, null)) > 0;
  }

  /**
   * Makes one copy of a submodel (reference `id`) a submodel of its own: a
   * clone of the file it uses ("Wing (2).ldr"), which that copy now uses, so
   * it can be edited apart from the others. It stays where it was. Resolves
   * to the clone's name, or null if `id` isn't a copy of a submodel.
   */
  cloneSubmodelCopy(id: number): string | null {
    const ref = indexRefs(this.doc).get(id)?.ref;
    const sub = ref && submodelOf(this.doc, ref);
    if (!ref || !sub) return null;
    const clone = cloneFile(this.doc, sub);
    this.apply(
      new Compound("Clone Submodel", [new InsertFiles("Clone Submodel", [clone]), new RepointRef("Clone Submodel", id, clone.name)]),
    );
    return clone.name;
  }

  /** Adds a clone of a submodel (by file key) to the document, used by nothing yet. Resolves to its name. */
  cloneSubmodel(key: string): string | null {
    const f = submodelFiles(this.doc).find((x) => x.key === key);
    if (!f) return null;
    const clone = cloneFile(this.doc, f);
    this.apply(new InsertFiles("Clone Submodel", [clone]));
    return clone.name;
  }

  /**
   * Points every reference to a substitute part (moved or alias, see
   * core/document/substitutes) at the part it stands for, placed and
   * coloured so the model looks the same: one undo step. With `only`
   * (normalised substitute names), just those. Resolves to how many were
   * replaced.
   */
  replaceSubstitutes(subs: ReadonlyMap<string, Substitute>, only?: ReadonlySet<string>): number {
    const changes = substituteChanges(this.doc, subs, only);
    if (changes.size === 0) return 0;
    this.apply(new ReplaceRefs(changes.size === 1 ? "Replace Substitute Part" : "Replace Substitute Parts", changes));
    return changes.size;
  }

  /** The submodels whose turn can be moved into their parts, so both read square (core/document/straighten), by name. */
  straightenable(): string[] {
    return straightening(this.doc).files;
  }

  /**
   * Straightens the rotations of the submodels that can be (see straightenable):
   * the model looks the same. One undo step; resolves to how many submodels.
   */
  straightenRotations(): number {
    const s = straightening(this.doc);
    if (s.changes.size === 0) return 0;
    this.apply(new UpdateRefs("Straighten Rotations", this.doc, new Map([...s.changes].map(([id, m]) => [id, { m }]))));
    return s.files.length;
  }

  /** Copies the selection, then deletes it (one undo step). */
  cutSelection(): string | null {
    const text = this.copySelection();
    if (text)
      this.apply(
        new RemoveRefs(
          "Cut",
          this.selectedRefs().map((r) => r.id),
        ),
      );
    return text;
  }

  /**
   * Pastes LDraw reference lines into the submodel being edited, keeping
   * their layout: where the pointer is over a view (standing on what's
   * under it), else stacked on top of where they were copied from. Moves
   * are whole grid steps, so pasted parts stay on the grid they were on.
   * Submodels that would end up inside themselves are left out. The pasted
   * parts are selected. Resolves to how many were pasted.
   */
  async paste(text: string, at: { clientX: number; clientY: number } | null = this.viewer.pointer): Promise<number> {
    const ctx = this.resolved();
    // The clipboard's submodel files: added, reused, or added renamed (see planPaste).
    const plan = planPaste(this.doc, readClipboard(text), this.docId);
    const merged: LdrDocument = { ...this.doc, files: [...this.doc.files, ...plan.files] };
    const refs = plan.refs.filter((r) => !wouldContainItself(merged, ctx.file.key, r.file));
    if (refs.length === 0) return 0;
    const used = new Set(filesUsedBy(merged, refs));
    const files = plan.files.filter((f) => used.has(f));

    // The group's bounds, in the space it was copied in: every part copy in it, submodels expanded.
    const group = flatten(merged, {
      name: "paste",
      key: "paste",
      header: null,
      noFile: null,
      lines: refs.map((r) => ({ kind: "ref", id: newRefId(), color: r.color, m: r.m, file: r.file, raw: null })),
    }).placements;
    // Library parts only: the new files' embedded parts load once they are in the document.
    const incoming = new Set(files.map((f) => f.key));
    await this.sync.prepare([...new Set(group.map((p) => p.part))].filter((n) => !incoming.has(n)));
    const box = new Box3();
    const tmp = new Box3();
    const mat = new Matrix4();
    const bottoms = new Map<(typeof group)[number], number>();
    for (const p of group) {
      const b = this.viewer.hasGeometry(p.part) ? this.viewer.partBounds(p.part) : new Box3();
      if (b.isEmpty()) box.expandByPoint(new Vector3(p.m[9], p.m[10], p.m[11]));
      else {
        box.union(tmp.copy(b).applyMatrix4(mat.fromArray(toColumnMajor(p.m))));
        bottoms.set(p, tmp.max.y);
      }
    }
    const g = this.placeSteps();
    const snap = (v: number, step: number) => clean(Math.round(v / step) * step);
    const c = box.getCenter(new Vector3());
    // Collision detection: the group as copied (in the context's space), placed by a move of it.
    const blocked = this.grid.collide
      ? this.blocker(
          group.map((p) => this.solidOf(p.part, compose(ctx.m, p.m))).filter((s): s is Solid => s !== null),
          () => false,
          false,
        )
      : null;
    // On studs: by one of the parts at the bottom of the group (the one nearest its middle), its underside's middle nearest the pointer.
    let onto: Mat | null = null;
    if (at && bottoms.size) {
      const lowest = Math.max(...bottoms.values());
      const anchor = [...bottoms]
        .filter(([, y]) => y >= lowest - 1)
        .map(([p]) => p)
        .sort((a, b) => Math.hypot(a.m[9] - c.x, a.m[11] - c.z) - Math.hypot(b.m[9] - c.x, b.m[11] - c.z))[0];
      const placing = this.placing(anchor.part, anchor.m, [c.x, box.max.y, c.z]);
      const from = inverse(anchor.m);
      const accept = blocked ? (m: Mat) => !blocked(compose(m, from)) : undefined;
      const on = placing && this.studSnap(this.viewer.pick(at.clientX, at.clientY), placing, accept);
      if (on) onto = compose(on, from);
    }
    let moved: PartRef[] | { color: number; m: Mat; file: string }[];
    if (onto) moved = refs.map((r) => ({ ...r, m: compose(onto, r.m).map(clean) }));
    else {
      const point = at ? this.dropPoint(at.clientX, at.clientY) : null;
      let d: [number, number, number];
      if (point) {
        // Its underside centre on the point.
        const [x, y, z] = pointInContext(ctx.m, [point.x, point.y, point.z]);
        d = [snap(x - c.x, g.across), snap(y - box.max.y, g.vertical), snap(z - c.z, g.across)];
      } else {
        d = [0, -Math.max(snap(box.max.y - box.min.y, g.vertical), g.vertical), 0]; // on top (LDraw -Y up)
      }
      const shift = this.lifted(translated(IDENTITY, d[0], d[1], d[2]), blocked, liftStep(g.vertical));
      moved = refs.map((r) => ({ ...r, m: translated(r.m, shift[9], shift[10], shift[11]) }));
    }
    const label = refs.length === 1 ? "Paste Part" : "Paste Parts";
    const insert = new InsertRefs(label, ctx.file.key, moved, this.insertIndex());
    this.history.apply(files.length ? new Compound(label, [new InsertFiles(label, files), insert]) : insert);
    this.selection.clear();
    for (const r of insert.refs) this.selection.add(r.id);
    await this.afterEdit();
    return refs.length;
  }

  // ---- View -----------------------------------------------------------------------

  /** Frames the model in the active view (keeping its direction). */
  frame() {
    this.viewer.frameActive();
  }

  /** Baseplate colour under the model (realistic renderer), or null for none. */
  async setGround(color: number | null) {
    this.groundColor = color;
    this.viewer.setBaseplate(color !== null);
    await this.reloadGround();
  }

  private async reloadGround() {
    if (this.groundColor !== null && this.sync.placements.length > 0) await this.sync.loadGround(this.groundColor);
  }

  /** Bounds of the whole model in LDraw space. */
  modelBounds(): Box3 {
    return this.viewer.boundsOf(this.sync.placements.map((p) => p.key));
  }
}

const clean = (n: number) => Math.round(n * 1e9) / 1e9 || 0; // (no -0)

/** A part's description: its text's first line, "0 " off. */
const firstLine = (text: string) =>
  text
    .split(/\r?\n/)[0]
    .replace(/^\s*0\s+/, "")
    .trim();

/** A document file's description: its first comment line (not a meta line such as Name:). */
function fileDescription(f: ModelFile): string {
  for (const l of f.lines) {
    if (l.kind !== "raw") return "";
    const m = /^\s*0\s+(.*)$/.exec(l.text);
    if (m && !/^(Name:|Author:|!|FILE\b|NOFILE\b|BFC\b|STEP\b)/i.test(m[1])) return m[1].trim();
  }
  return "";
}

/** What a parts list counts (see Editor.partsList). */
export type PartsListScope = "model" | "submodel" | "selection" | "step";

/** A way to replace the selected parts with fewer (see Editor.replacementOptions). */
export interface ReplacementOption {
  /** The parts, by description ("2 × Brick 1 x 4, Plate 2 x 4"). */
  label: string;
  /** The new parts, in the file being edited. */
  parts: NewRef[];
  /** What it changes besides the parts ("Studs where the top was smooth"). */
  notes: string[];
  /** How many parts it replaces. */
  replaces: number;
  /** The parts it replaces (by id): the others selected are kept. */
  removes: number[];
}

/** Part of a replacement: the parts it puts in, those they replace, what it changes, and the new parts' names. */
interface ReplacementWay {
  parts: NewRef[];
  removes: number[];
  notes: string[];
  names: string[];
}

/** Whether a slope's bounds are as its description says: its width along x, its depth along z. */
function slopeFits(slope: SlopeShape, box: Box3): boolean {
  const near = (v: number, t: number) => Math.abs(v - t) < 1;
  return !box.isEmpty() && near(box.max.x - box.min.x, slope.width * STUD) && near(box.max.z - box.min.z, slope.depth * STUD);
}

/** A selected slope as replaceSlopes reads it: upright and square, and its bounds as its description says. */
function slopeBodyOf(r: PartRef, slope: SlopeShape, box: Box3): SlopeBody | null {
  if (!slopeFits(slope, box) || !uprightTurn(r.m)) return null;
  const { lo, hi } = turnedBox(box, r.m);
  return {
    id: r.id,
    color: r.color,
    family: slope.family,
    depth: slope.depth,
    width: slope.width,
    turn: r.m.slice(0, 9),
    min: [lo[0], lo[1], lo[2]],
    max: [hi[0], hi[1], hi[2]],
  };
}

/** A placement putting a part whose bounds are `box`, turned by `turn`, exactly in `target` (its bounds there), or null if it isn't that size. */
function fittedTo(box: Box3, turn: readonly number[], target: { min: readonly number[]; max: readonly number[] }): Mat | null {
  if (box.isEmpty()) return null;
  const { lo, hi } = turnedBox(box, turn);
  for (let c = 0; c < 3; c++) if (Math.abs(hi[c] - lo[c] - (target.max[c] - target.min[c])) > 1) return null;
  const at = [0, 1, 2].map((c) => (target.min[c] + target.max[c]) / 2 - (lo[c] + hi[c]) / 2);
  return [...turn, ...at].map(clean);
}

/** Whether a placement only turns a part about its vertical by quarter turns (or mirrors it): it stands upright, square to the grid. */
function uprightTurn(m: readonly number[]): boolean {
  const near = (v: number, t: number) => Math.abs(v - t) < 1e-6;
  if (!near(m[4], 1) || [m[1], m[3], m[5], m[7]].some((v) => !near(v, 0))) return false;
  return [m[0], m[2], m[6], m[8]].every((v) => near(v, 0) || near(Math.abs(v), 1));
}

/** A box's corners placed by a 3×3 turn (and a translation, if given): their least and greatest. */
function turnedBox(box: Box3, m: readonly number[]): { lo: number[]; hi: number[] } {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const x of [box.min.x, box.max.x])
    for (const y of [box.min.y, box.max.y])
      for (const z of [box.min.z, box.max.z]) {
        const p = transformPoint(m.length >= 12 ? m : [...m, 0, 0, 0], [x, y, z]);
        for (let c = 0; c < 3; c++) {
          lo[c] = Math.min(lo[c], p[c]);
          hi[c] = Math.max(hi[c], p[c]);
        }
      }
  return { lo, hi };
}

/** Whether a part's bounds are `tall` LDU high: with its studs or without (a tile, or bounds left without them). */
const tallAs = (height: number, tall: number) => Math.abs(height - tall) < 1 || Math.abs(height - tall - 4) < 1;

/** Quarter turns about the vertical: none, one, two and three. */
const QUARTER_TURNS: readonly (readonly number[])[] = [
  [1, 0, 0, 0, 1, 0, 0, 0, 1],
  [0, 0, 1, 0, 1, 0, -1, 0, 0],
  [-1, 0, 0, 0, 1, 0, 0, 0, -1],
  [0, 0, -1, 0, 1, 0, 1, 0, 0],
];

/** The cell a point is in, of cells a stud across and `layer` high from `min`. */
const cellAt = (p: readonly number[], min: readonly number[], layer: number) => [
  Math.floor((p[0] - min[0]) / STUD),
  Math.floor((p[1] - min[1]) / layer),
  Math.floor((p[2] - min[2]) / STUD),
];

/**
 * A selected part as replaceParts reads it: its body, if it is the shape its
 * description says, upright and square. A baseplate's body is as thick as it
 * is (a layer of its own grid); a corner's cells are where `centres` (its
 * cells' centres in its own space, see Editor.partCells) are placed.
 */
function bodyOf(r: PartRef, shape: BasicShape, box: Box3, centres?: readonly number[][]): Body | null {
  if (box.isEmpty() || !uprightTurn(r.m)) return null;
  const { lo, hi } = turnedBox(box, r.m);
  const [w, d] = [hi[0] - lo[0], hi[2] - lo[2]];
  const near = (v: number, t: number) => Math.abs(v - t) < 1;
  const across = (near(w, shape.a * STUD) && near(d, shape.b * STUD)) || (near(w, shape.b * STUD) && near(d, shape.a * STUD));
  if (!across) return null;
  // A baseplate: its studs above a slab.
  const thick = shape.kind === "baseplate" ? hi[1] - lo[1] - 4 : shape.plates * PLATE;
  if (thick < 1 || (shape.kind !== "baseplate" && !tallAs(hi[1] - lo[1], thick))) return null;
  const min: [number, number, number] = [lo[0], hi[1] - thick, lo[2]];
  const cells = centres?.map((c) => cellAt(transformPoint(r.m, c), min, PLATE) as unknown as Cell);
  return { id: r.id, color: r.color, kind: shape.kind, min, max: [hi[0], hi[1], hi[2]], ...(cells && { cells }) };
}

/**
 * A placement filling `target` (a body's box, as pieceBounds gives it) with
 * a part whose bounds are `box`, turned by the first of `turns` it fits (and
 * `fits` takes), or null if it fits none.
 */
function placedIn(
  box: Box3,
  turns: readonly (readonly number[])[],
  target: { min: number[]; max: number[] },
  fits: (m: Mat) => boolean = () => true,
): Mat | null {
  if (box.isEmpty()) return null;
  const near = (v: number, t: number) => Math.abs(v - t) < 1;
  for (const t of turns) {
    const { lo, hi } = turnedBox(box, t);
    if (!near(hi[0] - lo[0], target.max[0] - target.min[0]) || !near(hi[2] - lo[2], target.max[2] - target.min[2])) continue;
    if (!tallAs(hi[1] - lo[1], target.max[1] - target.min[1])) continue;
    const x = (target.min[0] + target.max[0]) / 2 - (lo[0] + hi[0]) / 2;
    const z = (target.min[2] + target.max[2]) / 2 - (lo[2] + hi[2]) / 2;
    const m = [...t, x, target.max[1] - hi[1], z].map(clean);
    if (fits(m)) return m;
  }
  return null;
}

export interface SelectionProperties {
  count: number;
  /** One part's position, or the centre of several (LDU, in the context's space). */
  position: [number, number, number];
  /** One part's rotation as angles in degrees (about X, then Y, then Z); null for several. */
  angles: [number, number, number] | null;
  /** The colour or part they all have, or null if they differ. */
  color: number | null;
  file: string | null;
  /** The building step they are all in, or null if they differ. */
  step: number | null;
  /** One flexible part selected: how its path stands (length, too short); else null. */
  flex: FlexStatus | null;
  /** Its path point picked: which (from 0, of how many; an end?) and where (LDU, in the context's space); else null. */
  /**
   * (`radius`, `clockwise`: a circle point's, a belt's pulley's: LDU, and
   * which way the path goes round it; else null. `canCircle`: it may be made
   * a circle point or a plain one: not an end, nor a belt's.)
   */
  point: {
    index: number;
    count: number;
    end: "start" | "end" | null;
    position: [number, number, number];
    radius: number | null;
    clockwise: boolean | null;
    canCircle: boolean;
  } | null;
  /**
   * One movable part selected (its mechanism read): each joint's name, range
   * and value (LDU for a slide, degrees for a turn), and its library shapes'
   * values; else null.
   */
  movement: {
    joints: { name: string; unit: "LDU" | "deg"; min: number; max: number; value: number }[];
    shapes: { part: string; values: number[] }[];
  } | null;
  /**
   * One part selected, joined to others at joints that turn: each joint's
   * name, range and angle (degrees), and whether it can turn on its own
   * (not if what it would turn is joined back another way); else null.
   */
  joints: { name: string; min: number; max: number; value: number; turns: boolean }[] | null;
  /** One part of a minifig selected: the poses the whole figure can be put in (see core/connect/poses), else null. */
  poses: { name: string; title: string }[] | null;
  /** One motor selected: its name, and its speed (rpm; negative: the other way); else null. */
  motor: { name: string; rpm: number } | null;
  /**
   * One train motor selected: its name, its speed (rpm), and how far its
   * wheels have turned (degrees: how far along the track it is, from its end
   * behind it; null if it isn't on track); else null.
   */
  train: { name: string; rpm: number; wheels: number | null } | null;
}

/** A train motor riding the track: its id and spec, the track but what goes with it, where it was, and what goes with it (ids, where they were). */
interface Ride {
  id: number;
  spec: TrainSpec;
  net: TrackNet;
  m: Mat;
  /** What goes with the motor itself, as it was. */
  refs: { id: number; m: Mat }[];
  /** The wagons coupled behind it (or in front), in order out from it. */
  wagons: Wagon[];
}

/**
 * A wagon of a train: what goes where its bogies go on the track, coupled
 * to the motor's parts or another wagon by a coupling (see trainWagons).
 */
interface Wagon {
  refs: { id: number; m: Mat }[];
  /** Its frame as it stood on its bogies (see trainPose: a bogie's, or one along two), their wheels in it, and where on the track. */
  frame: Mat;
  wheels: { axles: [number, number]; contact: number };
  place: TrackPlace;
  /** What it is coupled to: the motor's parts (-1), or a wagon before it (its index). */
  front: number;
  /** The two ends of the coupling, as they were (the context's space): the front's pivot and its own (a coupler's pin, or the magnets). */
  pivots: [StackVec, StackVec];
  /** How far apart they are, across (the coupling's length). */
  length: number;
  /** The buffer beams whose couplings turn on their pins, at the front and at its own end (ids), if they do. */
  couplers: [number | null, number | null];
}

/** A train gone along the track: how its motor's parts and each wagon moved (changes of the context's space), and each coupler's turn (degrees). */
interface TrainState {
  ds: number;
  lead: Mat;
  wagons: Mat[];
  couplers: { id: number; by: number }[];
}

/** An upright turn (LDraw Y) from X towards −Z, of a vector across (degrees). */
const yawOf = (v: readonly number[]) => (Math.atan2(-v[2], v[0]) * 180) / Math.PI;
/** An angle (degrees) within ±180. */
const within180 = (a: number) => a - 360 * Math.round(a / 360);

/** An angle (degrees) within ±180 as a joint's is shown: as it is if it is (−180 and 180 both kept), else turned by whole turns into it. */
function shownAngle(a: number): number {
  return Math.abs(a) <= 180 ? a : a - 360 * Math.round(a / 360);
}

/** The most shapes (-f1, -f2, …) read for a movable part. */
const MAX_SHAPES = 9;
/** How many steps a movable part's handle's way is drawn (and dragged) in. */
const POSE_SAMPLES = 48;

/**
 * Where along a polyline (by index: 2.5 is half way from its third point to
 * its fourth) is nearest a ray: the place on it whose distance to the ray is least.
 */
function nearestAlong(points: readonly Vector3[], ray: LdrawRay): number {
  const d = ray.direction.clone().normalize();
  let best = 0;
  let bestDist = Infinity;
  for (let k = 0; k + 1 < points.length; k++) {
    const a = points[k];
    const u = points[k + 1].clone().sub(a);
    // The closest points of the segment's line and the ray's: s along the segment (0 to 1).
    const w = a.clone().sub(ray.origin);
    const [uu, ud, ww, uw, dw] = [u.dot(u), u.dot(d), 1, u.dot(w), d.dot(w)];
    const den = uu * ww - ud * ud;
    let s = den > 1e-9 ? (ud * dw - ww * uw) / den : 0;
    s = Math.max(0, Math.min(1, s));
    const p = a.clone().addScaledVector(u, s);
    const t = p.clone().sub(ray.origin).dot(d);
    const dist = p.distanceTo(ray.origin.clone().addScaledVector(d, Math.max(0, t)));
    if (dist < bestDist - 1e-9) {
      bestDist = dist;
      best = k + s;
    }
  }
  return best;
}

/** The part number a library shape goes by ("2793c01" for 2793c01-f2.dat), or null if the name isn't a shape's. */
function shapeStem(name: string): string | null {
  return /^(.*)-f\d+\.dat$/i.exec(normaliseName(name))?.[1] ?? null;
}

/** An LDraw matrix's rotation as angles in degrees: about X, then Y, then Z (three.js "XYZ" order). */
function anglesOf(m: Mat): [number, number, number] {
  const e = new Euler().setFromRotationMatrix(
    new Matrix4().set(m[0], m[1], m[2], 0, m[3], m[4], m[5], 0, m[6], m[7], m[8], 0, 0, 0, 0, 1),
    "XYZ",
  );
  const deg = (r: number) => Math.round(((r * 180) / Math.PI) * 1e6) / 1e6 || 0;
  return [deg(e.x), deg(e.y), deg(e.z)];
}

/** The LDraw rotation (nine numbers, row major) for angles in degrees, as anglesOf reads them. */
function rotationFromAngles([x, y, z]: [number, number, number]): number[] {
  const rad = Math.PI / 180;
  const e = new Matrix4().makeRotationFromEuler(new Euler(x * rad, y * rad, z * rad, "XYZ")).elements;
  return [e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]].map(clean);
}

/** An LDraw transform turning `degrees` about `axis` through `centre`. */
/** A transform with its axes made unit length and square (Gram-Schmidt, Y first), its position kept. */
function orthonormal(m: Mat): Mat {
  const y = new Vector3(m[1], m[4], m[7]).normalize();
  const x = new Vector3(m[0], m[3], m[6]);
  x.sub(y.clone().multiplyScalar(x.dot(y))).normalize();
  const z = new Vector3().crossVectors(x, y);
  return [x.x, y.x, z.x, x.y, y.y, z.y, x.z, y.z, z.z, m[9], m[10], m[11]];
}

/**
 * A path end on a stud (both the context's space): at the stud's base, the
 * path coming out along it (the stud's -Y, its up), as a tube pushed onto
 * it. A path travels along its points' -Y, so the start takes the stud's
 * frame and the end takes it turned half round (about X), to arrive.
 */
/**
 * A path file with its twist changed so that its last point (made again by
 * the twist: pathFile.ts twistedPoints) has the roll `want` has about the
 * way the path goes there, the end pieces turning with it.
 */
function rolledTo(file: ModelFile, want: Mat): ModelFile {
  const path = readPath(file);
  const last = path?.points.at(-1);
  if (!path || !last) return file;
  const r = last.m;
  const col = (m: Mat, i: number): V3 => [m[i], m[3 + i], m[6 + i]];
  const [rx, ry, wx] = [col(r, 0), col(r, 1), col(want, 0)];
  const c: V3 = [rx[1] * wx[2] - rx[2] * wx[1], rx[2] * wx[0] - rx[0] * wx[2], rx[0] * wx[1] - rx[1] * wx[0]];
  // The turn about the point's Y from its X to the wanted X; turning the end by a about Y takes a from the twist.
  const a = (Math.atan2(c[0] * ry[0] + c[1] * ry[1] + c[2] * ry[2], rx[0] * wx[0] + rx[1] * wx[1] + rx[2] * wx[2]) * 180) / Math.PI;
  if (Math.abs(a) < 1e-6) return file;
  const twist = Math.round((twistOf(path) - a) * 1e4) / 1e4;
  const twisted = withTwist(file, twist);
  return { ...twisted, lines: regenerate(twisted, twistedPoints(path.points, twist)) };
}

/**
 * A path's end on a stud (or port), `up` LDU out along it (its end piece's
 * face on the stud's base: see Editor.endFace), coming out of it at the
 * start, going into it at the end.
 */
function pathEndOnStud(stud: Mat, end: "start" | "end", up = 0): Mat {
  const at = stud.slice();
  for (let i = 0; i < 3; i++) at[9 + i] -= stud[1 + 3 * i] * up;
  return end === "start" ? at : compose(at, [1, 0, 0, 0, -1, 0, 0, 0, -1, 0, 0, 0]);
}

function rotationAbout(axis: Vector3, degrees: number, centre: Vector3): Mat {
  const e = new Matrix4().makeRotationAxis(axis, (degrees * Math.PI) / 180).elements;
  const rot = [e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]].map(clean);
  const rc = [
    rot[0] * centre.x + rot[1] * centre.y + rot[2] * centre.z,
    rot[3] * centre.x + rot[4] * centre.y + rot[5] * centre.z,
    rot[6] * centre.x + rot[7] * centre.y + rot[8] * centre.z,
  ];
  return [...rot, centre.x - rc[0], centre.y - rc[1], centre.z - rc[2]];
}

function isolateLargestComponent(v: Vector3): Vector3 {
  const ax = Math.abs(v.x),
    ay = Math.abs(v.y),
    az = Math.abs(v.z);
  if (ax >= ay && ax >= az) v.set(Math.sign(v.x), 0, 0);
  else if (ay >= az) v.set(0, Math.sign(v.y), 0);
  else v.set(0, 0, Math.sign(v.z));
  return v;
}

/** What a flexible part's end can go onto: a stud, or a port (core/ldraw/ports.ts). */
type Connector = "stud" | PortKind;

const ALL_CONNECTORS: ReadonlySet<Connector> = new Set(["stud", "pinHole", "axleHole", "nozzle", "axle", "barEnd"]);
/** A tube: onto a nozzle, or over a bar's tip (as wide: 3.2 mm). */
const TUBE_ENDS: ReadonlySet<Connector> = new Set(["stud", "nozzle", "barEnd"]);
const PLUG_ENDS: ReadonlySet<Connector> = new Set(["stud", "pinHole", "axleHole"]);
/** An end piece upright across the path that isn't a round 1 x 1 plate (Editor.endFace): onto nothing. */
const NO_CONNECTORS: ReadonlySet<Connector> = new Set();
/** An end that is a stud itself (Editor.endFace): not onto a stud. */
const HOLE_ENDS: ReadonlySet<Connector> = new Set(["pinHole", "axleHole"]);
/** An end that goes round a bar (a minifig chain's end ring: Editor.endFace's ring). */
const RING_ENDS: ReadonlySet<Connector> = new Set(["bar"]);
/** A minifig chain's end ring: round a bar, or over a stud (its underside as a round plate's: Editor.endFace's socket). */
const CHAIN_ENDS: ReadonlySet<Connector> = new Set(["bar", "stud"]);

/** What a point between the ends goes onto: holes (a cable through one; a pulley on an axle in one). */
const VIA_FITS: ReadonlySet<Connector> = new Set<Connector>(["pinHole", "axleHole"]);
/** A circle point's frame on a hole, from the hole's: its circle's normal along the hole (its Z, for xy; its X, for zy). */
const XY_ON_AXLE: Mat = [1, 0, 0, 0, 0, 1, 0, -1, 0, 0, 0, 0];
const ZY_ON_AXLE: Mat = [0, -1, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0];
/** Half a turn about X: Y and Z reversed. */
const HALF_TURN_X: Mat = [1, 0, 0, 0, -1, 0, 0, 0, -1, 0, 0, 0];
/** Half a turn about Y: X and Z reversed. */
const HALF_TURN_Y: Mat = [-1, 0, 0, 0, 1, 0, 0, 0, -1, 0, 0, 0];

/** Which end of its path point `index` (of `count`) is, or null: a point between, or any of a loop's (a belt has no ends). */
function endOf(file: ModelFile, index: number, count: number): "start" | "end" | null {
  if (isLooped(readPath(file)?.content)) return null;
  return index === 0 ? "start" : index === count - 1 ? "end" : null;
}

/**
 * What the ends of the cables (Stage 7 of the plan) fit, by family, where
 * it isn't what other link families' do:
 *   thick fibre optics  a light pipe (40002k01: a bar's width, 20 LDU past
 *                       the cable): into a pin hole, all the way;
 *   electric cables     plugs (4.5V/12V, NXT): their pins go into sockets on
 *                       motors and battery boxes, end on, which BrickEd
 *                       doesn't know: nothing;
 *   Circuit Cubes       clips that plug into the cubes: nothing;
 *   23221               plain rings: nothing;
 *   minifig chains      end rings that go round a bar (a minifig's hand,
 *                       which holds one, BrickEd has no connector for),
 *                       or over a stud (their underside a round plate's);
 *   ribbed hoses        as the other hoses, and over an axle's tip;
 *   the wavy cable      bars (6955k01) that go through a hole a bar fits
 *                       (a bar holder's, a round brick's): centred in it.
 */
const CABLE_ENDS: ReadonlyMap<string, ReadonlySet<Connector>> = new Map([
  ["links:40002k02.dat", new Set<Connector>(["pinHole"])],
  ["links:993.dat", NO_CONNECTORS],
  ["links:932.dat", NO_CONNECTORS],
  ["links:t1059k02.dat", NO_CONNECTORS],
  ["links:23221k01.dat", NO_CONNECTORS],
  ["links:30104k02.dat", CHAIN_ENDS],
  ["links:60169k02.dat", CHAIN_ENDS],
  ["links:71944k02.dat", new Set<Connector>([...PLUG_ENDS, "axle"])],
  ["links:6955k02.dat", new Set<Connector>(["barHole"])],
]);

/**
 * What the ends of a flexible part fit: a pneumatic tube a nozzle or a
 * bar's tip (or a stud, as before); a cable as CABLE_ENDS says; the others
 * (hoses, axles, cables with bars, string) a stud, pin hole or axle hole (an
 * end that is itself a stud, `studEnd`, a hole only); one BrickEd didn't
 * make, anything but round a bar. An end piece upright across the path that
 * isn't a plate (`plug`: Editor.endFace) fits nothing; but round a bar if
 * it is a ring and its family's ends go round one.
 */
function endFits(file: ModelFile, studEnd = false, plug = false, ring: Mat | null = null): ReadonlySet<Connector> {
  const family = flexStatus(file)?.kind.family;
  if (!family) return ALL_CONNECTORS;
  const fits = CABLE_ENDS.get(family.toLowerCase()) ?? (family === "pneumatic" ? TUBE_ENDS : studEnd ? HOLE_ENDS : PLUG_ENDS);
  if (fits.has("bar") && !ring) return NO_CONNECTORS;
  return plug ? (fits.has("bar") ? RING_ENDS : NO_CONNECTORS) : fits;
}
