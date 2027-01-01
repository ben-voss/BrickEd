// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Small models the tests open (see openText in helpers.ts), each only what its tests need, made here so
 * the tests need no model files.
 */

const IDENTITY = "1 0 0 0 1 0 0 0 1";
/** Upside down: half a turn about Z. */
const UPSIDE_DOWN = "-1 0 0 0 -1 0 0 0 1";

const ref = (colour: number, x: number, y: number, z: number, file: string, m = IDENTITY) => `1 ${colour} ${x} ${y} ${z} ${m} ${file}`;

/** An MPD file: its steps, each ended by a STEP line. */
const file = (name: string, steps: string[][]) => [
  `0 FILE ${name}`,
  `0 Name: ${name}`,
  ...steps.flatMap((s) => [...s, "0 STEP"]),
  "0 NOFILE",
];

/**
 * Steps in submodels. The main model has 9 steps: 5 bricks in the first, 6 in the second (so that, it
 * unfolded, the Model Tree has rows to scroll), one in each of the next six, and Mechanism.ldr in the
 * last. Mechanism has 7: Leg.ldr in its first, a brick in its second, another Leg and a brick in its
 * third, a brick in each of the rest. Leg (first in the file, as submodels are listed) has 5, a plate
 * in each. In
 * build order: the main model's steps 1-8, Leg's (9-13), Mechanism's (14-20), and the main model's
 * step 9, which places the Mechanism (21).
 */
export const STEPPED = {
  name: "stepped.ldr",
  text:
    [
      ...file("Stepped.ldr", [
        [-80, -40, 0, 40, 80].map((x) => ref(4, x, 0, 0, "3004.dat")),
        [-100, -60, -20, 20, 60, 100].map((x) => ref(1, x, 0, -40, "3005.dat")),
        ...[-120, -80, -40, 0, 40, 80].map((x, i) => [ref([2, 14, 15, 25, 0, 71][i], x, -24, 0, "3004.dat")]),
        [ref(7, 0, 0, 60, "Mechanism.ldr")],
      ]),
      ...file(
        "Leg.ldr",
        [0, -8, -16, -24, -32].map((y) => [ref(16, 0, y, 0, "3024.dat")]),
      ),
      ...file("Mechanism.ldr", [
        [ref(16, -80, 0, 0, "Leg.ldr")],
        [ref(14, -40, 0, 0, "3004.dat")],
        [ref(16, 80, 0, 0, "Leg.ldr"), ref(14, 0, 0, 0, "3004.dat")],
        ...[40, 120, 160, 200].map((x) => [ref(14, x, 0, 0, "3004.dat")]),
      ]),
    ].join("\n") + "\n",
};

/**
 * An orange 2 x 4 plate upside down on the ground (its tubes up), and a 6 x 6 plate over it, 12 LDU
 * above its top, whose edge is over the plate's end wall (x 40): a hollow under something, beside an
 * open face; and a shadow cast from a distance.
 */
export const OVERHANG = {
  name: "overhang.ldr",
  text: [ref(25, 0, 0, 0, "3020.dat", UPSIDE_DOWN), ref(14, -20, -28, 0, "3958.dat")].join("\n") + "\n",
};
