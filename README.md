<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

# BrickEd

BrickEd is a free, open-source editor for building LEGO® models on your computer, brick by brick. It is built on LDraw, the library of more than 20,000 LEGO parts that fans have been modelling since the 1990s, so almost any part you could find in a set is ready to drop in, colour and click into place: studs snap onto studs, and parts that would collide are flagged. It stays quick with big builds. Models of tens of thousands of bricks still turn and edit smoothly, and one switch takes the view from a clean editing style to a realistic one, with soft shadows, reflections and depth of field, that you can save as a picture. When the model is done, BrickEd counts its parts and exports a BrickLink Wanted List so you can buy them. It can also open and save BrickLink Studio files, and export to Blender and other 3D programs.

BrickEd runs as a desktop app on Mac, Linux and Windows. Download it from the [releases page](https://github.com/ben-voss/BrickEd/releases), and it tells you when a new version is out.

BrickEd is MIT licensed (see [LICENCE](LICENCE)). It needs an [LDraw parts library](https://library.ldraw.org/), which is not included (see [The LDraw library](#the-ldraw-library)).

## Running

```sh
npm install
npm run dev        # Electron, with hot reload
npm run dev:web    # the same app in a browser, at http://localhost:5180
npm run build      # typecheck, then build the Electron app into out/
npm run build:web  # static web build in dist/ (needs a server for /api/)
npm run dist       # desktop packages for this platform, in release/ (see Packaging)
npm test           # unit tests (Vitest)
npm run test:render  # Playwright: editing, rendering and an Electron save test
npm run lint
npm run format
```

The Electron spec in `test:render` launches the built app, so run `npm run build` first.

In `npm run dev`, the window reloads when it loses touch with the dev server, as after the computer sleeps, and open documents are lost. A built or packaged app has no dev server and doesn't reload. If the GPU drops the WebGL context (which sleep can also do), the views rebuild their lighting when it comes back.

The tests open example models that aren't in this repository: `duck.ldr` and `train.ldr` from the library's `models/` folder, and `pyramid4.ldr`, `pyramid50.ldr` and `studio_texmaps1.io` from the `models/` folder of [buildinginstructions.js](https://github.com/LasseD/buildinginstructions.js) (put them, or a link to that folder, in this project's `models/`; see `MODEL_DIRS` below). Some unit tests also read parts from the library. Tests whose files are missing are skipped.

Rendering needs a GPU. The Playwright tests use the installed Chrome (`channel: "chrome"`) with Metal through ANGLE, not Playwright's bundled headless shell.

## Packaging

[electron-builder](https://www.electron.build/) makes the desktop packages (`electron-builder.yml`), in `release/<version>/`:

- **Mac:** `npm run dist:mac` makes a DMG and a zip for Apple silicon and for Intel. They are signed ad hoc, not with a Developer ID, and not notarised, so macOS asks before the first launch (right-click the app and choose Open).
- **Windows:** `npm run dist:win` makes an installer (`.exe`) for x64 and Arm, unsigned.
- **Linux:** `npm run dist:linux` makes an AppImage and a `.tar.gz` for x64 and Arm.

Each is best built on its own platform: electron-builder's tools for the Windows installer and the AppImage don't run on Apple silicon without Rosetta. The **Package** workflow (`.github/workflows/package.yml`) builds all three on GitHub's runners when run from the Actions tab, and attaches the packages to the run.

The **Release** workflow (`.github/workflows/release.yml`) makes release builds for macOS, Windows and Linux:

1. Set the version in `package.json`, commit it, then tag that commit with the same version and push the tag: `git tag v0.2.0 && git push origin v0.2.0`. (Or run the workflow from the Actions tab, naming a tag already pushed.)
2. The workflow stops if the tag doesn't match `package.json`'s version. Otherwise it builds each platform on its own runner, typechecking first.
3. The DMGs and zips, the Windows installer, and the AppImages and `.tar.gz` archives go on a **draft** release for the tag, with notes made from the commits since the last release. A tag with a suffix, such as `v0.1.0-beta`, makes a pre-release. Check it, then publish it on GitHub. Running it again for the same tag replaces the packages.

Packaged builds leave **View > Reload** and **Toggle Developer Tools** out of the menu, as reloading would throw away the open documents without asking. Start the app with `BRICKED_DEVTOOLS=1` to get them back, to look into a problem.

The packages carry no LDraw library: on first launch BrickEd asks for the folder holding `complete.zip`. They include Rebrickable's data when `resources/rebrickable/all_downloads.zip` is there as they're built, so packages built from a clone, or by the workflow, go without it.

### Updates

Installed apps look for a newer release on GitHub (`src/main/updater.ts`, with `electron-updater`) a few seconds after they start and each day they stay open. **Check for Updates…** looks straight away: in the app menu on a Mac, in Help elsewhere. **Check for Updates Automatically**, beside it, turns the automatic checks off.

- **Finding one:** each release carries `latest*.yml` files, one per platform, which the release workflow uploads with the packages. They name the version and its files. A draft is invisible to the apps, so nothing is offered until a release is published. A beta, such as 0.1.0-beta, is offered newer betas and releases; a release is offered only releases.
- **Offering it:** a dialog names the new version, with **Later** and **Skip This Version**. A skipped version isn't offered again by itself, only when you check yourself.
- **Installing it:** the Windows installer and AppImages download it in the background, showing progress on the app's icon, then install on restart, either straight away or the next time BrickEd quits. A Mac app can only replace itself when it's signed with an Apple Developer ID, and BrickEd's builds are signed ad hoc, so on a Mac the dialog opens the release page instead. So does a Linux `.tar.gz` copy, which has nothing to install it with.
- **Settings:** both choices are kept in `settings.json`, as `checkForUpdates` and `skippedVersion`.
- **Trying it out:** `BRICKED_UPDATE_URL` points the app at another server that holds `latest*.yml` files, in development too. Tests never check: their windows are hidden.

## The LDraw library

The library is a folder holding LDraw's two downloads, as they are. There's no need to unzip them:

- [`complete.zip`](https://library.ldraw.org/library/updates/complete.zip), the official parts, primitives and `LDConfig.ldr`;
- [`ldrawunf.zip`](https://library.ldraw.org/library/unofficial/ldrawunf.zip), the unofficial parts (optional).

Parts are read straight out of the zips, as a model needs them. Official parts come before unofficial ones of the same name. To update the library, download the zips again over the old ones.

An unzipped library works too: a folder holding `LDConfig.ldr`, and `parts/` and `p/` (or `official/` and `unofficial/`), as other LDraw programs install it. When a folder has `complete.zip`, the zips are used and any unzipped folders beside them are ignored. Either kind of folder can also hold `models/` (example models) and `part-index.json` (see below).

For development, the simplest place is this project's `library/` folder (or a link to a folder elsewhere: `ln -s /path/to/ldraw library`); Git ignores it.

To choose the library, open **Settings** (⌘, or the settings button at the right of the toolbar) and go to the **Library** tab. Type a folder, or use **Browse…** in Electron, then **Use this library**. The folder is checked first. If it is a library, it is saved, and the parts, colours, thumbnails and the open model reload straight away; the model's unsaved changes and undo history are kept. In Electron, every open window switches together.

The Electron app and the dev servers (`dev`, `dev:web`) choose the library the same way, in this order:

1. `LDRAW_LIBRARY`, if set. It overrides the saved folder, which you can still change; the saved folder is used once the variable is unset.
2. The folder saved in Settings. It is stored in `settings.json` in the app's data folder (`~/Library/Application Support/bricked/` on macOS), which the app and the dev servers share.
3. This project's `library/` folder. The tests read the library from here too, or from `LDRAW_LIBRARY`.

If none of these is usable, the app still starts, and opens Settings so you can choose a folder. In the browser, the folder is on the computer running the dev server.

- **Example models** are listed from the library's `models/` folder, and in the browser also from the folders in `MODEL_DIRS` (separated by `:`; by default this project's `models/` folder, which Git ignores).
- **The part index** (`part-index.json`, the Parts panel's list): if it is missing, or older than either zip, it is built from the library on first use (about a second from the zips) and saved in the library folder, if the folder is writable.

Every part request goes to `/api/` on the page's own origin. That is the Vite middleware in dev, and the privileged `app://bricked/` protocol in the packaged app, which serves the renderer files too. The endpoints are:

- `ldraw/batch`: part files, many in one request;
- `ldconfig`;
- `models` and `model?id=`;
- `part-index`;
- `library`: which library is in use. POST `{ "path": "…" }` to change it.
- `rebrickable`: which Rebrickable data is in use (below). POST `{ "path": "…" }` to change it, or `{ "path": null }` for the shipped copy;
- `rebrickable/data`: its summary.

### Rebrickable's data

Which colours each part was made in, how many sets it was in and in which years, and BrickLink's numbers for LDraw's colours and parts, come from [Rebrickable's downloads](https://rebrickable.com/downloads/). A copy ships with BrickEd in `resources/rebrickable/all_downloads.zip`. That copy isn't in the Git repository: Rebrickable's data is theirs to hand out. To build from a clone, download the tables from Rebrickable's downloads page and zip them as that file (or choose them in Settings, below). Without it BrickEd works, but tooltips and the colour panel have no Rebrickable data. The app reads it as it starts: it streams the four tables it needs (`elements`, `inventory_parts`, `color_mappings`, `part_mappings`) and three more for sets (`inventories`, `sets`, `inventory_minifigs`) out of the zip (`src/main/rebrickable`), and keeps the summary, about 4 MB, as `rebrickable-summary.json` beside `settings.json`. That takes about a second and a half; after that, the summary is reused until the file changes.

- **Fresher data:** BrickEd never downloads it. Rebrickable asks that its downloads be fetched at most once a day, so updating is left to you. Download the files there, then in **Settings > Library > Rebrickable data** choose the zip, or a folder holding the CSV files (`.csv` or `.csv.gz`, as Rebrickable serves them). The four are needed; without the three set tables, tooltips leave out the sets. The file is read before it is used, so a wrong one leaves the data in use alone. The choice is saved as `rebrickablePath` in `settings.json`, and **Use the data shipped with BrickEd** goes back.
- **Matching LDraw:** Rebrickable's colour ids and part numbers are its own. Its `color_mappings` and `part_mappings` link them to LDraw's and BrickLink's. A part with no LDraw mapping has the same number in both, which is true of most parts.
- **Sets:** a part's sets are those whose inventory lists it, or lists a minifigure that has it. Each set counts once, whatever the colours or numbers; a set's year is Rebrickable's. Sets within sets (`inventory_sets`, such as value packs) aren't followed.

Three environment variables are for tests:

- `BRICKED_SETTINGS` names a settings file to use instead of the real one.
- In Electron, `BRICKED_USER_DATA` names a data folder for local storage and the window layout.
- `BRICKED_HIDDEN=1` keeps windows off screen, and lets windows and document tabs close without asking to save (unsaved changes are discarded), since nobody is there to answer.

The Electron specs set all three. So they never change your settings, never wait on the storage lock of a copy of the app you have open, and never put a dialog in front of you.

## Layout

```
src/main/       Electron main: windows, menus, file dialogs, recent files, settings, the app:// protocol
  library/      LibraryService (file lookup, batch, models, part index), and buildPartIndex
src/preload/    the typed window.bricked bridge (contextIsolation and sandbox on)
src/shared/     IPC contract shared by main, preload and renderer
src/core/       pure TypeScript, with no DOM, three or Vue
  ldraw/        the fast parser, colours (LDConfig with finishes), and matrices
  document/     the document model, writing, undo history, and flattening into placements
src/worker/     geometry worker: builds each part's geometry and stud kinds once, cached by name
src/render/     Viewer, PartBatch, materials, SSR, sky occlusion, studs and the studio environment,
                ModelView and AxisIndicator (each 3D view and its corner brick),
                plus GeometryClient (talks to the worker), SceneSync (document → viewer changes)
                and parts/ (library parts on their own: thumbnails and the part preview)
src/renderer/   the Vue 3 app: App.vue (dockview layout), layouts.ts (window layout and view presets), Pinia stores, Editor, panels, toolbar
build/          path aliases, the Vite plugin that serves /api/ in dev, and devPaths (where development and the tests find the library and models)
tests/          Vitest: core/ (Node) and render/ (SceneSync with fakes)
e2e/            Playwright specs
```

`core/` and `render/` don't import Vue. The `Editor` class (`src/renderer/editor/Editor.ts`) is framework-free too: the stores wrap it, and the panels call the stores.

### How an edit reaches the screen

1. An edit becomes an operation (`UpdateRefs`, `InsertRefs` or `RemoveRefs`) applied through `History`, so it can be undone.
2. `SceneSync.sync()` (coalesced) flattens the document into placements keyed by ref-id path, and asks the worker for any parts it doesn't have yet.
3. It diffs the new placements against the last ones, and passes only the changes to `viewer.syncParts`.

Moving one brick rewrites one instance. Moving all 42,925 copies in pyramid50 takes about 220 ms.

The realistic style's lighting keeps up with an edit in the same frame. Only the parts of it near the change are worked out again: the sky probes and bounced light within 120 LDU of the cells that changed, and only those cells of the brick-grid volume are sent to the GPU. The whole is worked out again once edits pause for 400 ms, and before a picture is saved. When a part is moved past the volume's edge, the new volume leaves room on that side, so a drag outwards doesn't make a new one at every step. A nudge in the train model went from 360–570 ms to 40–60 ms. While motors run, panels that show only counts and colours aren't redrawn, as moving parts changes neither.

The worker draws a part's curves as round as it can: wherever a curve primitive (a cylinder, disc, edge or ring of a circle) has a radius of 6 LDU or more, as a pin hole or a beam's rounded end does, it uses the library's 48-segment version (`p/48/`) in place of the usual 16, so the outlines look round rather than made of segments. Smaller curves keep 16, where the difference doesn't show, and distant copies use the 8-segment Fast-Draw versions (`p/8/`). Studs keep the library's own, as there can be tens of thousands of them. In the train model this takes the parts' geometry from 50k to 95k triangles, with no change in frame time (`hiResName` in `src/worker/geometry.ts`).

### Files are written back unchanged

Every line of a file is kept. A line that hasn't been edited is written back with its original text, line ending and MPD header, so opening and saving a file changes only the lines you edited. The tests check this byte for byte on every example model.

## Toolbar and menus

The toolbar, left to right (each button's tooltip names its key):

- **File:** New, Open, Save.
- **History:** Undo, Redo.
- **Clipboard:** Cut, Copy, Paste.
- **Selection:** Turn (R), Tilt (T), Raise (PgUp), Lower (PgDn), Snap to grid (G), Delete. ⇧-click Turn or Tilt to go the other way. These are disabled when nothing is selected.
- **Grid:** Stud, Plate or LDU (keys 1, 2, 3), snapping on or off (the magnet), and the grid settings (the arrow beside it).
- **View:** Frame (F), the layout presets, and Add 3D view.
- **Renderer:** Editor or Realistic.
- Settings.

The toolbar, the menus and the panels act on the document in front (see below).

Example models are in **File > Open Example**, grouped by folder. They open untitled, so Save asks where to save. In Electron that's the native menu, rebuilt when the library changes. In the browser, File, Edit and View menus sit at the left of the toolbar, with the same items. There ⌘O/Ctrl+O, ⌘S, ⇧⌘S, ⌘Z, ⇧⌘Z, ⌘A, ⇧⌘A and ⌘I work too; ⌘N belongs to the browser. ⌘Y/Ctrl+Y redoes in both the browser and Electron. View keys follow the Shift key, not the letter's case, so Caps Lock doesn't turn R into ⇧R. **Help > Keyboard and Mouse** lists every key and mouse action on each platform.

### Right-click menus

Right-clicking, or ⌃-clicking on a Mac, opens a menu of what can be done to the thing under the pointer. The menu is the same in Electron and the browser. Use the arrow keys and Enter to choose an item. Esc, a click elsewhere, or scrolling closes it. While it is open, moving the pointer doesn't move the view behind it.

- **A 3D view:** right-clicking a part selects it, unless it is already selected; on empty space the selection stays. A right-drag, or a ⌃-drag, still pans and opens no menu. The menu has the selection's commands:
  - Edit Submodel, when the selection is one submodel copy;
  - Cut, Copy, Paste (where you right-clicked) and Delete;
  - Hide, Hide Others and Show All;
  - Frame, Select Same Colour, Select Same Part, and Select All or Select None;
  - Move to New Submodel and Inline Submodel, or New Submodel when nothing is selected;
  - moving the selection to this, the previous or the next step;
  - Stop Editing Submodel;
  - last, Move to Top of Step and Move to Bottom of Step, which move the selection, in its order, to either end of its step. They are enabled only when the selected parts are all in one step.
- **A Model Tree row:** right-clicking selects the row, as a click does, unless it is already selected, so the menu acts on the whole selection. The menu has the commands above, with Show in place of Hide for a hidden row. After them, a submodel row adds Edit, Rename, Add a Copy, and Delete with its copies, and a row in a later step adds Show Up to Step N. Move to Top of Step and Move to Bottom of Step come last, as in a view's menu.
- **A step header:** show up to it, or all steps; fold or unfold it, or all of them; insert a step before or after it; remove it (its parts join the step before); delete it with its parts; move the selected parts into it.
- **An unused submodel:** Rename, Add a Copy, Delete.
- **The tree's empty space:** New Submodel, Paste, Select All, and fold or unfold all steps.
- **A colour:** use it for new parts only, recolour the selection only, select the parts in that colour, or copy its code.
- **A part in the Parts panel:** Add to Model, Show in Part Panel, or Copy Part Number.
- **A Parts List row:** Select These Parts, Show in Part Panel, or Copy Part Number.
- **A document tab:** Save, Save As, Close, Close Others, or New Document.

### Help and About

**Help** (F1, or the Help menu) has three tabs:

- **Getting Started:** the basics, from opening a model to exporting it.
- **Keyboard and Mouse:** every key and mouse action, for this platform or the other (Mac, or Windows and Linux), with a search box. The list is `src/renderer/shortcuts.ts`.
- **About:** the version, platform, Electron and Chromium versions, three.js revision and the LDraw library in use, with **Copy Details** for bug reports, then the credits (Claude among them) and trademark notices.

About is in the app menu on a Mac, and at the end of the Help menu elsewhere. In the browser, the menu bar has the same Help menu. Links open in the browser, not in the app's window.

### The app icon

The icon is a 2×2 brick in isometric view, held in the teal selection corners the editor uses, on the app's dark panel colour. `build/icon/makeIcon.ts` draws it from LDraw sizes and writes `resources/icon.svg`, `icon.png` (1024 px), `icon.icns` (macOS, made with `iconutil`, so only on a Mac) and `icon.ico` (16 to 256 px), plus `src/renderer/public/icon.svg` for the page's favicon. To change it, edit the script and run `node build/icon/makeIcon.ts`. Windows and Linux windows use `icon.png`. On a Mac in development, the dock shows it too; a packaged app takes `icon.icns` from its bundle once packaging is set up.

## Documents

Each open document has a tab at the top of the middle of the window, with ● when it has unsaved changes. **New** (and the **+** after the tabs) opens a new tab. **Open** and **Open Example** use the tab in front if it is an untouched new document, and otherwise open a new tab. **File > Close** (⌘W / Ctrl+W in Electron; ⇧⌘W closes the window) or a tab's **×** closes it, asking first about unsaved changes: Save, Don't Save or Cancel (in the browser, OK discards). Closing the last tab leaves a new, empty document. Closing the window asks once about every document with unsaved changes, and **Save All** saves each in turn.

The toolbar, menus, Model Tree, Properties, Info panel and Parts panel follow the document in front. Each document has its own undo history, selection, submodel context and views; documents behind keep theirs as they were. Copy and paste work between documents, submodel files included. Every document's views draw with the window's one WebGL renderer (`src/render/RenderHub.ts`), since a page gets only a few WebGL contexts.

## 3D views and layouts

A document's 3D views share its tab, in a grid with no tabs of their own. The toolbar's layout buttons (and the View menu) arrange the views of the document in front by a preset:

- **Single view:** one 3D view.
- **Top and side views:** the 3D view, with a **Top** view and a **Side** view beside it.

Every view is a full 3D view that you can turn, pan and zoom; Top and Side only start looking from above and from the right. Every view starts in perspective (see below).

Each view's name sits in its top-left corner, and is the handle to move it by. Drag the name onto another view: near one of its edges, the view goes beside it on that side (taking half its room); onto its middle, the two swap places and sizes. A highlight shows where it will go, and Esc cancels. The edges between views resize them. The **⋯** beside the name (shown on hover) has **Split right** and **Split below** (a new view beside this one), **Look from** 3D, Top, Front or Side, and **Close view** (not for the last view). **Add 3D view** adds a view next to the active one.

Each document keeps its own preset and its own arrangement of each preset, so switching back finds it as you left it. The last arrangement left is also remembered for the preset, and a new document starts with the last preset chosen, arranged so. **View > Panels** lists the tool panels (Parts, Part, Colours, Model Tree, Properties, Info, Render, Parts List), with a tick by the open ones. Choosing one closed from its tab's × puts it back beside its usual neighbours, or at the side of the documents where it started if they are closed too; choosing an open one closes it. **View > Reset Layout** puts the window's panels back as they started, and the document's views back as its preset starts. Switching presets frames the model in every view.

The window's other panels (Parts, Part, Colours, Model Tree, Properties, Info, Render) dock around the documents as before, and can be moved, resized and closed. The documents area itself has no dockview tab, and panels can't be dropped into it.

The last view you clicked is the active one, with a thin blue outline when there are several. Keys, **F** (frame), double-click centring, and double-clicking a part in the Parts panel act on it.

Each view has an axis indicator in its top-right corner: a red 2x4 brick turned as the view is, with its sides labelled (Top, Front, Right…). When you look straight along an axis, the side facing you is labelled in the corner, and the side behind the brick is left out. Click a label to turn the view to look from that side. **Settings > Rendering > Axis indicator** shows the LDraw axes (X, Y, Z; LDraw's +Y points down) instead, or hides it.

All views draw with one WebGL renderer, each with its own camera and screen-space effects (`src/render/ModelView.ts`). A view draws only after its camera or the model changes, and for about a second afterwards while the reflections settle. Its own canvas keeps the picture in between, so when nothing moves nothing is drawn, however many views are open. Only the view you're turning draws while you orbit. Any change to what's drawn goes through `Viewer.invalidate()`, so a new setter that changes the picture must call it (or `resetHistory()`). The Info panel's frame time is measured only while drawing, and says "idle" otherwise. A resized view is redrawn straight away, in the resize callback: resizing a canvas clears it, and waiting for the next frame would show it black for a frame.

### Orthographic views

**O** (or **View > Orthographic**, **Orthographic** in a view's **⋯** menu, or **Projection** in the Render panel) switches the active view between perspective and orthographic. An orthographic view has no perspective: parallel edges stay parallel and a part is the same size near or far, which makes lining parts up easier. Switching keeps what's in view. Zooming an orthographic view changes how much it shows rather than moving the camera in. Depth of field is off in orthographic views (there is no lens); reflections, AO and the stud level of detail work as in perspective.

Each view has both cameras (`ModelView.perspectiveCamera` and `orthographicCamera`; `camera` is the one in use), and the setting is kept in the view's arrangement. An orthographic camera's distance doesn't change the picture, so the Viewer keeps it behind the whole model (`keepInFront`), or its near plane would cut through it. Shaders that need the view direction or a size on screen use the projection rather than assuming perspective: three's `isOrthographic` in the part materials, and `viewDir` and `depthScale` in `ScreenSpaceReflections.ts`.

## Keys (in the active view)

| Key                  | Action                                                                                        |
| -------------------- | --------------------------------------------------------------------------------------------- |
| click; ⇧- or ⌘-click | select; add to or remove from the selection                                                   |
| ⇧-drag               | box select (see below); ⌥, ⌃ or ⌘ too: take out of the selection                              |
| drag; right-drag     | orbit; pan                                                                                    |
| drag a selected part | move the selection (onto studs; else level, or up and down in level views); ⌥: not onto studs |
| double-click         | a submodel: edit it; a part: orbit around that point                                          |
| double-click outside | stop editing the submodel (one level out)                                                     |
| ← → ↑ ↓              | move along the model axis nearest the screen direction                                        |
| PgUp / PgDn          | move up / down                                                                                |
| R / ⇧R               | turn about the vertical                                                                       |
| T / ⇧T               | tilt                                                                                          |
| G                    | snap to grid                                                                                  |
| H / ⇧H / ⌥H          | hide the selection / hide everything else / show all                                          |
| 1 / 2 / 3            | large, medium or small grid                                                                   |
| Del, Backspace       | delete                                                                                        |
| Esc                  | select none; again, stop editing the submodel                                                 |
| F / ⇧F               | frame the model / the selection in the active view                                            |
| P / ⇧P               | pick a point to turn about / clear it                                                         |
| O                    | switch the view between perspective and orthographic                                          |
| ⌥← / ⌥→              | the step before / after (see Steps)                                                           |

### The pivot

What the selection turns about (R, T, the gizmo's rings and the Properties panel's Turn by) is set from the toolbar, by the arrow beside the crosshair:

- **Automatic:** one part turns about its own origin, several about their centre (as before).
- **Centre of the selection:** the middle of its bounds, even for one part.
- **Origin of the first part:** the origin of the part selected first.

**P** (or the crosshair, or Edit > Pick Pivot Point) picks a point instead: the next click on the model sets it (snapped to the grid's lattice while snapping is on; the click selects nothing, and Esc gives up). The gizmo moves there, and turns go about it until **⇧P** clears it, which makes hinges easy. A picked point moves with the selection, and is dropped on entering or leaving a submodel. The setting is kept for next time; a picked point belongs to its document.

**⇧F** (View > Frame Selection) frames the selection in the active view, and orbits about it.

### The grid

The grid says how far a move goes across and up or down, and how far a turn goes. The presets (the toolbar's Stud, Plate and LDU, or keys 1, 2 and 3) set all three:

| Grid   | Across | Up/down | Turn | Snap (across / up-down) |
| ------ | ------ | ------- | ---- | ----------------------- |
| Large  | 20 LDU | 24 LDU  | 90°  | 10 / 8                  |
| Medium | 10 LDU | 8 LDU   | 45°  | 10 / 8                  |
| Small  | 1 LDU  | 1 LDU   | 15°  | 1 / 1                   |

The arrow beside the magnet opens the **grid settings**, to set each on its own (the lists follow LeoCAD's): across from 1 LDU to 8 studs, up and down from 1 LDU to 8 bricks, and turns from 1° to 180°. When the steps match no preset, no preset button is lit.

- Arrow keys, PgUp/PgDn, R and T, the toolbar's moves and the Properties panel's ↑ ↓ always step by the grid.
- **Snapping** (the magnet) decides whether the gizmo, new parts and pastes keep to it. Turned off, the gizmo moves in tenths of an LDU and turns in tenths of a degree, and new and pasted parts land where they are put.
- **Collision detection** (a checkbox in the grid settings, off by default) stops parts going into each other: see [Collision detection](#collision-detection).
- **Onto studs** (a checkbox in the grid settings, on by default) puts new, pasted and dragged parts on the studs under the pointer: see [Stud snapping](#stud-snapping). It works with the magnet off too.
- **G** (snap to grid) rounds positions to the snap lattice in the table: half a stud across for steps of whole half-studs, and a plate up and down for steps of whole plates, since parts' origins sit on that lattice; otherwise the step itself.

The grid is one setting for every document, kept for next time.

### Box select

⇧-drag in a view draws a box, and adds to the selection:

- **Rightwards** (a solid outline): the parts wholly inside it.
- **Leftwards** (dashed): every part it touches.
- Hold **⌥** (Alt) as well, or **⌘** / **Ctrl**, to take them out of the selection instead; the outline turns red. Ctrl is there for Linux, where the window manager usually takes Alt-drag to move windows.
- A submodel counts as one thing: wholly inside when all of its parts are, touching when any is. In a submodel being edited, only its own parts can be taken.
- Parts hidden behind others are taken too: the box goes all the way through the model. Esc while dragging cancels.

A part is judged by its bounds on screen (`Viewer.groupsInBox`). ⇧-drag used to pan, which right-drag still does.

### Hide and show

**H** hides the selection, **⇧H** hides everything else in the model or submodel being edited, and **⌥H** shows everything again; they are in the View menu too. Each row of the Model Tree has an eye (on hover, and always on hidden rows) to hide or show that part or submodel on its own, and an **×** beside it (on hover) that deletes it: one undo step. A row inside a submodel is deleted from the submodel's file, so from every copy of it (the button's tooltip says so). Hidden rows are dimmed, and rows inside a hidden submodel can't be shown on their own.

Hidden parts aren't drawn, and can't be clicked, boxed or framed: clicking where one was picks what is behind it. Hiding deselects. A note in the corner of each view says how many things are hidden, with **Show all**. Hiding is a view state, like the selection: it isn't saved in the file and isn't an undo step, and each document has its own. Hidden copies are left out of the scene by `SceneSync.hidden`, so hiding and showing cost the same as an edit.

### Selecting by colour or part

**Edit > Invert Selection** (⌘I / Ctrl+I) selects what isn't selected in the model or submodel being edited, and deselects what is. Invert, Select All and the Select Same commands leave hidden parts out.

**Edit > Select Same Colour**, **Select Same Part** and **Select Same Part and Colour** select every part that matches the selection: in its colour, copies of its part in any colour, or copies of its part in its colour. With several colours or parts selected, any of them matches. They look in the model or submodel being edited, where a submodel counts as one part (its file). The Properties panel has the same three as links under the part's name.

### The transform gizmo

When parts are selected, arrows and rings appear on them, drawn on top of the model and the same size on screen in every view. Drag an arrow to move the selection along that axis, or a ring to turn it about that axis:

- Moves go in whole grid steps: a stud (or half a stud) across, a brick or plate up and down, judged in the first selected part's own frame as the arrow keys are. With snapping on, the first move also puts the first selected part on the grid's lattice (half a stud across, a plate up and down, as **G** does), so a part that was off the grid comes onto it rather than staying off it by the same amount. Turns go in the grid's angle (90°, 45° or 15°).
- One part turns about its own position; several turn about their centre, as R and T do.
- In a submodel, the arrows and rings follow the submodel's own axes.
- The selection moves as you drag. Releasing keeps it as one undo step; Esc during the drag puts it back.
- A press on the gizmo that doesn't move is an ordinary click, so double-clicking a submodel still enters it even when the first click brought up the gizmo under the pointer.

The gizmo is `src/render/TransformGizmo.ts`. The Viewer turns drags into distances or angles (`GizmoDrag`), and the Editor snaps them and previews the edit on the document, recording it with `History.record` when released.

### Dragging parts

Press on a selected part and drag to move the selection. Dragging anywhere else (an unselected part, or empty space) still orbits the view, so turning a crowded model stays easy: click a part to select it, then drag it.

- Over another part's studs, the part you grabbed goes onto them, and the rest of the selection comes with it: see [Stud snapping](#stud-snapping). Hold **⌥** (Alt) to slide instead.
- Elsewhere the selection slides on a plane through the point you grabbed: level with the ground, so it keeps its height. When the view looks nearly level (within about 20°, as Front and Side do), a level plane would be seen edge on, so it slides on the upright plane facing the view instead, and goes up and down.
- Sliding, it moves in whole grid steps (across and up-and-down, as the gizmo does), or freely with snapping off. In a submodel, the planes follow the submodel's own axes.
- Releasing keeps it as one undo step; Esc during the drag puts it back. A press that doesn't move is an ordinary click.

The Viewer follows the drag (`startPartDrag`, sharing `followDrag` with the gizmo) and hands rays to the Editor (`PartDragListener`), which intersects the plane, snaps, and previews the edit like a gizmo drag.

### Stud snapping

New parts (dropped or double-clicked in the Parts panel), pasted parts and dragged parts go onto the studs of the part under the pointer, as real bricks join:

- **Where:** the part's underside goes on the stud nearest the pointer, and the part moves a whole stud at a time as the pointer moves. A new or pasted part keeps the middle of its underside nearest the pointer; a dragged part keeps the point you grabbed.
- **Turned:** the part stands along the stud, so studs on the side of a part (SNOT bricks, headlight bricks) take parts sideways. Of the four quarter turns about the stud, it keeps the one closest to how it was turned. On a part turned 30°, it turns with it.
- **Groups:** a dragged or pasted selection moves as one, by the part grabbed (when dragging) or one of the parts at its bottom (when pasting).
- **When not:** over a part with no studs near the pointer (a tile, the side of a tall part), or over empty space, parts are placed as before: on the grid, standing on the part's top or on the ground. **⌥** while dragging, or turning off **Onto studs** in the grid settings, does the same.

How it works (`src/core/ldraw/studSnap.ts`):

- **Studs:** the studs are the stud primitives each part is drawn with that a brick goes on: ordinary, open, side (stud2a, studa), round-part and patterned studs, and those with a hole at their edge (a window or door frame's end studs), but not the tubes underneath, nor Duplo, Quatro or Scala studs (`isSnapStud`). Duplo's studs are kept apart (`isDuploStud`): a Duplo part goes onto them by an underside lattice a Duplo stud (40 LDU) apart, and onto ordinary studs as Duplo does, over four of them. The geometry worker records them wherever they are in the part's subfiles (`PartGeometryData.connectors`, read by `Viewer.partStuds`). Each stud's transform says where it stands and which way it points.
- **Sockets:** parts don't record where their underside takes studs, so it is a lattice one stud apart over the part's footprint, at its bottom, in line with its own studs (or, without any, with its bounds). That is right for bricks, plates, tiles and slopes. A part narrower than a stud gets one socket in the middle. Where a part has tubes underneath (the anti-stud primitives, stud3.dat, stud4.dat and their kin), the lattice is at the tubes' open ends instead, so a plate with a towball, a ladder or a bar below it, an inverted dish or a train base sits on the studs by its tubes, with the rest hanging past them.
- **Choosing:** for each stud of the part under the pointer, the socket that puts the grabbed point nearest the pointer is found directly on the lattice, and the best stud wins. The pointer has to be within about a stud and a half of one of that part's studs.
- **Collisions:** with [collision detection](#collision-detection) on, studs whose place is taken are passed over for the nearest free ones (within 3 studs of the pointer).

### Collision detection

With **Collision detection** on (in the grid settings; off by default, and kept for next time), parts don't go into each other:

- **Keys and the toolbar** (arrow keys, PgUp/PgDn, R and T): a move or turn into another part doesn't happen, and a notice says so for a few seconds.
- **Dragging** the gizmo or a part: the selection stays where it last fitted until the pointer reaches somewhere it fits again. Stud snapping takes the nearest free studs.
- **New and pasted parts** that would land in something go up a grid step at a time until they are clear.
- **What counts:** parts may touch, and be up to about 1 LDU into each other. Studs going into the part above don't count, and nor do joints: Technic pins and axles and their holes, clips, hinges and ball joints. Pins and axles on their own never collide. Parts hidden with H don't count. Parts that the moving ones are already in (overlaps the model came with) don't stop them moving.
- **Not checked:** the Properties panel's exact values and Snap to Grid, which do what they are told.

How it works (`src/core/ldraw/collision.ts`):

- **Shapes** (`src/worker/collisionShape.ts`): each part's shape is a set of boxes following its surface, built in the geometry worker from the part's triangles. The worker marks every 2 LDU cell, lined up with the part's origin, that a triangle passes through, then merges the marked cells into boxes (about 80 a part; 647 for a train wheel). Studs and joint primitives are left out. Before marking, each triangle is moved a hundredth of an LDU into the part's material, so two parts whose faces meet on a cell boundary, as stacked or side-by-side bricks do, never share a cell. Building the shapes adds under 1 ms a part to the worker, once per part.
- **Testing:** the boxes are turned and placed with the part. Each part's overall box is tested first; the parts that stay put are kept in a spatial grid. Only where overall boxes meet are their boxes tested, with the separating axis test, about 0.5 LDU in from each side. On pyramid50's 42,925 bricks (600,000 boxes), a test takes about 20 µs. Gathering the parts takes about 45 ms, once per drag or key press.
- **What it allows:** parts go into an arch's opening, the empty corner of a corner plate, the space in front of a slope, and the underside of a brick, as far as its tubes and walls let them.
- **A guide, not a proof:** the shapes are in 2 LDU steps, so slopes and round parts are up to a cell bigger than they are. Joints that work in plastic by friction or flex, but that aren't one of the joint primitives, count as colliding; turn collision detection off for those. Only the surface counts: a part entirely inside another's closed hollow wouldn't be noticed.

A gizmo arrow seen nearly end on (within about 14°) and a ring seen nearly edge on (within about 7°) are hidden and can't be grabbed: in a Front view, say, the front-to-back arrow would sit on the part's centre, where a drag would jump about.

### The Properties panel

**Properties** (under the Model Tree) shows the selection's exact values, and changes them:

- **Part** and **Colour.** Choose a colour from the list to recolour the selection; with several colours selected it says Mixed.
- **Position** (LDU, as in the file): one part's origin. With several parts selected it is their **Centre**, and changing it moves them all together.
- **Rotation** (degrees about X, then Y, then Z): one part's own rotation; setting it keeps the part where it is. With several parts it becomes **Turn by**: type an angle and press Enter to turn them about their centre.
- Enter or leaving a field applies it, and Esc puts it back. ↑ and ↓ step by the grid at once (⇧ for ten steps): a stud across, a brick or plate up and down, or the grid's angle.
- Each change is one undo step. In a submodel, the values are in its own space, and the panel says so.
- LDraw's Y points down, so up is negative.

Inside a field, ⌘Z undoes the typing; elsewhere, the model.

### Copy and paste

Cut, Copy and Paste (⌘X, ⌘C, ⌘V, the Edit menu, or the toolbar) work on the selected parts:

- The clipboard holds plain LDraw reference lines, so you can paste between windows, into a text editor, or from another LDraw tool.
- Pasting with the keyboard while the pointer is over a 3D view drops the parts where it points: onto the studs under it ([Stud snapping](#stud-snapping)), else standing on the part under it or on the ground. Their layout is kept, and they move by whole grid steps.
- Pasting from the toolbar or a menu stacks them on top of where they were copied from.
- Pasted parts are selected, and a paste is one undo step, as is a cut.
- Pasting goes into the submodel being edited. A submodel is never pasted into itself (or into one of its own parts).
- In a text field, the shortcuts copy and paste text as usual.
- A copied submodel takes its file along, and the files of the submodels inside it, as MPD sections after the reference lines. When you paste it, each file is handled like this:
  - If the document has no file by that name, the file is added.
  - If the document has a file by that name, it's used as it is when the copy came from this document (edits made since copying included) or when the two files are the same.
  - Otherwise the copy is added under a new name, for example `Engine (2).ldr`, and the pasted parts point at it. Your document's own file is never replaced.

  A plain `.ldr` that gains submodels is saved as an MPD. Undoing the paste removes the files again.

### Editing inside submodels

Clicking a part of a submodel selects the whole submodel. To change what's inside it, double-click it. That submodel becomes the context for editing:

- Everything else is drawn faded, and a teal box marks the copy you're in.
- A breadcrumb at the top left of each view shows where you are, for example `train › Engine › Train Roof`.
- Clicks select the submodel's own parts. Moving, turning, snapping, deleting, recolouring and adding parts all apply to the submodel's file.
- Arrow keys and turns use the submodel's own axis nearest to the screen or model direction. New parts are placed in its own space.

This works recursively: double-click a submodel inside it to go a level deeper. To come back out, any of these work:

- Double-click outside the context, or on empty space, to go up one level; the submodel you left stays selected.
- Press Esc with nothing selected.
- Click a breadcrumb, or **Done**.

The model tree follows the context. Rows of the submodel being edited are the selectable ones. Clicking a row inside another submodel switches to that submodel, and double-clicking a submodel row enters it.

The Model Tree is the model as a tree: the main model's parts, with each submodel copy expandable (▸) to show its own steps and parts, at any depth. It draws only the rows in sight, so it lists models of any size quickly (pyramid50, with more than 5,000 parts, included). When the model has more than one step, every file's steps have header rows, numbered across the whole model in build order (see [Steps](#steps)): click one to show the model up to it, editing the file it is a step of (click the shown step's header to show them all). Steps start folded, showing only their headers (each says how many parts the step adds): the arrow on a header unfolds it, as a submodel's arrow opens it, and the two buttons by the item count unfold or fold every step. The step shown, the steps on the way to the submodel being edited, and the step of a part selected in a view unfold by themselves. Rows of later steps are dimmed; clicking one shows its step. The **×** on a step header (on hover) deletes the step and its parts, as one undo step; a step of a submodel is deleted from its file, so from every copy. Drag rows of the file being edited to reorder them: above or below another row, or onto a step header to move them to the start of that step. Dropped on the middle of a submodel's row, on any row inside a submodel, or on an unused submodel's row, they move into that submodel's file, at the end of its last step, keeping their place and colour in the model. Dropped on a step header inside a submodel, they go at the end of that step. Hidden submodels and steps not shown take drops too. A move that would put a submodel inside itself is refused, and says so. Dragging a selected row moves the whole selection, in its order. Each drag is one undo step. Submodel rows also manage their submodel (see below), and submodels the model doesn't use are listed after the tree, under **Unused submodels**.

Editing a submodel edits its file, so every copy of it changes, as in any LDraw editor. Undo works across contexts, and leaving or entering a submodel isn't an undo step. The logic is in `src/core/document/context.ts`.

To add a part, drag it from the Parts panel into the viewport, or double-click it. It goes onto the studs under the cursor ([Stud snapping](#stud-snapping)), else on the part under the cursor, or on the ground. Clicking a colour in the Colours panel recolours the selection, and becomes the colour for new parts. Selecting parts of one colour makes it the current colour, so the panel shows what is selected; with several colours selected, each is marked with a dot. The panel's first section, **In this model**, has the colours the model uses (every copy, as drawn), most used first. Hovering any square shows its colour's name and code in a tooltip (and, in **In this model**, how many parts have it). The panel no longer shows the current colour above the squares: it is the square with the outline.

**Colours a part was never made in** carry a no-entry sign (⊘), from [Rebrickable's data](#rebrickables-data). The part is the selection's when its parts are all the same part. With nothing selected, it is the part picked in the Parts panel. A line above the squares names the part, and the tooltip says "never made in this colour". The colours can still be used, since LDraw models may be any colour. With several different parts selected, or a part Rebrickable doesn't know, nothing is marked.

### Making and managing submodels

The **Model** menu, and the buttons at the top of the Model Tree (**New submodel**, **From selection**, **Inline**), make and change submodels. Each command is one undo step.

- **Move Selection to New Submodel** (⌘G / Ctrl+G) moves the selected parts into a new submodel, and puts one copy of it where the first of them was (so in its step), selected. The submodel's origin is the selection's centre on the grid's lattice, and it isn't turned, so it turns about its middle. Nothing moves on screen.
- **Inline Submodel** (⇧⌘G) replaces each selected submodel copy with its parts, placed and coloured as the copy was (colour 16 takes the copy's colour), selected. The submodel's file stays, as other copies may use it.
- **New Submodel** adds an empty one at the origin of the file being edited, and enters it, so parts added next go into it.

New submodels are called "Submodel", "Submodel 2"…; rename them in the Model Tree. A submodel row says how many copies use it (when there are several), and the copy being edited is marked. Double-click it to edit it in place; hover it for its tools:

- **Rename**: renames its file, its `0 FILE` and `0 Name:` lines, and every reference to it. A name another file has is refused, and ".ldr" is added if no extension is given.
- **Add a copy**: adds a copy to the file being edited, as pasting one does.
- **Delete**: removes it, and every copy of it.

`core/document/submodels.ts` has the operations that change files (`RenameFile`, `MoveFile`, `RemoveFile`); the Editor combines them with `InsertFiles`, `InsertRefs` and `RemoveRefs` in a `Compound`, so undo and redo stay exact.

### Steps

The bar under the views shows the building steps of the whole model, in build order, as building instructions (LPub, Studio) number them: each file's steps in turn, with a submodel's own steps built just before the step that first places it, depth first. A submodel is built once, in its first copy, which is drawn in place as it is built; later copies arrive whole in the step that places them. duck.ldr, for example, has 21 steps: the main model's first 8, the Leg's 5 (the Leg is inside the Mechanism), the Mechanism's 7, and the main model's last, which places the Mechanism. `core/document/buildOrder.ts` works this out.

Showing a step edits the file it is a step of, in the copy being built: stepping into a submodel's steps enters it (the breadcrumb and the bar say which, "Step 11 of 21 · Leg 3/5"), and stepping out leaves it. Entering a submodel with a step shown shows its first step from there on (or its last, if it was built earlier); leaving one shows the step that places it.

Steps are numbered 1 to the last through the whole model. The **1.1** button in the step bar (or **Steps > Number Submodel Steps 1.1, 1.2…**) numbers them in dot notation instead: the main model's steps 1, 2, 3…, and a submodel's under the step that places it, at any depth (duck's Leg is built in steps 9.1.1 to 9.1.5, inside the Mechanism's step 9.1). The bar then gives both ("Step 9.1.3 (11 of 21)"), and the Model Tree's headers use it too. The setting is kept. Only the numbering changes: the file is the same.

A `0 STEP` or `0 ROTSTEP` line ends a step, so a file's steps are the runs of parts between them; a file that ends with `0 STEP`, as most do, has no empty step after it.

- **All** shows every step. The arrows, the slider, ⌥← and ⌥→, and the **Steps** menu show the model up to one step instead: later steps' parts aren't drawn, and earlier ones are faded (the blend button at the right, or **Steps > Fade Earlier Steps**, turns fading off; the setting is kept). From All, ⌥→ shows the last step and ⌥← the one before it.
- New and pasted parts go into the step shown (or the file's last step, with All), before the line that ends it.
- **+** inserts an empty step after the one shown, in the same file, and shows it; **Steps > Insert Step Before** puts one before it. **−** removes the step shown: its parts join the step before (step 1's join step 2).
- **Move selection here** moves the selected parts into the step shown. **Steps > Move Selection to Previous Step** and **to Next Step** move each part one step from its own; moving past the step shown shows that step, so the parts stay in view.
- The Properties panel says which step the selection is in.

Parts in later steps aren't drawn, so they can't be clicked, box-selected or selected with Select All, as hidden parts can't. Every step edit is one undo step. Steps are read from the file's lines each time (`core/document/steps.ts`), and rearranging them is a `ReorderLines` operation, which finds references by id, so undo and redo stay exact whatever was redone before them.

## Parts list

The **Parts List** panel (a tab beside Info and Render) counts the parts of the document in front by part and colour: of the **whole model**, **this submodel** (the copy being edited), the **selection**, or **this step** (the step shown; empty with All). It counts drawn copies, so a submodel used twice counts its parts twice, parts take the colour they inherit, and hidden parts count. Clicking a row selects those parts in the model or submodel being edited (parts only inside submodels select nothing there).

**Export CSV…** and **BrickLink Wanted List…** (also **File > Export Parts List**, which exports the whole model) save the list shown:

- **CSV:** part number, description, LDraw colour code and name, and quantity, one row per part and colour.
- **BrickLink Wanted List:** XML to paste into BrickLink's Wanted List upload.
  - **Part numbers:** BrickLink's own, from Rebrickable's data (see [Rebrickable's data](#rebrickables-data)), where they differ from LDraw's. This mostly affects printed and patterned parts. Other parts keep their LDraw numbers, which match.
  - **Colours:** BrickLink's own, from Rebrickable's data, which matches 147 of LDraw's colours. When one LDraw colour is claimed by two of Rebrickable's, the one with the same number wins (178 is Flat Dark Gold, not Two-tone Gold).
  - **Without the data:** the export waits for Rebrickable's data if it is still being read. If it can't be read, the export stops and says so, since it has no other source of BrickLink numbers.
  - **Colours with no match:** they are exported without a colour, for BrickLink to ask about, and the panel names them.

The list is a fold over the scene's flattened placements (`core/document/partsList.ts`), so it's always the model as drawn.

## Image export

**File > Export Image…** (⇧⌘E / Ctrl+Shift+E) saves a PNG of the active view, as it shows the model but without the selection, the gizmo or the axis indicator: in the renderer style chosen, with hidden parts left out and earlier steps faded as shown.

- The size starts at twice the view's (in device pixels). With **Keep the view's shape**, changing the width changes the height to match; buttons set the view's size, twice it, 1920 × 1080, 3840 × 2160 or 2048 × 2048. The view's vertical framing is kept, so a wider picture shows more at the sides.
- Up to 8,192 pixels on a side (less if the GPU allows less) and 36 million pixels in all. A 4K picture takes about a second and a half in the realistic style: each is drawn for 40 frames so its reflections settle.
- **Transparent background** leaves the background out. The ground's shadow stays, partly transparent, as do antialiased edges and transparent parts. The picture is drawn twice, on black and on grey, and each pixel's alpha is how much the two differ (`render/imageAlpha.ts`); the setting is kept.

## 3D export

**File > Export 3D Model** saves the model as drawn, every copy of every part in its colour (hidden parts and later steps left out, as in the views), for Blender, web viewers, AR and other programs:

- **glTF Binary (.glb)** keeps each part's geometry once and places every copy as a node with its own matrix, so files stay small (the 42,925-brick pyramid50 is under 5 MB). Each LDraw colour is a PBR material named after it, with its finish (chrome and metal are metallic, rubber is rough, transparent colours blend); colours printed into a part get materials of their own. Copies are named after their part and colour ("3001 Brick 2 x 4 (Red)").
- **Wavefront OBJ** comes with its MTL beside it (same name). OBJ can't share geometry, so every copy is written out: the train is about 46 MB, and models over 10 million vertices are refused (export them as glTF). MTL colours are sRGB, with the PBR extension's `Pr` and `Pm` for roughness and metalness.

Both are the right way up (+Y) and in metres (1 LDU = 0.4 mm), with full-detail studs. Edge lines and the submodel structure aren't exported: every copy is a separate part at the top level. The conversion is in `src/render/modelExport.ts`.

## Studio files

BrickLink Studio's `.io` files open with **File > Open** (or by dropping one on the window), and **File > Export Studio Model (.io)…** writes one. The code is in `src/core/studio/`: a small ZIP reader and writer (`zip.ts`, with the traditional ZIP encryption Studio uses, and the platform's deflate) and the conversion (`studio.ts`).

- **Opening** reads the archive's `model.ldr`, which is plain LDraw with LDraw colour codes. It opens as a new, untitled document (Save asks where, so the `.io` is never overwritten with LDraw text). Custom parts from the archive's `CustomParts/` folder that the model uses become embedded parts of the document; Studio's copies of library subparts and primitives are only used where the library has none. A note says how many custom parts came in. Studio textures (`PE_TEX_INFO`) aren't drawn, and parts that only Studio's library has are counted as missing.
- **Exporting** writes `model.ldr` (the main model and its submodels), the document's embedded parts in `CustomParts/`, `.info` (format version and part count), `errorPartList.err`, and an 800 × 600 `thumbnail.png` of the active view.

Studio's own `model2.ldr` (BrickLink colour codes, with a copy of every part) is ignored on opening and not written. Exported files haven't been tried in Studio itself: they follow the layout of Studio's own files, and `model.ldr` is what Studio is known to read.

## Settings

**Settings** (⌘, / Ctrl+, or the ⚙ button) has two tabs:

- **Rendering:** the renderer (Editor or Realistic) and all its parameters, with a description of each and the value of each slider:
  - edges, conditional lines, edge fading, stud level of detail, shadows and reflections;
  - for the realistic renderer: subsurface scattering, the ground, colour variation, the sun's brightness, bloom and glow, and depth of field with its blur and tilt.

  **Sun** sets how bright the realistic renderer's sun is: 1 is a soft studio light, and the default, 1.5, is brighter sunshine. A brighter sun gives stronger contrast between lit and shaded faces, and highlights on glossy plastic brighter than white, which **Bloom** makes glow as a camera lens would. Only light brighter than white blooms, so with the sun at 1 bloom has almost nothing to work on. Above about 2.5, the tops of light-coloured bricks start to wash out.

  Changes apply as you make them and are kept for next time. The Render panel shows the same controls in compact form. BrickEd starts in the realistic style.

  The realistic renderer also shades each surface by how much of the sky the model leaves it, so a hollow under an overhang (such as an upturned plate under the rest of the model) comes out darker than an open face. The model's depth is drawn from 64 fixed sky directions after it changes, and every frame tests each pixel against all of them, so the shading is the same from frame to frame. Redrawing the directions takes about 15 ms for the duck and 130 ms for pyramid50. It waits until edits pause, so during a drag the shading catches up when you let go. Shading each frame costs about 1 ms. `src/render/SkyOcclusion.ts` describes how it works.

- **Library:** the folder of the LDraw library (see above).

Every preference, with its default, is in `src/renderer/settings.ts`: the render settings, the grid, the pivot, steps, the layout new documents start with, the Parts panel's category and view, and Export Image's transparent background. Change a default there. Each is kept per user in the window's local storage. When the saved value isn't valid, such as one from an older version, the default is used, field by field for the settings that have fields. The library folder and Rebrickable's data are app settings, kept by the main process in `settings.json`.

The Parts panel's category list is a tree: big categories (Brick, Plate, Slope, Minifig and others, 50 in all) are split into groups from LDraw's description conventions. Parts whose descriptions start with a size go into Plain, Modified ("with" something) or Printed (a pattern or sticker). Parts whose descriptions start with a word that names a kind (Round, Braille, Torso, Hair) get a group of their own, for the 15 biggest kinds, and the rest go in Other (`src/renderer/partCategories.ts`). Categories and groups with no parts showing (with the Unofficial, Obsolete and Substitutes toggles as they are) are left out of the list: Moved appears only while substitutes are shown. Choosing a category, or a group, scrolls the list back to the top and clears the search. The search splits what is typed into words at spaces and lists the parts whose number or description has any of them, those with the most first: "up down" in Bracket – Plain lists the Up brackets and the Down ones, and "2 x 4" puts the 2 x 4 parts above those with only some of the words (`src/renderer/partSearch.ts`). Selecting parts of one kind in the model picks that part in the panel and scrolls it into view, switching category, clearing the search, or showing unofficial or obsolete parts if it needs to. Dragging a part out of the panel, or out of the Part panel, shows just the part, drawn in the current colour, with no background.

The Parts panel shows parts as a grid of pictures, a list with pictures, or text only. The pictures are drawn in the current colour, from the same view and lighting as the viewport. Each part is drawn when it first scrolls into view and is then cached, so a screenful takes about 0.3 s, and redrawing it in a new colour about 0.15 s. The cache lasts only as long as the window is open.

Hovering a part shows its tooltip:

- its full description;
- its file and category;
- BrickLink's part number, how many colours it was made in, and how many sets it was in and from which year to which, from [Rebrickable's data](#rebrickables-data), when Rebrickable knows the part;
- how many copies the open model has;
- whether it is unofficial, obsolete, an alias, a physical-colour part or third-party.

Click a part to show it in the Part panel, in the current colour. Drag to turn it, right-drag to pan, scroll to zoom, and double-click to go back to the standard view. To add the part, drag its name onto the model.

The pictures and the preview share one set of part models (`src/render/parts/PartModels.ts`). Those models come from a second geometry worker: the editor's worker sends each stud shape only once, and the editor's scene takes it. `PartStage` draws one part in the editor style on any WebGL renderer, and picks the conditional lines for the current view on the CPU. `PartThumbnails` draws pictures on an offscreen canvas. `PartPreview` puts a live view under the orbit controls, and draws only when something changes.

## Known gaps

- Directions in a submodel assume it is placed with a rotation (no mirroring or scaling), as submodels are in practice.
- Part pictures aren't saved between sessions. Texmaps and order-independent transparency are still missing.
- Document tabs can't be dragged to reorder them, or to show two documents side by side.
- The unsaved-changes prompts in Electron (closing a tab or the window), and the native Open and Save dialogs, haven't been tested automatically. The Electron spec saves to a path it already knows.
- TypeScript is 6.0, not 7: typescript-eslint and vue-tsc don't support 7 yet.

## Licence

MIT: see [LICENCE](LICENCE).

LEGO® is a trademark of the LEGO Group, which does not sponsor, authorise or endorse this project. LDraw™ is a trademark of the Estate of James Jessiman.
