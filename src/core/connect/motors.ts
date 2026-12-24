// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Motors (parts/motors.json): an axle in a motor's output turns in it, as in
 * a bearing (a joint named "Motor"), where in another part's axle hole it
 * would be held; running the motor turns that joint at the motor's speed.
 */

import { motorSpec, type MotorSpec } from "../parts/config";
import type { Connector } from "./connectors";
import { AXLE_FREE } from "./technic";

/** A motor output's joint's name: how the editor finds what to run. */
export const MOTOR_JOINT = "Motor";

/** How far an axle hole may be off its output's line, or past its ends (LDU). */
const NEAR = 0.5;

/** Whether `p` (a point of the part's own space) is on the output's line, between its ends. */
function onOutput(spec: MotorSpec, p: readonly number[]): boolean {
  const { from, to } = spec.output;
  const d = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  const l = Math.hypot(d[0], d[1], d[2]) || 1;
  const u = d.map((v) => v / l);
  const r = [p[0] - from[0], p[1] - from[1], p[2] - from[2]];
  const t = r[0] * u[0] + r[1] * u[1] + r[2] * u[2];
  const off = Math.hypot(r[0] - t * u[0], r[1] - t * u[1], r[2] - t * u[2]);
  return off <= NEAR && t >= -NEAR && t <= l + NEAR;
}

/**
 * A part's connectors (in its own space) with its motor's output, if it is
 * a motor: its axle holes there turning what is in them, not holding it.
 */
export function motorConnectors(part: string, connectors: readonly Connector[]): Connector[] {
  const spec = motorSpec(part);
  if (!spec) return [...connectors];
  return connectors.map((c) =>
    c.kind === "axle" && c.role === "socket" && c.motion.kind === "slide" && onOutput(spec, c.m.slice(9))
      ? { kind: "axle", role: "socket", m: c.m, motion: AXLE_FREE, name: MOTOR_JOINT }
      : c,
  );
}
