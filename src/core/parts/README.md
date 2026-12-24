<!-- Copyright (c) 2021-2026 Ben Voß -->
<!-- Licensed under the MIT License. See LICENCE in the project root. -->
<!-- SPDX-License-Identifier: MIT -->

# Part knowledge

BrickEd works out most of what a part can do from its geometry: pin holes,
axle holes, axles, pins, bars and bar holes come from the primitives it's
drawn with (see `core/ldraw/ports.ts`), and parts with moving pieces drawn in
several shapes (`-f1`, `-f2`, …) from those shapes (`core/move/joints.ts`).
What the geometry can't tell is kept here, as data, so that it can grow as the
library does without changes to the code. `config.ts` reads these files.

Names of library files are given as the library has them, lower case
(`3938.dat`, `clip5.dat`). Distances are in LDU, in the part's own space (or
the primitive's); angles in degrees. Keys starting with `$` are notes, and
each file starts with a `$comment` saying what it holds.

## ports.json

Ports the geometry doesn't show.

- `primitives`: the ports every use of a library primitive gives, in the
  primitive's space (scaled and placed with it). The clip primitives
  (`clip1.dat` to `clip16.dat`) are here: each is a `clip` at the middle of
  the bar it holds, `along` the bar, its `opening` the way out of it. A new
  clip primitive in the library needs a line here.
- `parts`: ports particular parts have. A handle drawn so that the geometry
  doesn't see it as a bar (half a cylinder, or not quite a bar's radius) is
  a `bar` from `from` to `to`: a shield's handle, a sword's grip.

A port's kinds are those of `ports.ts`: `clip`, `bar`, and `pinHole`,
`axleHole` and `barHole` (`at` a point, `along` into the hole).

## minifig.json

Minifig joints, by family (see `core/connect/minifig.ts`).

- `families`: which family a part is in, tried in order: the first whose
  `match` (regular expressions, on its description) one fits and whose
  `except` none does. `parts` and `notParts` put named parts in or out
  whatever their descriptions say. A new kind of hat or arm usually needs
  only a word added to a `match`.
- `never`: descriptions in no family (a giant figure's parts are another size).
- `joints`: for each joint, the family it's on (`parent`), the families that
  fit it (`child`), where the parent places the child at angle 0 (`place`:
  `at` a point, turned `deg` about `turn`), the child's pivot in its own
  space (`pivot`, likewise, its `along` axis the one it turns about), and its
  `motion` (one of `motions`). The library's own assemblies (76382 Minifig
  Torso with Arms and Hands, 3815c01 Minifig Hips and Legs) give the numbers.

## hinges.json

Shortcuts whose pieces turn, which the library draws in one shape only (see
`core/move/hinges.ts`): by shortcut, the `piece` that turns (`copy`: which of
its copies, from 0, if there are several), its `axis` (a unit vector) through
its `pivot`, and how far it goes either way (`min`, `max`, right-handed about
the axis). A list is several joints, each with its `name` in Properties.

## gears.json

Gears (see `core/connect/gears.ts`).

- `families`: gears by description: `match` (its first group the number of
  teeth), `pitch` (LDU of pitch radius a tooth: 1.25 for Technic, 2.5 for
  Duplo; gears mesh only with gears of their own pitch) and kind (`kind`, or
  the first of `kinds` the description fits).
- `parts`: what a part's description doesn't say: `teeth`, `pitch`, `kind`,
  and a worm's pitch `radius`.
- `notParts`: parts a description takes for gears that aren't.

Kinds: `spur` (meshes side by side), `bevel` (at right angles only),
`doubleBevel` (either), `crown` (side by side, or across a spur gear), `worm`
(turns a spur gear across it a tooth a turn, and can't be turned by it).

## motors.json

Motors (see `core/connect/motors.ts`). An axle in a motor's output turns in it
(a joint named Motor, as in a bearing), and Run in Properties turns it, with
what it holds and the gears they drive.

- `parts`: each motor by part: `name` (as Properties shows it), `rpm` (its
  speed with nothing to turn, at 9V, roughly: where each motor's own speed
  starts) and `output`: the line its output's axle holes lie on, `from` one
  point `to` another. Holes elsewhere (in its body, for fixing it) hold an
  axle still, as any part's do.

Only outputs with axle holes are driven: motors with an axle sticking out
(the 9V mini-motor, the old 4.5V and 12V ones) aren't listed yet.

## Checking a change

`npx vitest run tests/core/partConfig.test.ts` checks these files against
the library: that each part and piece they name is there, and that each
primitive or part they give ports to has them.
`npx vitest run tests/core/motors.test.ts` checks that each motor has axle
holes on its output's line.
