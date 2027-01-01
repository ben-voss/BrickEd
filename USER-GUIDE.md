<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

# Using BrickEd

How to build and edit models with BrickEd. To install it and set up the parts library, see the [README](README.md). Inside the app, **Help › BrickEd Help** (F1) has the basics, and **Help › Keyboard and Mouse** lists every key for your platform.

Keys are written as on a Mac. On Windows and Linux, ⌘ and ⌃ are Ctrl, ⌥ is Alt and ⇧ is Shift.

- [Getting started](#getting-started)
- [The window](#the-window)
- [Keys and mouse](#keys-and-mouse)
- [Selecting](#selecting)
- [Moving and turning](#moving-and-turning)
- [Adding parts](#adding-parts)
- [Joints and moving parts](#joints-and-moving-parts)
- [Flexible parts](#flexible-parts)
- [Submodels](#submodels)
- [Steps](#steps)
- [Parts lists and exports](#parts-lists-and-exports)
- [Settings and rendering](#settings-and-rendering)

## Getting started

BrickEd opens on the **Start page**. It has the files you opened lately, each with a picture of the model, a button for a new model, and the release notes for this version. Remove a file from the list with its ×, or **Clear** them all. **Help › Start Page** brings the page back.

**File › Open** (⌘O) reads LDraw `.ldr`, `.mpd` and `.dat` files, and BrickLink Studio `.io` files, or you can drop a file on the window. **File › Open Example** has the library's example models, grouped by folder. They open untitled, so Save asks where to save.

A document opens again as you left it: the Model Tree, hidden parts, the selection, the step shown and the camera. A file that has changed since you left it opens fresh.

BrickEd looks for a new version as it starts and each day it stays open, and offers it in a dialog. **Download and Install** downloads it in the background, then it installs when you restart BrickEd, or the next time you quit. **Check for Updates…** (in the BrickEd menu on a Mac, in Help elsewhere) looks straight away. On a Mac, move BrickEd into Applications first: an app run from its disk image, or from Downloads without being moved, can't replace itself, so it opens the new version's release page instead.

Some models use **substitute parts**: moved and alias parts, which stand for another part. When a model has them, BrickEd offers to review them. **Model › Replace Substitute Parts…** lists each one, what it becomes and how often it is used, and puts the parts they stand for in place of the ones you choose, as one undo step.

Some models place a submodel at an angle and turn every part in it back the other way, so the parts sit square in the model. BrickLink Studio writes models like that. Nothing looks wrong, but the parts' rotations in **Properties** read as odd angles, and a part you add in that submodel has to be turned the same way to sit square. When a model has such submodels, BrickEd offers to **straighten** them: the turn moves out of the submodel's placement and into its parts, so both read square, and the model looks exactly the same. **Model › Straighten Rotations** does it at any time, as one undo step. A submodel meant to be at an angle, like a flap on a hinge, is left as it is, and a part that really is tilted keeps its tilt.

## The window

### Documents

Each open document has a tab at the top of the middle of the window, with ● when it has unsaved changes. **New** (and the **+** after the tabs) opens a new tab. **Open** and **Open Example** use the tab in front if it is an untouched new document, and otherwise open a new tab.

**File › Close** (⌘W in the app; ⇧⌘W closes the window) or a tab's **×** closes it. If it has unsaved changes, it asks first: Save, Don't Save or Cancel (in the browser, OK discards them). Closing the last tab leaves a new, empty document. Closing the window asks once about every document with unsaved changes, and **Save All** saves each in turn.

The toolbar, menus and panels follow the document in front. Each document has its own undo history, selection, submodel being edited and views. Copy and paste work between documents, submodel files included.

### Toolbar and menus

The toolbar, left to right (each button's tooltip names its key):

- **File:** New, Open, Save.
- **History:** Undo, Redo.
- **Clipboard:** Cut, Copy, Paste.
- **Selection:** Turn (R), Turn the other way (E), Tilt (T), Tilt the other way (Y), Raise (PgUp), Lower (PgDn), Snap to grid (G), Delete. ⇧-click a move or turn to bring everything connected along; ⌥-click to go by an LDU or a degree. These are disabled when nothing is selected.
- **Pivot:** what the selection turns about (see [The pivot](#the-pivot)).
- **Grid:** Stud, Plate or LDU (keys 1, 2, 3), snapping on or off (the magnet), and the grid settings (the arrow beside it).
- **View:** Frame Model (⇧F), the layout presets, and Add 3D view.
- **Renderer:** Editor or Realistic.
- Settings (⚙).

In the app on a Mac, BrickEd draws the window's title bar itself. Beside the traffic lights it shows BrickEd's mark and name, then a dash and the name of the document in front, with **Edited** when it has unsaved changes. ⚙ Settings is at the bar's right, not the toolbar's. Drag the bar to move the window, or double-click it to zoom.

In the app the menus are the native ones. In the browser, the same menus sit at the left of the toolbar: File, Edit, Model, View, Steps and Help. There ⌘O, ⌘S, ⇧⌘S, ⌘Z, ⇧⌘Z, ⌘A, ⇧⌘A and ⌘I work too, but ⌘N belongs to the browser. ⌘Y redoes in both. View keys go by the Shift key, not the letter's case, so Caps Lock doesn't turn R into ⇧R.

### Right-click menus

Right-clicking, or ⌃-clicking on a Mac, opens a menu of what can be done to the thing under the pointer. Use the arrow keys and Enter to choose an item. Esc, a click elsewhere, or scrolling closes it.

- **A 3D view:** right-clicking a part selects it, unless it is already selected; on empty space the selection stays. A right-drag still pans and opens no menu. The menu has:
  - Edit Submodel, when the selection is one submodel copy;
  - Cut, Copy, Paste (where you right-clicked) and Delete;
  - Hide, Hide Others and Show All;
  - Frame Selection (or Frame Model), Select Connected, Select Same Colour, Select Same Part, and Select All or Select None;
  - Move to New Submodel and Inline Submodel, or New Submodel when nothing is selected;
  - moving the selection to this, the previous or the next step;
  - Stop Editing Submodel;
  - last, Move to Top of Step and Move to Bottom of Step, which move the selection, in its order, to either end of its step. They are enabled only when the selected parts are all in one step.
- **A Model Tree row:** right-clicking selects the row, unless it is already selected, so the menu acts on the whole selection. The menu has the commands above, with Show in place of Hide for a hidden row. A submodel row adds Edit, Rename, Clone, Add a Copy, and Delete with its copies. A row in a later step adds Show Up to Step N.
- **A step header:** show up to it, or all steps; fold or unfold it, or all of them; insert a step before or after it; remove it (its parts join the step before); delete it with its parts; move the selected parts into it.
- **An unused submodel:** Rename, Add a Copy, Delete.
- **The tree's empty space:** New Submodel, Paste, Select All, and fold or unfold all steps.
- **A colour:** use it for new parts only, recolour the selection only, select the parts in that colour, or copy its code.
- **A part in the Parts panel:** Add to Model, Show in Part Panel, or Copy Part Number.
- **A Parts List row:** Select These Parts, Show in Part Panel, or Copy Part Number.
- **A document tab:** Save, Save As, Close, Close Others, or New Document.

### 3D views and layouts

A document's 3D views share its tab, in a grid. The toolbar's layout buttons (and the View menu) arrange them by a preset:

- **Single view:** one 3D view.
- **Top and side views:** the 3D view, with a **Top** view and a **Side** view beside it.

Every view can be turned, panned and zoomed. Top and Side only start looking from above and from the right.

Each view's name sits in its top-left corner, and is the handle to move it by:

- **Moving a view:** drag the name onto another view. Near one of its edges, the view goes beside it on that side; onto its middle, the two swap places. A highlight shows where it will go, and Esc cancels. Drag the edges between views to resize them.
- **The ⋯ beside the name** (shown on hover) has **Split right** and **Split below**, **Look from** 3D, Top, Front or Side, **Orthographic**, and **Close view** (not for the last view). **Add 3D view** adds a view next to the active one.
- **The active view** is the last one you clicked, with a thin blue outline when there are several. Keys, framing, double-click centring, and double-clicking a part in the Parts panel act on it.

Each document keeps its own preset and its own arrangement of each one, so switching back finds it as you left it. A new document starts with the last preset chosen. Switching presets frames the model in every view.

Each view has an axis indicator in its top-right corner: a red 2x4 brick turned as the view is, with its sides labelled (Top, Front, Right…). Click a label to look from that side. **Settings › Rendering › Axis indicator** shows the LDraw axes (X, Y, Z; LDraw's +Y points down) instead, or hides it.

The view turns freely, over the top and upside down, and never leans sideways. Front, Side and Top turn it back the right way up.

**O** (or **View › Orthographic**, or **Projection** in the Render panel) switches the active view between perspective and orthographic. In an orthographic view, parallel edges stay parallel and a part is the same size near or far, which makes lining parts up easier. Zooming changes how much it shows. Depth of field is off in orthographic views.

### Panels

The tool panels dock around the documents, and can be moved, resized and closed: **Parts**, **Part**, **Colours**, **Model Tree**, **Properties**, **Info**, **Render** and **Parts List**. **View › Panels** lists them, with a tick by the open ones. Choosing a closed one puts it back beside its usual neighbours; choosing an open one closes it. **View › Reset Layout** puts the panels back as they started, and the document's views back as its preset starts.

## Keys and mouse

These go to the active view. ⇧ means more: with a move or turn, everything connected to the selection comes too. ⌥ means less, or finer: a move or turn by an LDU or a degree.

| Key or mouse               | Action                                                                           |
| -------------------------- | -------------------------------------------------------------------------------- |
| click; ⇧- or ⌘-click       | select; add to or take from the selection                                        |
| drag or ⌥-drag             | orbit                                                                            |
| right-drag or ⌘-drag       | pan                                                                              |
| scroll or pinch            | zoom, toward the pointer: what is under it stays there                           |
| ⇧-drag                     | box select: rightwards what's inside, leftwards what it touches                  |
| ⇧⌥-drag                    | box: take out of the selection (Shift+Alt-drag, or Ctrl+Shift-drag on Linux)     |
| drag a selected part       | move the selection alone: onto studs or a joint, else level                      |
| ⇧ dragging a part or gizmo | bring everything connected too (held at the press or during the drag)            |
| ⌥ dragging a part          | move it without snapping onto studs or joints                                    |
| double-click               | a submodel: edit it; a part: orbit about it                                      |
| double-click outside       | stop editing the submodel                                                        |
| ← → ↑ ↓                    | move the selection along the grid axis nearest the screen direction              |
| PgUp / PgDn                | raise / lower                                                                    |
| R / E                      | turn about the vertical / the other way                                          |
| T / Y                      | tilt / the other way                                                             |
| ⇧ with a move or turn      | everything connected comes too: all it is joined to, and what is stacked on that |
| ⌥ with a move or turn      | by an LDU or a degree, off the grid                                              |
| C                          | select connected: all the selection is joined to, and what is stacked on that    |
| G                          | snap the selection to the grid                                                   |
| 1 / 2 / 3                  | large, medium or small grid                                                      |
| H / ⇧H / ⌥H                | hide the selection / hide the rest / show all                                    |
| ⌫ or ⌦                     | delete the selection                                                             |
| Esc                        | select none; again, stop editing the submodel                                    |
| F / ⇧F                     | frame the selection (or the model, with nothing selected) / the whole model      |
| P / ⌥P                     | pick a point to turn about / clear it                                            |
| O                          | perspective or orthographic                                                      |
| [ / ]                      | previous / next step                                                             |

The file and editing keys are the usual ones: ⌘N, ⌘O, ⌘S, ⇧⌘S, ⌘W, ⌘Z, ⇧⌘Z (or ⌘Y), ⌘X, ⌘C, ⌘V, ⌘A, ⇧⌘A, plus ⌘I (invert the selection), ⌘G and ⇧⌘G (move to a new submodel, inline a submodel), ⇧⌘E (export image), ⌘, (settings) and F1 (help).

## Selecting

### Box select

⇧-drag in a view draws a box, and adds to the selection:

- **Rightwards** (a solid outline): the parts wholly inside it.
- **Leftwards** (dashed): every part it touches.
- Hold **⌥** as well, or **⌘**, to take them out of the selection instead; the outline turns red. Ctrl is there for Linux, where the window manager usually takes Alt-drag to move windows.
- A submodel counts as one thing: wholly inside when all of its parts are, touching when any is. In a submodel being edited, only its own parts can be taken.
- Parts hidden behind others are taken too: the box goes all the way through the model. Esc while dragging cancels.

### Selecting by colour, part or connection

- **Edit › Invert Selection** (⌘I) selects what isn't selected in the model or submodel being edited, and deselects what is.
- **Edit › Select Same Colour**, **Select Same Part** and **Select Same Part and Colour** select every part that matches the selection: in its colour, copies of its part in any colour, or copies of its part in its colour. With several colours or parts selected, any of them matches. A submodel counts as one part. The Properties panel has the same three as links under the part's name.
- **Edit › Select Connected** (C) selects everything the selection is joined to (a whole minifigure, say), and what is stacked on that.

Invert, Select All and the Select Same commands leave hidden parts out.

### Hide and show

**H** hides the selection, **⇧H** hides everything else in the model or submodel being edited, and **⌥H** shows everything again; they are in the View menu too. Each row of the Model Tree has an eye to hide or show that part or submodel on its own, and an **×** beside it (on hover) that deletes it.

Hidden parts aren't drawn, and can't be clicked, boxed or framed: clicking where one was picks what is behind it. Hiding deselects. A note in the corner of each view says how many things are hidden, with **Show all**. Hiding isn't saved in the file and isn't an undo step, and each document has its own.

## Moving and turning

### The grid

The grid says how far a move goes across and up or down, and how far a turn goes. The presets (the toolbar's Stud, Plate and LDU, or keys 1, 2 and 3) set all three:

| Grid   | Across | Up/down | Turn | Snap (across / up-down) |
| ------ | ------ | ------- | ---- | ----------------------- |
| Large  | 20 LDU | 24 LDU  | 90°  | 10 / 8                  |
| Medium | 10 LDU | 8 LDU   | 45°  | 10 / 8                  |
| Small  | 1 LDU  | 1 LDU   | 15°  | 1 / 1                   |

The arrow beside the magnet opens the **grid settings**, to set each on its own: across from 1 LDU to 8 studs, up and down from 1 LDU to 8 bricks, and turns from 1° to 180°. When the steps match no preset, no preset button is lit.

- Arrow keys, PgUp and PgDn, R, E, T and Y, the toolbar's moves and the Properties panel's ↑ ↓ step by the grid. With ⌥ they go by an LDU or a degree.
- **Snapping** (the magnet) decides whether the gizmo, new parts and pastes keep to the grid. Turned off, the gizmo moves in tenths of an LDU and turns in tenths of a degree, and new and pasted parts land where they are put.
- **Onto studs** (in the grid settings, on by default) puts new, pasted and dragged parts on the studs under the pointer: see [Stud snapping](#stud-snapping). It works with the magnet off too.
- **Collision detection** (in the grid settings, off by default) stops parts going into each other: see [Collision detection](#collision-detection).
- **G** (snap to grid) rounds positions to the snap lattice in the table: half a stud across and a plate up and down, for steps of whole half-studs and whole plates, as parts' origins sit on that lattice; otherwise the step itself.

The grid is one setting for every document, kept for next time.

### The pivot

What the selection turns about (R, T, the gizmo's rings and the Properties panel's Turn by) is set from the toolbar, by the arrow beside the crosshair:

- **Automatic:** one part turns about its own origin, several about their centre.
- **Centre of the selection:** the middle of its bounds, even for one part.
- **Origin of the first part:** the origin of the part selected first.

**P** (or the crosshair, or **Edit › Pick Pivot Point**) picks a point instead. The next click on the model sets it, snapped to the grid's lattice while snapping is on; the click selects nothing, and Esc gives up. The gizmo moves there, and turns go about it until **⌥P** clears it, which makes hinges easy. A picked point moves with the selection, and is dropped on entering or leaving a submodel.

### The transform gizmo

When parts are selected, arrows and rings appear on them, drawn on top of the model and the same size on screen in every view. Drag an arrow to move the selection along that axis, or a ring to turn it about that axis:

- Moves go in whole grid steps, in the first selected part's own frame, as the arrow keys are. With snapping on, the first move also puts the first selected part on the grid's lattice, so a part that was off the grid comes onto it. Turns go in the grid's angle.
- Parts joined to the selection come with it. With ⇧ held, so does everything connected, and what is stacked on that.
- In a submodel, the arrows and rings follow the submodel's own axes.
- Releasing keeps the move as one undo step; Esc during the drag puts it back.
- An arrow seen nearly end on, or a ring seen nearly edge on, is hidden and can't be grabbed.

### Dragging parts

Press on a selected part and drag to move the selection. Dragging anywhere else still orbits the view, so turning a crowded model stays easy: click a part to select it, then drag it.

- Over another part's studs, the part you grabbed goes onto them, and the rest of the selection comes with it: see [Stud snapping](#stud-snapping). Near a joint it fits (a pin hole, an axle, a hinge, a minifigure's neck), it goes into the joint: see [Joints and moving parts](#joints-and-moving-parts). Hold **⌥** to slide instead.
- Elsewhere the selection slides on a level plane through the point you grabbed, so it keeps its height. When the view looks nearly level, as Front and Side do, it slides on the upright plane facing the view instead, and goes up and down.
- Sliding, it moves in whole grid steps, or freely with snapping off. In a submodel, the planes follow the submodel's own axes.
- The selection moves alone, leaving what stands on it. Hold **⇧** to bring everything connected.
- Releasing keeps the move as one undo step; Esc during the drag puts it back. A press that doesn't move is an ordinary click.

### Stud snapping

New parts, pasted parts and dragged parts go onto the studs of the part under the pointer, as real bricks join, or under it:

- **Where:** the part's underside goes on the stud nearest the pointer, and the part moves a whole stud at a time as the pointer moves.
- **Turned:** the part stands along the stud, so studs on the side of a part (SNOT bricks, headlight bricks) take parts sideways. Of the four quarter turns about the stud, it keeps the one closest to how it was turned.
- **Underneath:** parts sit by the tubes under them where they have them, so a plate with a towball, a ladder or a bar below it sits on the studs by its tubes, with the rest hanging past them. Duplo parts go onto Duplo studs, and onto ordinary studs as Duplo does, over four of them.
- **Open studs:** a 1 × N plate or brick has a peg under it, between its studs, that goes down into an open stud (the hollow stud of a round 1 × 1 plate or brick with an open stud, and others like it). Pointed at the open stud's middle, a 1 × 2 plate goes centred on it, half a stud off the grid; pointed nearer one end, it goes on by that end as usual. It works the other way too: a part with an open stud goes up onto the peg under a part. A part held by its peg counts as joined for **Select Connected**.
- **Under a part:** looking at a part's underside from below, a part goes under it instead, its studs up in the part's underside. Whichever is nearer the pointer wins: the studs on top, or the underside.
- **Groups:** a dragged or pasted selection moves as one, by the part grabbed or one of the parts at its bottom.
- **When not:** over a part with no studs near the pointer (a tile, the side of a tall part), or over empty space, parts land on the grid, standing on the part's top or on the ground. **⌥** while dragging, or turning off **Onto studs**, does the same.

### Collision detection

With **Collision detection** on (in the grid settings), parts don't go into each other:

- **Keys and the toolbar:** a move or turn into another part doesn't happen, and a notice says so for a few seconds.
- **Dragging** the gizmo or a part: the selection stays where it last fitted until the pointer reaches somewhere it fits again. Stud snapping takes the nearest free studs.
- **New and pasted parts** that would land in something go up a grid step at a time until they are clear.
- **Moving pieces** of a part (a hinge, a door) stop where they would go into another part.
- **What counts:** parts may touch, and be up to about 1 LDU into each other. Studs going into the part above don't count, and nor do joints: Technic pins and axles and their holes, clips, hinges and ball joints. Hidden parts don't count, and nor do overlaps the model came with.
- **Not checked:** the Properties panel's exact values and Snap to Grid, which do what they are told.

It is a guide, not a proof: slopes and round parts are judged up to 2 LDU bigger than they are, and joints that work in plastic by friction or flex count as colliding. Turn collision detection off for those.

### The Properties panel

**Properties** (under the Model Tree) shows the selection's exact values, and changes them:

- **Part** and **Colour.** Choose a colour from the list to recolour the selection; with several colours selected it says Mixed.
- **Position** (LDU, as in the file): one part's origin. With several parts selected it is their **Centre**, and changing it moves them all together.
- **Rotation** (degrees about X, then Y, then Z): one part's own rotation. With several parts it becomes **Turn by**: type an angle and press Enter to turn them about their centre.
- Enter or leaving a field applies it, and Esc puts it back. ↑ and ↓ step by the grid (⇧ for ten steps).
- Each change is one undo step. In a submodel, the values are in its own space, and the panel says so. It also says which step the selection is in.
- LDraw's Y points down, so up is negative.

The panel also has a part's joints, moving pieces, motor speed, pose, or flexible-part tools, when the selection has them (see below). Inside a field, ⌘Z undoes the typing; elsewhere, the model.

### Copy and paste

Cut, Copy and Paste (⌘X, ⌘C, ⌘V, the Edit menu, or the toolbar) work on the selected parts:

- The clipboard holds plain LDraw lines, so you can paste between windows, into a text editor, or from another LDraw program.
- Pasting with the keyboard while the pointer is over a 3D view drops the parts where it points: onto the studs under it, else standing on the part under it or on the ground. Their layout is kept.
- Pasting from the toolbar or a menu stacks them on top of where they were copied from.
- Pasted parts are selected, and a paste is one undo step, as is a cut. Pasting goes into the submodel being edited.
- A copied submodel takes its file along, and the files of the submodels inside it. When you paste it, a file the document doesn't have is added. A file it has is used as it is when the copy came from this document or the two are the same; otherwise the copy is added under a new name, such as `Engine (2).ldr`. Your document's own file is never replaced.

## Adding parts

### The Parts panel

The **Parts** panel lists the library's parts by category. The category list is a tree: big categories (Brick, Plate, Slope, Minifig and others) are split into groups, such as Plain, Modified, Printed and the biggest kinds (Round, Braille, Torso, Hair). Typing in the category list puts the first match at the top. Categories with no parts showing are left out.

- **Search** splits what you type into words, and lists the parts whose number or description has any of them, those with the most first: "up down" in Bracket – Plain lists the Up brackets and the Down ones. Choosing a category clears the search.
- **Toggles** show or hide unofficial, obsolete and substitute parts.
- **Views:** a grid of pictures, a list with pictures, or text only. The pictures are drawn in the current colour.
- **Tooltips** give a part's description, file and category; BrickLink's number, how many colours it was made in, and how many sets it was in and in which years, from [Rebrickable's data](README.md#rebrickables-data); how many copies the model has; and whether it is unofficial, obsolete, an alias, a physical-colour part or third-party.

To add a part, drag it into a view, or double-click it to drop it in the active view. It goes onto the studs or into the joint under the pointer, else on the part under the pointer, or on the ground. Selecting parts of one kind in the model picks that part in the panel.

Click a part to show it in the **Part** panel, in the current colour. Drag to turn it, right-drag to pan, scroll to zoom, and double-click to go back to the standard view. Drag its name onto the model to add it.

### The Colours panel

Clicking a colour recolours the selection, and becomes the colour for new parts; the current colour is the square with the outline. Selecting parts of one colour makes it the current colour. With several colours selected, each is marked with a dot.

- **In this model**, the first section, has the colours the model uses, most used first.
- Hovering a square shows its colour's name and code (and, in **In this model**, how many parts have it).
- **Colours a part was never made in** carry a no-entry sign (⊘), from Rebrickable's data, for the selected part (when they are all the same part) or the part picked in the Parts panel. The colours can still be used.

## Joints and moving parts

Parts join as they do in plastic, and turn and slide where they would.

### Joining

Dragged or dropped near a joint it fits, a part goes into it:

- **Technic:** pins into pin holes, axles into axle holes (and along them), gears onto axles. A part on a pin turns about it.
- **Hinges and clips:** click hinges (a finger into a fork), hinge plates and bricks, swivel plates and turntables, excavator buckets, and clips onto bars. Most go on either way up.
- **Minifigures:** heads, hair and hats, arms, hands, hips and legs, skirts and air tanks go onto a figure by its joints. Hips and legs dropped anywhere on a torso go onto its waist.
- **Trains:** see [Motors and trains](#motors-and-trains).

### Turning a joint

Select a joined part, and its **Properties** show each joint it can turn at, with a slider and the angle (0 is as the library puts the parts together). A ring handle in the view turns it too. What hangs off the joint goes with it: an arm takes its hand. Click hinges turn in their clicks, and joints turn only as far as the part lets them.

Things that only move together when joined move together: turning a Technic brick on a pin takes the plate on its studs round with it, and a brick on a hinge's top goes with it.

### Parts with moving pieces

Some library parts have pieces that move: hinges, doors, pneumatic cylinders, springs, turntables, cupboards. Select one, and **Properties** shows its **Movement**: a slider for each piece, with buttons for the shapes the library has, or **Reset**. A handle in the view drags it too. A posed part is kept in the file as a subfile named for its pose, and counts as its own part in the parts list. Springs stretch to their real length.

### Minifigure poses

Select any part of a minifigure, and **Properties › Pose** puts the whole figure into a pose. Each joint can be set on its own as well. Minifigure shortcuts (a torso with its arms and hands as one part) pose in place.

### Motors and trains

- **Gears** that mesh turn each other, the right way and at their ratio, as do worms. Turn a gear (from Properties) and the gears it meshes with turn, with their axles. An axle with a gear on it, held in nothing, spins on its own line.
- **Motors:** select one, and **Properties** has its **Speed** (rpm; negative turns the other way). **Run** runs every motor, each at its speed, turning the axle in it and what that holds. **Stop** puts back what they turned. Speeds aren't saved with the model.
- **Track** pieces snap together end to end.
- **Train motors**, bogies, train bases with wheels and wheels on an axle go onto a track when dragged over it or dropped on it, their wheels on the rails. A wagon dragged by itself goes on by its bogies. Running, or turning its wheels from Properties, moves the train along the track at its speed, and stops at the track's end.
- **Wagons:** buffer beams meet magnet to magnet, and a train takes its wagons, what stands on them and their bogies. Round a curve, a wagon follows the track on its bogies, and its couplings turn on their pins. A buffer beam's coupling turns from Properties.

Running motors is a preview: Stop leaves the model as it was.

## Flexible parts

Pneumatic tubes, hoses, flexible axles, electric cables, strings, minifigure chains and rubber belts are flexible: each is one part laid along a path you can bend.

- **Adding one:** drag it from the Parts panel, like any part. Its ends go onto studs, nozzles, axles and bars, and a cable's plug goes where its pins fit.
- **Shaping it:** drag its ends. Its path points have handles in the view: click one to pick it, then move it with the gizmo, the arrow keys, R and T, or the Properties panel. Double-click a selected flexible part to add a point; Delete takes it away. Esc goes back to the part.
- **Length:** a tube is cut to length, so it counts as the shortest standard tube that long. Other kinds keep their length. A hose dragged too far is too short, and **Properties** offers the next length that reaches.
- **Properties** has more:
  - **Twist** rolls it from the start to the end.
  - **Hang** lets it sag between its ends, as string or a loose tube hangs, resting on any part under it. A chain hangs again when a part its end is on moves.
  - **Push Out** moves it out of the parts it runs through.
  - **Quick shapes** lay it out straight, as an arc, a U-turn or an S-bend of the **Radius** given; **Flip** bends it the other way.
  - A path point can be made a **circle point**, to go round a wheel or pulley.
- **Belts** are loops: double-click one to add a pulley; pick a pulley to move it or set its radius. A belt dropped on a pulley goes in its groove.

Each change is one undo step. A flexible part is saved as LDCad does, as a subfile holding its path and the plain LDraw lines made from it, so other LDraw programs show it as it is. Hoses made with LSynth are shown as LSynth made them.

## Submodels

### Editing inside a submodel

Clicking a part of a submodel selects the whole submodel. To change what's inside it, double-click it:

- Everything else is drawn faded, and a teal box marks the copy you're in.
- A breadcrumb at the top left of each view shows where you are, for example `train › Engine › Train Roof`.
- Clicks select the submodel's own parts. Moving, turning, snapping, deleting, recolouring and adding parts all apply to the submodel's file, in its own axes.

This works at any depth: double-click a submodel inside it to go a level deeper. To come back out, double-click outside it, press Esc with nothing selected, or click a breadcrumb or **Done**.

Editing a submodel edits its file, so every copy of it changes. To change one copy on its own, right-click it in the Model Tree and choose **Clone**: that copy becomes a submodel of its own. Entering and leaving a submodel isn't an undo step.

### Making and managing submodels

The **Model** menu, and the buttons at the top of the Model Tree, make and change submodels. Each command is one undo step.

- **Move Selection to New Submodel** (⌘G) moves the selected parts into a new submodel, and puts one copy of it where they were. Nothing moves on screen.
- **Inline Submodel** (⇧⌘G) replaces each selected copy with its parts, placed and coloured as the copy was. The submodel's file stays, as other copies may use it.
- **New Submodel** adds an empty one, and enters it, so parts added next go into it.

New submodels are called "Submodel", "Submodel 2" and so on. A submodel row in the Model Tree says how many copies use it. Hover it for **Rename** (its file, its name lines and every reference to it), **Add a copy**, and **Delete** (it and every copy).

### The Model Tree

The **Model Tree** is the model as a tree: the main model's parts, with each submodel copy expandable to show its own steps and parts. Submodels the model doesn't use are listed after it, under **Unused submodels**.

- **Steps:** when the model has more than one, each file's steps have header rows, numbered in build order. Click a header to show the model up to that step. Steps start folded; the step shown, and the step of a part selected in a view, unfold by themselves. Rows of later steps are dimmed.
- **Reordering:** drag rows of the file being edited above or below another row, or onto a step header to move them into that step. Dropped on a submodel's row, or a row inside one, they move into that submodel's file, keeping their place in the model. Dragging a selected row moves the whole selection.
- **Deleting:** a row's **×** deletes it; a step header's **×** deletes the step and its parts. A row inside a submodel is deleted from its file, so from every copy.

## Steps

The bar under the views shows the building steps of the whole model, in build order, as building instructions number them. A submodel's own steps come just before the step that first places it. Showing a step inside a submodel enters it, and the breadcrumb and the bar say which ("Step 11 of 21 · Leg 3/5").

- **All** shows every step. The arrows, the slider, [ and ], and the **Steps** menu show the model up to one step instead: later steps' parts aren't drawn, and earlier ones are faded (**Steps › Fade Earlier Steps** turns fading off). From All, ] shows the last step and [ the one before it.
- New and pasted parts go into the step shown (or the file's last step, with All).
- **+** inserts an empty step after the one shown; **Steps › Insert Step Before** puts one before it. **−** removes the step shown: its parts join the step before.
- **Move Selection to This Step**, **to Previous Step** and **to Next Step** move the selected parts between steps.
- **Step view:** with a step shown, the Properties panel sets how the [building instructions](#building-instructions) show it, as the `ROTSTEP` line that ends it. **As the step before** is a plain `0 STEP` (the step keeps the turn of an earlier one, which the panel names); **Turned** is a ROTSTEP with angles about X, then Y, then Z, turned from the front (ABS), from the default view (REL) or from the turn before (ADD); **Not turned** is `0 ROTSTEP END`. **Use This View** sets it to the active view's direction and way up (ABS, to the degree). Moving the view afterwards doesn't change it. **Look From It** turns the active view, about its orbit centre, to see the model as the step does (REL from the Default view's direction, and an unturned step from the Default view itself). Each change is one undo step.
- The **1.1** button (or **Steps › Number Submodel Steps 1.1, 1.2…**) numbers a submodel's steps under the step that places it, as 9.1, 9.2 and so on. Only the numbering changes, not the file.

Parts in later steps can't be clicked or selected, as hidden parts can't. Every step edit is one undo step.

## Parts lists and exports

### Parts list

The **Parts List** panel counts the parts of the document in front by part and colour: of the **whole model**, **this submodel**, the **selection**, or **this step**. It counts copies as drawn, so a submodel used twice counts its parts twice, and hidden parts count. Clicking a row selects those parts.

**Export CSV…** and **BrickLink Wanted List…** (also in the File menu, for the whole model) save the list shown:

- **CSV:** part number, description, LDraw colour code and name, and quantity, one row per part and colour.
- **BrickLink Wanted List:** XML to paste into BrickLink's Wanted List upload. Part and colour numbers are BrickLink's own, from [Rebrickable's data](README.md#rebrickables-data), where they differ from LDraw's. Colours with no match are exported without a colour, for BrickLink to ask about, and the panel names them. Without Rebrickable's data the export stops and says so.

### Image export

**File › Export Image…** (⇧⌘E) saves a PNG of the active view, as it shows the model but without the selection, the gizmo or the axis indicator.

- The size starts at twice the view's. With **Keep the view's shape**, the height follows the width. Buttons set the view's size, twice it, 1920 × 1080, 3840 × 2160 or 2048 × 2048.
- Up to 8,192 pixels on a side and 36 million in all. A 4K picture takes about a second and a half in the realistic style.
- **Transparent background** leaves the background out; the ground's shadow stays, partly transparent.

### 3D export

**File › Export 3D Model** saves the model as drawn (hidden parts and later steps left out), for Blender, web viewers, AR and other programs:

- **glTF Binary (.glb)** keeps each part's geometry once, so files stay small: the 42,925-brick pyramid50 is under 5 MB. Each LDraw colour is a material named after it, with its finish.
- **Wavefront OBJ** comes with its MTL file. OBJ can't share geometry, so files are much bigger, and models over 10 million vertices are refused (export them as glTF).

Both are the right way up and in metres (1 LDU = 0.4 mm). Edge lines and submodels aren't exported.

### Building instructions

**File › Export Instructions…** makes building instructions from the model's [steps](#steps), as a PDF or a single HTML page. Each step is a picture with the parts it adds, counted by part and colour, in a box above it.

The dialog previews the pages beside its choices. They are drawn as it opens, and again a moment after a choice changes (the format doesn't change them). **Export…** saves the pages shown, without drawing them again. **Stop** stops the drawing.

- **Pictures** look at each model from the active view's direction, through a long lens (20°), framed to fit the model as built by the last step on their page: the pictures on a page match, and grow as the model does. They are drawn on white in the chosen style, without depth of field, at 200 dpi. Hidden parts are drawn: the instructions are of the whole model.
- **Layout** is worked out for each model, so pictures are as large as they can be. A model takes the fewest pages that keep it readable (a stud at least 6 mm across, where a page has room for that), its steps shared out evenly, and then each page's pictures grow to fill it (up to a stud 12 mm across). A big model, such as a baseplate scene, gets a page a step; a small submodel shares its pages.
- **Fade the parts of earlier steps** draws them as the view's fade does.
- **Submodels** are built where they are first used, under "Build the …" and the number of copies, and each starts a new page. The steps after it show the submodel placed.
- **Callouts:** with **Small submodels in boxes on the page**, a submodel of up to 3 steps that builds no submodel itself is built in a box (a callout) beside the picture of the step that places it, with the number to build. Its steps are numbered from 1, and the main steps are numbered without it. A step with callouts has a page of its own, and their steps go as few to a row as fit the page. A submodel placed between LPub's `0 !LPUB CALLOUT BEGIN` and `0 !LPUB CALLOUT END` is a callout whatever the choice.
- **Rotation steps:** a step that ends with `0 ROTSTEP x y z` is shown with the model turned by those degrees (about X, then Y, then Z), and so are the steps after it in its file, until another ROTSTEP or `0 ROTSTEP END`. With `REL` (or nothing) it is turned from the default view (the active view's direction); with `ABS`, from the front view; with `ADD`, from the turn before. A step seen from another side than the one before it has a ↻ by its number, and turned pictures leave the ground out. The 3D views don't turn by themselves: set a step's view, and look from it, in the Properties panel (see [Steps](#steps)).
- **Page:** A4 or Letter, landscape or portrait.
- **A cover** has the model's title and author (its first comment and `0 Author:`) and a picture of the whole model. **The parts list** at the end is the whole model's.

The HTML page has its pictures in it, so it works on its own; it prints as the PDF does. In the browser, PDF opens the print dialog: choose Save as PDF. The lighthouse's 26 steps take about 5 seconds. **Stop** ends it, and the view is left as it was.

### Studio files

BrickLink Studio's `.io` files open with **File › Open**, and **File › Export Studio Model (.io)…** writes one.

- **Opening** reads the model as a new, untitled document, so the `.io` is never overwritten. Custom parts in the file come in with it. Their textures are drawn, and parts only Studio's library has count as missing. Submodels that Studio placed at an angle, with their parts turned back inside them, are straightened as they come in (see **Model › Straighten Rotations**).
- **Exporting** writes the model and its submodels, the document's own parts, and a picture of the active view. Exported files haven't been tried in Studio itself.

## Settings and rendering

**Settings** (⌘, or the ⚙ button) has two tabs. It opens at the one used last (Library, the first time):

- **Library:** the LDraw parts library and Rebrickable's part data, each as the setup shows them (see the [README](README.md#the-ldraw-library)): the folder in use (the folder button shows it in Finder), how many parts it has, and whether it is the latest. **Change…** opens the setup's three ways to choose again. **Download the Latest** downloads the files again into the folder in use: one that has changed replaces the one there, which is moved into `backups/<date and time>/`, and one that hasn't is left alone. It is there for a library of zips (an unzipped one is updated as it was installed) and for Rebrickable's `all_downloads.zip` or a folder holding it.
- **Rendering:** the renderer and all its settings, each with a description. The **Render** panel has the same controls in compact form, with **Reset to defaults**.

**Check for updates when BrickEd starts** (on unless turned off) asks LDraw's and Rebrickable's servers, once a day, whether they have newer files than those in use, without downloading them. A newer one shows **Update available** here, with its date and size, and the Start page says so too, with **Update…** (to here) and **Not now** (until there are newer files still). LDraw's unofficial parts change almost every day, so they are only told of once those in use are a month behind. **Check Now** asks straight away. Rebrickable's zip can be downloaded at most once a day, as Rebrickable asks.

### Setting up BrickEd

When there is no usable library (the first time BrickEd is used), or no Rebrickable data, **Set up BrickEd** opens. It has a part for each, the LDraw parts library and Rebrickable's part data (optional), each with three ways to set it up:

- **Download it for me:** downloads the files into a folder (the default one to start with), shows how far it has got, and uses the folder once they are in. For the library: `complete.zip` and (unless unticked) `ldrawunf.zip` from library.ldraw.org, about 210 MB. For Rebrickable: `all_downloads.zip`, all its tables in one zip, about 21 MB. **Stop** stops it, leaving nothing half-downloaded.
- **I have it already:** a folder holding the zips, or an unzipped library; or Rebrickable's zip, a folder holding it, or a folder of its tables. Each is checked as Settings checks it.
- **I'll download it myself:** links to the pages they are offered on (LDraw Parts Updates and Parts Tracker; Rebrickable Downloads), and to the files, to download in the browser; then choose the folder.

A part set up shows what it uses, with **Change**. **Set Up Later** (or Esc) closes it; the Parts panel's **Set Up the Library…** and Settings › Library open it again. Without a library it opens each time; without Rebrickable's data, only until it is put off. A download goes on in the background if it is closed, and shows again when it is opened.

Settings apply as you change them and are kept for next time.

**The editor style** draws flat colours with LDraw's edge lines, and is quick to draw. **The realistic style** (BrickEd starts in it) draws the model on a baseplate, in soft light:

- **Sky shading:** hollows under the model, and the insides of arches, are darker than open faces, and light bounces between parts in their colours. It keeps up with edits as you make them.
- **Light follows view:** turning the view turns the model under a fixed light, so the side you see stays lit.
- **Sun:** 1 is a soft studio light, and the default, 1.5, is brighter sunshine. A brighter sun gives stronger contrast, and highlights brighter than white, which **Bloom** makes glow. Above about 2.5, the tops of light-coloured bricks start to wash out.
- **Reflections**, **subsurface scattering** (light glowing through light-coloured plastic), **colour variation**, and **depth of field**: double-click a part to focus on it.
- Clear plastic shows what is behind it.

Both styles have shadows, edge fading, and stud level of detail, which draws distant studs more simply.

The **Speed** settings make drawing quicker on slower computers, and are all on to start with:

- **Lower resolution while moving:** while you turn the view or drag parts, the view is drawn with a quarter of the pixels, and sharp again a moment after it stops. A single step, such as a nudge, is sharp at once.
- **Reflections at half resolution:** reflections, and the editor style's shading, are worked out on a quarter of the pixels. They are a little softer.
- **Depth of field at half resolution:** the out-of-focus blur is worked out on a quarter of the pixels. With a strong blur, things slightly out of focus are a little softer.

Under them, four settings change how the realistic style (and reflections in the editor style) keep what they draw first for every pixel, the G-buffer. They start light: Multisampling off, 8-bit Precision, and Smooth edges on.

- **Multisampling** (4×, 2× or Off) samples each pixel several times for smooth edges. It is the biggest of the four: off, a frame takes about a quarter less time than at 4×, and edges are stepped unless Smooth edges is on.
- **Precision:** 16-bit, or 8-bit for colours, or for colours and surface directions. Barely visible, and a few per cent quicker.
- **Three targets** keeps the same in three pictures in place of four. Reflected light is kept as brightness only, so reflections in metal are coloured from the metal.
- **Smooth edges (FXAA)** smooths edges after drawing: with Multisampling off, edges look nearly as smooth as with it, for very little time.

Exported pictures always use full resolution and the full G-buffer.
