<!-- Copyright (c) 2021-2026 Ben Voß -->
<!-- Licensed under the MIT License. See LICENCE in the project root. -->
<!-- SPDX-License-Identifier: MIT -->

# Part knowledge

BrickEd works out most of what a part can do from its geometry: pin holes,
axle holes, axles, pins, bars, bar holes and click hinges' fingers come from
the primitives it's drawn with (see `core/ldraw/ports.ts`), and parts with moving pieces drawn in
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
  Where a part is a piece of a shortcut, its ports are the shortcut's too:
  the pin hole of the buffer beam `4022.dat`, that its coupling's pin
  (`4022c01.dat`) turns in.
  An axle hole drawn without an axle-hole primitive is an `axleHole` at
  each opening: the BuWizz micro motor's axle bush (`t1197.dat`), its output.

A port's kinds are those of `ports.ts`: `clip`, `bar`, and `pinHole`,
`axleHole` and `barHole` (`at` a point, `along` into the hole). A pivot drawn
by hand is a `swivelPin` on one part and a `swivelHole` on the other (`at` a
point on its axis, `along` it, and `x`, the way that is the same for the two
when the joint is at 0; on the hole, `rest`, the angle a part put on it goes
in at, if not 0, and `range`, how far it goes, if not a quarter turn either
way): an articulated hinge plate's knuckles (3639 in 3640), a digger
bucket holder's knuckles (3315, and the excavator arm 3314's tip) on the
female ones of a hinge plate (3597: in line at 0, folding up only, to 150°
where their studs meet) and of the excavator buckets with them (784, 2347,
3433), a swivel plate's top on its base (2430 on 2429: in line
at its rest, -90, as its shortcut has them, 0 at right angles). A part goes on either way up (a
hole has a second socket, turned over, its range turned round with it). A
shortcut made of both pieces has them as its own joint, not to join others.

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
the axis) from its 0: as the library draws it, or `zero` degrees round from
that (the swivel plate 73983's 0 is at right angles, its shortcut at -90, so
that its range is the half where its plates don't meet). A list is several
joints, each with its `name` in Properties.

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

## tracks.json

Train track and train motors (see `core/connect/tracks.ts`). Track pieces
snap end to end; a train motor on track rides along it when its wheels turn
(Wheels in Properties, or Run), taking all that holds to it by studs (either
way: what is on it, and what that stands on, down to a wagon's bogies) or by
joints (a coupling's magnets: the wagons behind), but not the track.

- `systems`: each kind of track: `top` (its rails' tops' height), `gauge`
  (how far apart its rails are, centre to centre) and `joins` (tracks whose
  systems join the same name meet end to end: 9V and RC track do; 4.5V and
  12V track do; the two kinds don't).
- `shapes`: the lines a train's wheels follow along a piece, in its own
  space: `straight` (its length, along X, centred), `curve` (its radius and
  angle, centred on the origin, heading along X, turning towards −Z),
  `crossing` (two straights, along X and along Z), `switch` (a straight of
  `length` and, from its start, a branch: a cubic Bézier's four X, Z points,
  turning towards −Z) and `flexible` (two halves of `half`, the second turned
  by up to `bend`).
- `parts`: each track piece by part: its `shape`, and for a switch its
  `side` (`right`, towards −Z, or `left`) and `set` (`branch` where it sends
  a train onto its branch; else straight on), for a flexible piece its
  `bend` (`left`, `right`, or straight). A part made of these (four curves
  in one, a switch with its lever) has its pieces' lines and ends, so it
  needn't be listed.
- `trains`: each train motor by part: `name`, `rpm` (its wheels' speed,
  roughly) and `wheels`: where its `axles` are along its Z (its front +Z),
  how far below its origin their `contact` with the rails is, and their
  `radius` there (how far a turn moves it).
- `bogies`: what else has wheels for the track, by part: bogies, train
  bases and battery cars with their wheels, bricks with wheels, sliding wheel
  blocks and wheels on a steel axle. Each has `name` and `wheels`, as a train
  motor's (one axle given twice). Dragged or dropped by a track, it goes onto
  it, as a train motor does; a wagon dragged by itself goes on by its first
  two. A wagon, coupled behind the motor (see couplings.json's `couplers`),
  goes where its bogies are on the track, its couplings' ends as far apart as
  they are, so it follows round a curve.

The switches' branches were traced from their rails in the library. Ramps,
4.5V motors without their wheels (separate parts) and bogies that turn under
their wagons (a wagon's are held as it is) aren't handled yet.

## couplings.json

Train couplings (see `core/connect/couplings.ts`).

- `undersides`: parts that go onto studs by something other than their
  bottom, or their tubes' open ends (see socketsOf in
  core/ldraw/studSnap.ts): a buffer beam by its tongue, its sockets' `xs`
  and `zs` and their height `y` (the tongue's underside, below its top at 0).
- `magnets`: each coupling magnet's faces by part, `at` its middle and
  `out` the way it faces: any face meets any other face to face, so two
  wagons' couplings snap together. A part made of these (a buffer beam with
  its coupling) has its pieces' faces, so it needn't be listed.

- `couplers`: buffer beams whose coupling turns on a pin, by part: `pin`,
  a point on the pin's (upright) line. A train splits into its wagons at
  these, and as it goes round a curve each coupling turns on its pins.

A shortcut's first piece (the buffer beam, not the coupling) stays where the
library has it as the others turn on their joints.

## Checking a change

`npx vitest run tests/core/partConfig.test.ts` checks these files against
the library: that each part and piece they name is there, and that each
primitive or part they give ports to has them.
`npx vitest run tests/core/motors.test.ts` checks that each motor has axle
holes on its output's line.
`npx vitest run tests/core/tracks.test.ts` checks that each track piece has
rails at each of its ends, as far apart as its system's, and that each
train motor's (those the library draws with wheels) and each bogie's
wheels touch the rails where it says: the lowest point of their faces over
a rail's head, under each axle.
`npx vitest run tests/core/couplings.test.ts` checks that each magnet's face
and each buffer beam's tongue are where the library draws them.
