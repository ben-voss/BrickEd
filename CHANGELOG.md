<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

# Release notes

The Start page shows the section for the running version (the version in package.json). Before a release, rename
Unreleased to the new version. Each section takes paragraphs, `###` headings and `-` lists, with **bold**, `code`
and [links](https://example.com) in them.

## Unreleased

### Setting up the library and Rebrickable's data

- The first time BrickEd is used, it offers to download the LDraw library from library.ldraw.org (official and
  unofficial parts), to use a folder you have, or to link to LDraw's pages to download it yourself.
- **Settings › Library**, now the first tab, shows each as the setup does: the folder in use (the folder button shows it in Finder), how
  many parts it has, and **Change…** to choose again. **Download the Latest** updates the files there; one that has
  changed replaces the old one, which is kept in `backups/`.
- Once a day as BrickEd starts, it asks LDraw's and Rebrickable's servers whether they have newer files, without
  downloading them. Settings shows **Update available**, and the Start page says so, until put off. **Check Now** asks
  straight away, and a checkbox turns the check off.
- Rebrickable's data no longer comes with BrickEd: the setup downloads it too (`all_downloads.zip`, about 21 MB),
  takes a zip or folder you have, or links to Rebrickable's page to download it yourself. Settings downloads the latest, at most once a
  day, as Rebrickable asks.
- `--first-run` (`npm run dev:first-run`) starts BrickEd as if it had never been used, in a folder of its own, to try
  the setup.

### Building instructions

- **File › Export Instructions…** makes building instructions from the model's steps, as a PDF or a single HTML
  page: a picture of each step with the parts it adds, framed from the view's direction.
- Earlier steps can be faded, and submodels are built where they are first used, with the number to build.
- Each picture is as large as its page has room for: a big model gets a page a step, a small one shares, and each page
  is framed on the model as built so far.
- A4 or Letter, landscape or portrait, with a cover and the parts list at the end.
- The dialog previews the pages as the choices change, and exports what it shows.
- Small submodels can be built in callouts, boxes beside the step that places them; LPub's `!LPUB CALLOUT` markers are
  followed.
- `ROTSTEP` turns the pictures of its step and the ones after it (REL, ABS, ADD and END), marked with ↻.
- The Properties panel sets the view of the step shown (its ROTSTEP): **Use This View** takes the active view's, the view
  can then move freely, and **Look From It** turns the view back to the step's.

### Manual

- **The BrickEd Manual** (MANUAL.md) shows how to build a model in simple steps, with pictures of the example model,

### Printed parts

- Parts printed with LDraw texmaps show their prints: minifig faces and torsos, printed tiles, stickers and the rest,
  in the 3D view and the part preview.
- Images embedded in a model (`0 !DATA`, or the older `0 FILE` then `0 !DATA START`) are drawn on the model's own
  printed parts, and saved with it as they were.
- Texmaps written in a model or submodel are drawn on the parts placed under them.
- Studio files' custom parts show their textures, each on the lines its `PE_TEX_PATH` picks.
- A printed part whose image is missing shows the plain version its file gives for that (`FALLBACK`).
- Prints on transparent parts are opaque ink, not tinted glass.
- glTF and OBJ export carry the prints (OBJ's as PNG images beside it).
- Copying printed parts copies the images the model carries for them.
- Prints' images are freed once nothing shows them, and small images take a quarter of the memory.
- Moving parts under a model's texmap is several times faster: 64 at once take 10 to 25 ms.

### Parts panel

- Parts can be filtered by a colour they were made in, from Rebrickable's data: the palette button beside the search
  lists the colours by finish, with how many parts each has. The parts are drawn in that colour. **Any colour** clears the filter.
- Grid, list and text views are chosen from one button beside the search.

### Document tabs

- Tabs drag along their row to reorder them.
- Dragged onto the left or right of the views, a tab opens in a pane of its own, showing two documents (or more)
  side by side. Each pane has its own tabs; the menus and panels follow the one last clicked. The edge between two
  panes drags to share out the width, and dragging a pane's last tab away closes it.
- A tab's menu has **Split Right**, and **Move to Left Pane** and **Move to Right Pane**.

### Text fields

- Cut, Copy, Paste, Undo and Select All work in every text field, from their keys and the Edit menu, on the Start
  page too.
- Right-clicking a text field, or selected text, in the app opens the usual Cut, Copy and Paste menu.

### Replacing parts

- **Replace with Fewer Parts…** (Model menu, and the right-click menu with two or more parts selected) finds fewer
  bricks, plates and tiles that fill the space the selected ones do: three plates become a brick, six 1 × 2 plates side
  by side a 2 × 6 plate. The best way shows in the model at once, in their place. The others are listed beside it, to
  pick with ↑ and ↓, each with pictures of all its parts (a part used more than once shown once, with how many). Return
  keeps it as one undo step, and Esc puts the parts back.
- Each way says what it changes: studs where the top was smooth (or a smooth top where it had studs), one colour where
  there were several, or a part not made in that colour. Smooth tops stay smooth where a tile fits.
- New parts keep the selected parts' turn, and go in their step. BrickEd says why when the parts can't be fewer.
- Slopes side by side become wider slopes of the same kind: two 45° 2 × 1 slopes a 2 × 2, three 1 × 1 cheese slopes a
  1 × 3, a 2 × 1 and a 2 × 2 a 2 × 3. Curved, double and inverted slopes merge the same way. Bricks, plates and slopes
  selected together are replaced together, and a way that leaves some parts as they are says how many it keeps.
- Corner bricks, plates and tiles count too: three 1 × 1 plates in an L become a 2 × 2 corner plate, turned to fit, and a
  corner plate with a plate in its gap becomes a 2 × 2 plate. Which cells a corner fills is read from its shape.
- Baseplates side by side become bigger baseplates: four 16 × 16s a 32 × 32.
- Technic bricks and plates with holes count too: two Technic bricks 1 × 2 end to end become a 1 × 4, which says it has
  holes where the parts met. A Technic part covering plain ones as well says where it adds holes.

### Submodels

- Editing in a submodel placed mirrored, as a left wing made from a right one is, moves and turns things the way the
  keys and the gizmo say, as it does in the main model. It used to turn them the other way round.
- In a submodel placed scaled or skewed, arrow keys, dragging, dropping and pasting go where the view shows. Moves are
  in the submodel's own units: at twice the size, a stud's step looks two studs long.
- A submodel placed flattened (squashed to no depth) can't be entered: BrickEd says so.

### Export

- glTF and OBJ export keep the faces of older parts, whose sides aren't known, visible from both sides, as the app draws them.
- **Export Image** with a transparent background: a part's outline against the background is its edge colour, as in a picture with
  the background, not a shade lighter or darker.
- **Export Image** with a transparent background: a glossy part reflecting the outline of another (or its own studs') is the same
  colour as in a picture with the background; the background no longer tinted the reflection.

### File icons

- `.ldr` and `.mpd` files show BrickEd's icon on a page, with their type beneath it, once the app is installed.
- BrickEd is in Open With for Studio's `.io` files, but never takes them over: they keep Studio's icon, and Studio stays their app.
- On a Mac the app declares `.ldr` and `.mpd` as LDraw model types (plain text, and 3D content), so macOS knows them by type and not only by extension. Studio's `.io` is left for Studio to declare.
- The toolbar shows the app icon's brick, in its selection corners, beside BrickEd's name.
- On a Mac the app draws its own title bar: BrickEd's mark and name beside the traffic lights, a dash and the document in front's name (with Edited when it has unsaved changes), and Settings at the right. The toolbar no longer repeats the name or Settings there. The window's own title, which shows in full screen and in the Window menu, reads the same: BrickEd — and the document's name.
- The Settings dialog and the library setup use the same mark beside the headings for the LDraw parts library and Rebrickable's part data.

### Views

- Scrolling or pinching zooms toward the pointer, not the middle of the view: what is under the pointer stays there.

### Building

- A part goes under another as well as on top: pointed at a part's underside from below, a new, pasted or dragged
  part goes under it, its studs up in the underside.
- A 1 x N plate or brick's peg (the pin under it, between its studs) goes down into an open stud: a 1 x 2 plate pointed at
  the middle of a round 1 x 1 plate or brick with an open stud goes centred on it, half a stud off the grid, and a part
  with an open stud goes up onto the peg under one. **Select Connected** counts a part held by its peg as joined.
- Offset plates and jumpers (a 1 x 3 plate with two studs, a 1 x 2 or 2 x 2 jumper) go on the studs their footprint
  covers, in line with the plate below, not half a stud along in line with their own studs.
- A hose or tube dragged too long for itself offers the longer one that reaches where the drag ended, not one that
  reached only partway along it (as a busy computer could offer).
- A part dragged straight after it is pasted or opened, before BrickEd has read what it is made of, snaps to track ends
  and joints once that is read, during the same drag. It used to move only by the grid until dragged again.

### Faster drawing

- The library files kept for building parts are let go, least used first, past about 80 MB: browsing many parts no longer
  grows memory without end.
- A view being turned, or with parts being dragged in it, is drawn with fewer pixels, and sharp again as soon as it
  stops. This makes each frame about four times quicker while it moves.
- With one view in the window, it is drawn without copying its picture.
- Reflections and depth of field are worked out at half resolution.
- Each can be turned off under **Speed** in the Render panel.
- The realistic style (and reflections) store less for each pixel: no multisampling, with edges smoothed after
  drawing (FXAA), and 8-bit precision. This takes about a quarter off each frame. **Speed** in the Render panel has
  settings to change these, and to store the same in three targets in place of four.
- **Choose Settings for This Computer**, at the foot of the Render panel, draws a test scene for a few seconds.
  It then sets the Speed settings to those that look best while turning the view stays smooth. It keeps your
  renderer and effects, says what it changed, and can undo it. It is offered once, the first time BrickEd is used.
- A new **Resolution** setting draws fewer pixels on a high-resolution display (1.5× or 1×), for slower computers.

## 0.4.0-beta

A fourth beta: trains that run on their track, hinges and swivels that join and turn, more parts that snap, and
quicker edits.

### Trains

- Train track snaps together end to end: 9V and RC, 4.5V and 12V, and the 4-wide curve, with their straights,
  curves, crossings, switches and flexible pieces.
- A train motor dragged or dropped by a track goes onto it. Its **Wheels**, in Properties, move it along the track,
  from piece to piece the way a switch is set, and **Run** drives it.
- A train takes all of itself: the wagons coupled behind it, what they stand on and their bogies. Wagons follow the
  track round curves on their bogies, and their couplings turn on their pins.
- Buffer beams go onto studs, coupling magnets snap two wagons together, and a brick pointed into a bogie's well
  goes down onto the well's studs.

### Joints

- Click hinges join and turn in their clicks, with each fork's own clicks, and go on either way up.
- The articulated hinge plates and the swivel plate join and turn a quarter turn either way.
- The digger bucket holder and the excavator arm's tip turn on the female hinge plate and on the excavator buckets,
  either way up.
- Selecting a posed part picks its library part in the Parts panel and the preview.

### Snapping

- Parts sit on the studs by the open ends of their underside tubes, so a part with a towball, a bar or a ladder
  below no longer stands up off them.
- Duplo parts snap onto Duplo studs, and bricks onto the studs at the ends of window and door frames.
- Pins go into the pin holes of wheel rims, round bricks, propellers and some gears, and axles into more axle holes,
  such as the touch sensor's button.

### Also

- Edits are much quicker on big models: a nudge on a large model that took up to half a second now takes
  about a twentieth. Running motors have a better frame rate.
- A new model is lit and focused properly from its first part, rather than looking dark and soft until it is saved
  and opened again.
- The rounded ends and holes of beams are drawn smoothly, not in segments.
- The Parts panel leaves out empty categories, choosing a category clears the search, and the search finds parts
  with any of the words typed, those with the most first.
- [Using BrickEd](https://github.com/ben-voss/BrickEd/blob/master/USER-GUIDE.md), a guide to building and editing
  models, and an example model, Lighthouse Point, in `examples/`.

## 0.3.0-beta

A third beta: the view turns freely, substitute parts can be reviewed and replaced, and parts that share a face no
longer flicker.

- The 3D view turns over the top and upside down, with no stop, and never leans sideways. Front, Side and Top turn
  it back the right way up.
- Clone, in the Model Tree's menu for a submodel: that copy becomes a submodel of its own, to change apart from the
  others.
- Model Tree rows show a submodel by its own name, as it is written, not changed to title case.
- Typing in the Parts panel's category list puts the first match at the top, with its groups below it.
- Substitute parts (moved and alias parts, which stand for another part) are hidden in the Parts panel until its
  Substitutes toggle shows them.
- **Model › Replace Substitute Parts…** lists the substitutes a model uses, what each becomes and how often it is
  used, and puts the parts they stand for in place of the ones you choose. Opening a model that uses any offers to.
- **Model › Straighten Rotations**: a submodel placed at an angle with its parts turned back inside it (as Studio writes
  them) has the turn moved into its parts, so both read square and parts added to it sit square; the model looks the
  same. Studio files are straightened as they open, and opening an LDraw file that has such submodels offers to.
- In the Model Tree, a row's show and hide button is the right-most, and a narrow panel cuts long names short rather
  than pushing the buttons out of sight. Steps and submodels are marked with icons, to leave more room for names.
- No more flicker where two parts share a face: a transparent part shows cleanly over the brick it stands on, and
  the selected part shows over any part it overlaps, so a part being placed never flickers. Where two unselected
  parts overlap, one of them always shows, the same one every frame.
- The realistic renderer's colour variation starts at half what it was, for less mottled models. Settings you have
  saved keep yours: **Reset to defaults**, in the Render panel, takes the new one.

## 0.2.0-beta

A second beta, with a Start page and documents that reopen as they were left.

- A Start page, with the files opened lately (each with a picture of the model), and these notes.
- Documents open again as they were left: the Model Tree, hidden parts, the selection and the camera. A file changed
  since opens fresh.
- The realistic style's light can follow the view, so the parts you're looking at don't sit in shadow as the model
  turns.
- Sky shading can be switched off in the Render panel, and keeps up as the view turns.
- Moving parts to the top or bottom of a step scrolls the Model Tree to them.
- Selected text is readable when renaming a step.

## 0.1.0-beta

The first beta of BrickEd. Expect rough edges, and please report problems in
[Issues](https://github.com/ben-voss/BrickEd/issues).

### Highlights

- More than 20,000 parts from the LDraw library: studs snap onto studs, and parts that would collide are flagged.
- Smooth with models of tens of thousands of bricks.
- One switch from a clean editing style to a realistic one, with soft shadows and reflections.
- Steps and submodels, arranged in the Model Tree.
- Parts lists and BrickLink Wanted Lists. Opens and saves BrickLink Studio files, and exports to Blender and other 3D
  programs.

### Getting started

- BrickEd doesn't include a parts library. Download `complete.zip` from the
  [LDraw parts library](https://library.ldraw.org/), and choose the folder it's in in **Settings › Library**.
- **Help › BrickEd Help** shows how to find your way around.
