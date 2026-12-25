// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Train couplings (parts/couplings.json): magnets meet face to face, so two
 * wagons' couplings snap together. (A buffer beam's underside, its tongue,
 * is in the same file: see ldraw/studSnap.ts. Its coupling turns on a pin
 * in it: a pin hole of ports.json.)
 */

import { magnetSpecs } from "../parts/config";
import { facing, type Connector } from "./connectors";

/** A magnet's face's connectors' kind. */
export const MAGNET = "magnet";

/** A part's own magnets' faces, as connectors (its own space): any meets any other face to face, upright. */
export const magnetConnectors = (part: string): Connector[] => magnetSpecs(part).flatMap((f) => facing(MAGNET, f.at, f.out));
