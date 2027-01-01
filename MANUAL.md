<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

# The BrickEd Manual

BrickEd lets you build models out of LEGO® bricks on your computer. You can make anything you like, look at it from every side, and get a list of the bricks you need to build it for real.

This manual shows you how. The pictures use **Lighthouse Point**, the example model in [`examples/lighthouse-point.ldr`](examples/lighthouse-point.ldr). Open it and follow along!

> **Keys:** this manual writes keys as on Windows. On a Mac, use **⌘** where it says **Ctrl**, and **⌥** where it says **Alt**.

## Contents

1. [Getting started](#getting-started)
2. [The window](#the-window)
3. [Looking around](#looking-around)
4. [Adding parts](#adding-parts)
5. [Choosing colours](#choosing-colours)
6. [Selecting parts](#selecting-parts)
7. [Moving and turning parts](#moving-and-turning-parts)
8. [Right-click menus](#right-click-menus)
9. [Submodels: models inside models](#submodels-models-inside-models)
10. [Building steps](#building-steps)
11. [Minifigures and moving parts](#minifigures-and-moving-parts)
12. [Bendy parts](#bendy-parts)
13. [Using fewer parts](#using-fewer-parts)
14. [The parts list](#the-parts-list)
15. [Pictures and 3D files](#pictures-and-3d-files)
16. [Building instructions](#building-instructions)
17. [How it looks](#how-it-looks)
18. [Keys to remember](#keys-to-remember)

## Getting started

BrickEd builds with the **LDraw parts library**: free files of LEGO parts, made by LDraw's volunteers. It can also use **Rebrickable's part data**, which says which colours each part was made in, and which sets it came in. The first time you use BrickEd, it asks how to get them.

<img src="images/manual/library-setup.png" alt="Set up BrickEd: the LDraw parts library and Rebrickable's part data, each with Download it for me, I have it already, or I'll download it myself" width="500">

- **Download it for me:** press **Download**, and BrickEd fetches them for you. The library is about 210 MB, so it can take a few minutes.
- **I have it already:** choose the folder it is in.
- **I'll download it myself:** links to the web pages, where you download the files in your browser. Put them in one folder (don't unzip them), then choose that folder.

Rebrickable's data is optional: BrickEd works without it. If you press **Set Up Later**, it won't ask again.

New parts come out often. Each day, when BrickEd starts, it asks LDraw and Rebrickable if they have newer files. It doesn't download them yet. If there are newer files, the Start page says so:

<img src="images/manual/update-notice.png" alt="The Start page says newer LDraw parts are available, with Update… and Not now" width="600">

Press **Update…** to open **Settings › Library**. It shows **Update available**. Press **Download the Latest** to get the new files. Your old files are kept in a `backups` folder.

<img src="images/manual/library-updates.png" alt="Settings › Library: the LDraw parts library with Update available and Download the Latest, and Rebrickable's part data, the latest" width="500">

- **The folder button** next to a folder's name shows it in Finder.
- **Change…** lets you choose other files, in the same three ways as at the start.
- **Check Now** asks for updates straight away. Untick **Check for updates when BrickEd starts** if you don't want BrickEd to ask.

When BrickEd opens, you see the **Start page**.

![The Start page, with New Model, Open and the models opened lately](images/manual/start-page.png)

- **New Model** starts an empty model.
- **Open…** opens a model you have saved.
- **Recent** shows the models you opened lately. Click one to open it again.
- **File › Open Example** has lots of example models to look at.

To save your model, choose **File › Save** (Ctrl+S). BrickEd saves models as LDraw files (`.ldr` or `.mpd`), which lots of other LEGO programs can open too.

## The window

![The BrickEd window, with numbers on each part of it](images/manual/window.jpg)

1. **The toolbar and menus.** Buttons for the things you do most.
2. **Tabs.** Each open model has a tab, so you can have more than one open.
3. **Parts.** All the LEGO parts you can use.
4. **Part.** A big picture of the part you clicked in Parts.
5. **Colours.** The colours you can paint parts with.
6. **The 3D view.** Your model. This is where you build.
7. **Model Tree.** A list of every part in your model.
8. **Properties.** Exact numbers for the parts you selected.
9. **Info, Render and Parts List.** Facts about the model, how it is drawn, and the bricks it uses.
10. **Steps.** The building steps, like the pages of an instruction book.

You can drag a panel by its name to move it. **View › Reset Layout** puts everything back where it started.

## Looking around

Use the mouse in the 3D view:

| To do this                | Do this                                                     |
| ------------------------- | ----------------------------------------------------------- |
| Turn the model round      | Drag with the left mouse button                             |
| Slide the view sideways   | Drag with the right mouse button                            |
| Zoom in and out           | Scroll the mouse wheel, or pinch. It zooms toward the mouse |
| Look at one part closely  | Double-click it                                             |
| See the whole model again | Press **Shift+F**                                           |

The little red brick in the top-right corner shows which way you are looking. Click **Top**, **Front**, **Right** or another label to look from that side.

## Adding parts

![The Parts panel showing slopes, and the Part panel showing one of them big](images/manual/parts.png)

1. Pick a group of parts from the list at the top of **Parts**, such as Brick, Plate or Slope.
2. Or type in **Search parts**, for example `2x4` or `window`.
3. Click a part to see it big in the **Part** panel.
4. **Drag the part into the 3D view.** It clicks onto the studs under the mouse, just like a real brick.

You can also double-click a part to drop it into the view.

Hold the mouse still over a part to see its name, its number and more.

## Choosing colours

<img src="images/manual/colours.png" alt="The Colours panel, with the colours used in the model at the top" width="300">

- Click a colour to paint the selected parts.
- The colour you click is also used for the next part you add.
- **In this model** lists the colours your model already uses.
- A colour with a **⊘** sign was never made for that part. You can still use it, but you can't buy that part in that colour.

## Selecting parts

Before you can move, paint or delete a part, you select it.

![The boat selected: it has an orange box round it, with arrows and rings on it](images/manual/selected.jpg)

- **Click** a part to select it. It gets an orange box.
- **Shift+click** another part to add it, or to take it away again.
- **Shift+drag** draws a box. Every part inside it is selected.
- **Ctrl+A** selects everything. **Esc** selects nothing.
- Press **C** to select everything joined to the selected part, like a whole minifigure.

## Moving and turning parts

There are lots of ways to move the selected parts. Use the one you like best!

- **Drag the part.** It clicks onto other parts' studs as you move it.
- **Arrow keys** move it one stud. **Page Up** and **Page Down** move it up and down.
- **R** turns it round. **T** tips it over. **E** and **Y** turn the other way.
- **The arrows and rings** on a selected part: drag an arrow to slide it, or a ring to turn it.
- **Delete** removes it.

Hold **Shift** while you move to bring everything that is joined to it too.

Made a mistake? **Ctrl+Z** undoes it. **Ctrl+Y** brings it back.

### The toolbar

![The toolbar](images/manual/toolbar.png)

From left to right: new, open and save; undo and redo; cut, copy and paste; turn, tip, raise, lower, snap and delete. Then come the **grid** buttons:

- **Stud** moves parts a whole stud at a time. This is the best one for building.
- **Plate** moves them half a stud, and a plate's height up and down.
- **LDU** moves them a tiny bit at a time.

The magnet turns snapping on and off. **Editor** and **Realistic** change how the model looks (see [How it looks](#how-it-looks)).

### The Properties panel

<img src="images/manual/properties.png" alt="Properties for the boat: its name, colour, position and rotation" width="300">

**Properties** shows the exact place and angle of the selected part. Type a new number and press Enter to change it. You can change its colour here too.

## Right-click menus

<img src="images/manual/right-click.png" alt="The menu you get by right-clicking a part" width="260">

Right-click a part to see what you can do with it: copy it, hide it, select all the parts of the same colour, and more. Right-click a row in the Model Tree, a colour, or a part in Parts for other menus.

**H** hides the selected parts so you can see behind them. **Alt+H** shows them all again.

## Submodels: models inside models

A big model is easier to build in pieces. In Lighthouse Point, the cottage, the lighthouse, the jetty and the keeper are each a **submodel**: a small model inside the big one.

Clicking a submodel selects all of it. **Double-click** it to build inside it:

![Building inside the cottage: everything else is pale, and a bar at the top says lighthouse-point › cottage](images/manual/submodel.jpg)

Everything else goes pale, and the bar at the top shows where you are. Click **Done**, or press **Esc**, to come back out.

To make your own submodel, select some parts and choose **Model › Move Selection to New Submodel** (Ctrl+G).

<img src="images/manual/model-tree.png" alt="The Model Tree, with the model's steps listed" width="300">

The **Model Tree** lists every step and part. Click a row to select that part, or drag rows to put parts in a different step.

## Building steps

Steps split your model up like an instruction book, so someone else can build it.

![Step 21 of 26: the model is shown only up to the jetty](images/manual/steps.jpg)

- Use the arrows or the slider in the bar under the view to go through the steps. The **[** and **]** keys do the same.
- **All** shows the whole model again.
- **+** adds a new step. New parts go into the step you are looking at.
- **Step view:** the Properties panel says how the step you are looking at is shown in the [instructions](#building-instructions). Turn the view to show the step the way you like, then press **Use This View**. You can still move the view around after: the step keeps its view. **Look From It** turns the view back to it.

<img src="images/manual/step-view.png" alt="Step 21's view in the Properties panel: turned, with X, Y and Z angles, and the Use This View and Look From It buttons" width="300">

## Minifigures and moving parts

Parts fit together like real ones: heads go on necks, hands go on arms, and pins go into holes.

![The keeper waving](images/manual/pose.jpg)

Select a part of a minifigure, and **Properties** lets you pose it. Drag the sliders to turn the arms and head, or click a pose such as **Wave**, **Walk** or **Sit**.

<img src="images/manual/pose-properties.png" alt="Properties for the keeper's body: sliders for the shoulders and neck, and pose buttons" width="300">

Doors, hinges and turntables can move too. Select one and use the sliders in **Properties**.

## Bendy parts

Strings, hoses, chains and rubber bands bend. The boat's rope is a string:

![The rope selected, with white dots along it](images/manual/flexible.jpg)

- Drag its ends to where you want them.
- Click a white dot, then move it with its arrows or the arrow keys to bend the rope.
- Double-click the rope to add another dot.

<img src="images/manual/flexible-properties.png" alt="Properties for the rope: Twist, Hang, Push Out and quick shapes" width="300">

In **Properties**, **Hang** lets it droop like a real string, and **Straight**, **Arc**, **U-Turn** and **S-Bend** give it a shape straight away.

## Using fewer parts

Sometimes a few parts can be swapped for one bigger part. Three plates stacked up are as tall as one brick!

| Before: 3 plates and 3 small slopes                                           | After: 1 brick and 1 long slope                                                                    |
| ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| ![Three red plates and three yellow slopes](images/manual/replace-before.jpg) | ![The choices, with a 2 x 4 brick and a 1 x 3 slope shown in the model](images/manual/replace.jpg) |

1. Select the parts.
2. Choose **Model › Replace with Fewer Parts…**, or right-click them.
3. BrickEd shows the best swap in your model straight away. Press the **↑** and **↓** keys to see the others.
4. Press **Enter** to keep it, or **Esc** to put the old parts back.

Each choice tells you if anything changes, such as a part that was never made in that colour.

## The parts list

<img src="images/manual/parts-list.png" alt="The Parts List: each kind of part, its colour and how many" width="300">

The **Parts List** tab counts every part in your model, with its colour. Click a row to select those parts in the model.

**BrickLink Wanted List…** saves the list so you can buy the parts from BrickLink, a website that sells LEGO parts. **Export CSV…** saves it for a spreadsheet.

## Pictures and 3D files

<img src="images/manual/export-image.png" alt="The Export Image box: width, height and size buttons" width="440">

**File › Export Image…** saves a picture of your model. Pick a size, then click **Export…**. Tick **Transparent background** for a picture with no background.

**File › Export 3D Model** saves your model for other 3D programs, such as Blender. **File › Export Studio Model** saves it for BrickLink Studio.

Models from BrickLink Studio sometimes have a submodel placed at an angle with its parts turned back inside it, so the numbers in **Properties** look odd even though nothing is tilted. BrickEd straightens them when you open a Studio file, and offers to when you open an LDraw file like that. **Model › Straighten Rotations** does it too. The model looks just the same.

## Building instructions

<img src="images/manual/export-instructions.png" alt="The Export Instructions box: the choices on the left, and a preview of the pages on the right" width="700">

**File › Export Instructions…** makes building instructions, like the booklet in a LEGO set. Each step gets a picture, with the parts it needs in a box above it. The model is drawn from the way the 3D view looks at it, so turn the view first to pick the best side.

The right side of the box shows the pages before you save them. Scroll it to look through them. When you change a choice, the pages are drawn again.

- **Format:** a **PDF** to print, or an **HTML** page to open in a web browser.
- **Page:** the paper size, and which way round it goes.
- **Fade the parts of earlier steps** makes the new parts stand out.
- **A cover** shows the whole model on the first page, and **the parts list** counts every part on the last.
- **Small submodels in boxes on the page** builds a small submodel (up to 3 steps) in a yellow box beside the step that uses it.

BrickEd makes each picture as big as it can. A big model gets a page for each step. A small one shares a page between a few steps. Each picture zooms in on what is built so far, so early steps aren't tiny.

Click **Export…** to choose where to save it. Drawing every step takes a few seconds: click **Stop** to give up.

<img src="images/manual/instructions-page.jpg" alt="A page of instructions: the step's picture, with the jetty built in a yellow box beside it" width="600">

A bigger submodel is built first, where it is first used, under a blue heading such as **Build the cottage**. If it is used more than once, the heading (or the box) says how many to build.

To show a step from another side, give it a [step view](#building-steps). It is kept in the file as a **ROTSTEP** line, such as `0 ROTSTEP 0 180 0` to see the back. Following steps are seen that way too, until a step that is **Not turned**. A turned step has a blue ↻ by its number.

## How it looks

Click **Realistic** or **Editor** in the toolbar to change how the model is drawn:

| Realistic: soft light, like a photo                                           | Editor: flat colours and lines, quick to draw                           |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| ![Lighthouse Point in the realistic style](images/manual/style-realistic.jpg) | ![Lighthouse Point in the editor style](images/manual/style-editor.jpg) |

The two square buttons near the right of the toolbar change the views. The second one shows the model from the top and the side as well:

![Three views: the 3D view, the top and the side](images/manual/layout.jpg)

The ⚙ button opens **Settings**. It is at the right of the toolbar, or at the top right of the window in the app on a Mac. There you can change shadows, reflections, sunshine and more. Each setting says what it does.

<img src="images/manual/settings.png" alt="The Settings box, open at Rendering" width="400">

If BrickEd is slow on your computer, try the **Editor** style, or turn off **Reflections** in Settings.

## Keys to remember

| Key             | What it does                        |
| --------------- | ----------------------------------- |
| Ctrl+Z / Ctrl+Y | Undo / redo                         |
| Ctrl+S          | Save                                |
| Ctrl+C / Ctrl+V | Copy / paste                        |
| Arrow keys      | Move the selected parts             |
| Page Up / Down  | Move them up / down                 |
| R / T           | Turn / tip them                     |
| Delete          | Delete them                         |
| C               | Select everything joined on         |
| H / Alt+H       | Hide / show all                     |
| F / Shift+F     | Zoom to the selection / whole model |
| [ / ]           | Previous / next step                |
| 1 / 2 / 3       | Stud, Plate or LDU grid             |
| Esc             | Select nothing, or leave a submodel |
| F1              | Help                                |

**Help › Keyboard and Mouse** lists every key. For every detail of every feature, see [Using BrickEd](USER-GUIDE.md).

---

LEGO® is a trademark of the LEGO Group, which does not sponsor, authorise or endorse this project. LDraw™ is a trademark of the Estate of James Jessiman.
