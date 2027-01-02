<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

# BrickEd

BrickEd is a free, open-source editor for building LEGO® models on your computer, brick by brick. It is built on LDraw, the library of more than 20,000 LEGO parts that fans have been modelling since the 1990s, so almost any part you could find in a set is ready to drop in, colour and click into place: studs snap onto studs, and parts that would collide are flagged. It stays quick with big builds. Models of tens of thousands of bricks still turn and edit smoothly, and one switch takes the view from a clean editing style to a realistic one, with soft shadows, reflections and depth of field, that you can save as a picture. When the model is done, BrickEd counts its parts and exports a BrickLink Wanted List so you can buy them. It can also open and save BrickLink Studio files, and export to Blender and other 3D programs.

![BrickEd editing Lighthouse Point, an example model in examples/lighthouse-point.ldr, in the realistic style](images/screenshot.png)

BrickEd runs as a desktop app on Mac, Linux and Windows. Download it from the [releases page](https://github.com/ben-voss/BrickEd/releases), and it tells you when a new version is out.

**[The BrickEd Manual](MANUAL.md)** shows how to build a model, step by step, with pictures. **[Using BrickEd](USER-GUIDE.md)** explains every feature in full. This README covers installing, building and how BrickEd works inside.

BrickEd is MIT licensed (see [LICENCE](LICENCE)). It needs an [LDraw parts library](https://library.ldraw.org/), which is not included (see [The LDraw library](#the-ldraw-library)).

## Contributing

Contributions are welcome. Report bugs, post feature requests and ask questions in the [issue tracker](https://github.com/ben-voss/BrickEd/issues). For a bug, say what you did, what you expected and what happened, and attach the model file if you can (or a small one that shows the same thing).

To send a change, open a pull request. Every change should come with automated tests: a fix with a test that fails without it, and a new feature with tests for what it does. A pull request must pass all of these before it's merged:

```sh
npm run lint
npm run typecheck
npm test               # unit tests (Vitest)
npm run build
npm run test:render    # Playwright: the whole app, in a browser and in Electron
```

A user-facing change updates [MANUAL.md](MANUAL.md), [USER-GUIDE.md](USER-GUIDE.md) and the [CHANGELOG](CHANGELOG.md) too. New source files should start with the MIT licence header. Don't commit LDraw or Rebrickable data, or models you don't have the right to share via the MIT licence: tests build the small models they need in code (`e2e/models.ts`).

## AI

BrickEd is built with the help of AI. Its code is generated with the help of AI under careful direction, and each change is reviewed before it's committed. AI-generated contributions are welcome on the same terms: review them carefully yourself, understand what they change, and send only what you would stand behind as your own work.

This way of working is why the project asks for a high standard of automated testing with every commit. The tests are what show that a change does what it says and breaks nothing else. A change without tests, or one that leaves any of them failing, won't be merged, however it was written.

## Running

```sh
npm install
npm run dev        # Electron, with hot reload
npm run dev:web    # the same app in a browser, at http://localhost:5180
npm run dev:first-run      # Electron, as if BrickEd had never been used (see below)
npm run dev:web:first-run  # the same in a browser, at http://localhost:5181
npm run build      # typecheck, then build the Electron app into out/
npm run build:web  # static web build in dist/ (needs a server for /api/)
npm run dist       # desktop packages for this platform, in release/ (see Packaging)
npm test           # unit tests (Vitest)
npm run test:render  # Playwright: editing, rendering and an Electron save test
npm run manual-images  # retake the README screenshot and the manual's pictures, in images/
npm run lint
npm run format
```

The Electron spec in `test:render` launches the built app, so run `npm run build` first.

To see what a new user sees, such as setting up the library, run a **first run**: `npm run dev:first-run` (the same as `npm run dev -- -- --first-run`), or `npm run dev:web:first-run`. A built app takes `--first-run` too (`npx electron . --first-run`). Settings, the app's data (its pages' storage, recent files) and the default library and Rebrickable folders go in a new, empty folder in the system's temporary folder, named in the terminal, for that run only, and `LDRAW_LIBRARY` is ignored. Your own settings, library and recent files are left alone. A library downloaded there is gone when the system clears its temporary folder (`src/main/firstRun.ts`). The browser's first run has a port of its own, so the Playwright tests never use it, and it keeps the browser's own storage: only the server starts afresh.

In `npm run dev`, the window reloads when it loses touch with the dev server, as after the computer sleeps, and open documents are lost. A built or packaged app has no dev server and doesn't reload. If the GPU drops the WebGL context (which sleep can also do), the views rebuild their lighting when it comes back.

The first time the tests run (`build/testData.ts`, from Vitest's global setup and before Playwright's web server starts), they download LDraw's library (`complete.zip` and `ldrawunf.zip`, about 200 MB) into this project's `library/`, unless `LDRAW_LIBRARY` names one or `library/` already has one, and Rebrickable's data (`all_downloads.zip`) into `resources/rebrickable/`. Git ignores both. `node build/testData.ts` does the same by hand.

Some tests open small models made in code (`e2e/models.ts`). Others open example models that aren't in this repository: `plate.ldr` from the library's `models/` folder, and `pyramid4.ldr`, `pyramid50.ldr` and `studio_texmaps1.io` from the `models/` folder of [buildinginstructions.js](https://github.com/LasseD/buildinginstructions.js) (put them, or a link to that folder, in this project's `models/`; see `MODEL_DIRS` below). Tests whose files are missing are skipped.

Rendering needs a GPU. The Playwright tests use the installed Chrome (`channel: "chrome"`) with Metal through ANGLE, not Playwright's bundled headless shell.

The Playwright tests run eight spec files at a time (fewer on a machine with fewer than 16 cores), which takes the whole suite about two minutes. While working on one thing, run only its specs, as in `npx playwright test e2e/web.tracks.spec.ts`, or `npx playwright test --only-changed` for the specs changed since the last commit, and `--last-failed` to rerun what failed. `--workers=1` runs them one at a time.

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

The packages carry no LDraw library and no Rebrickable data: on first launch BrickEd offers to download them, or asks where they are (see [The LDraw library](#the-ldraw-library) and [Rebrickable's data](#rebrickables-data)).

### Updates

Installed apps look for a newer release on GitHub (`src/main/updater.ts`, with `electron-updater`) a few seconds after they start and each day they stay open. **Check for Updates…** looks straight away: in the app menu on a Mac, in Help elsewhere. **Check for Updates Automatically**, beside it, turns the automatic checks off.

- **Finding one:** each release carries `latest*.yml` files, one per platform, which the release workflow uploads with the packages. They name the version and its files. A draft is invisible to the apps, so nothing is offered until a release is published. A beta, such as 0.1.0-beta, is offered newer betas and releases; a release is offered only releases.
- **Offering it:** a dialog names the new version, with **Later** and **Skip This Version**. A skipped version isn't offered again by itself, only when you check yourself.
- **Installing it:** the update downloads in the background, showing progress on the app's icon, then installs on restart, either straight away or the next time BrickEd quits. On Windows and from an AppImage, `electron-updater` does this.
- **On a Mac:** macOS's own updater takes only apps signed with an Apple Developer ID, and BrickEd's builds are signed ad hoc, so BrickEd updates itself (`src/main/macUpdate.ts`). It downloads the release's zip for its processor, checks it against the SHA-512 in `latest-mac.yml`, unpacks it with `ditto` into `updates/` beside `settings.json`, and checks the app's signature. When BrickEd quits, a small shell script waits for it to end, puts the new app where the old one was (putting the old one back if that fails), and opens it again after **Restart Now**. A copy that can't replace itself is offered its release page instead: one run from its disk image, from a folder you can't write to, or from where it was downloaded without being moved (macOS runs such apps from a read-only copy). So is a Linux `.tar.gz` copy, which has nothing to install it with.
- **Settings:** both choices are kept in `settings.json`, as `checkForUpdates` and `skippedVersion`.
- **Trying it out:** `BRICKED_UPDATE_URL` points the app at another server that holds `latest*.yml` files, in development too. Tests never check: their windows are hidden.

## The LDraw library

The library is a folder holding LDraw's two downloads, as they are. There's no need to unzip them:

- [`complete.zip`](https://library.ldraw.org/library/updates/complete.zip), the official parts, primitives and `LDConfig.ldr`;
- [`ldrawunf.zip`](https://library.ldraw.org/library/unofficial/ldrawunf.zip), the unofficial parts (optional).

Parts are read straight out of the zips, as a model needs them. Official parts come before unofficial ones of the same name.

With no usable library, BrickEd offers to set one up (`LibrarySetupDialog.vue`): it can download the zips itself, take a folder, or link to LDraw's pages to download them by hand. **Settings › Library › Download the Latest** updates a library of zips. Both download in the main process, or the dev server (`src/main/downloads.ts`, under `/api/library/download`), so a download goes on while its dialog is closed. Each zip is downloaded beside the one there as `<name>.download`, checked to be LDraw's (parts in it, and `LDConfig.ldr` in `complete.zip`), and compared with the old one: the same, it is dropped; different, the old one is moved into `backups/<date and time>/`, never overwritten. The server's ETag and Last-Modified are kept in `downloads.json`, so the next update asks for a zip only if it has changed. Then the folder is used, read again if it was in use.

**Checking for updates** (`src/main/updates.ts`, under `/api/library/updates`): once a day, when the page first asks as BrickEd starts, the main process sends each file in use a `HEAD` request with the ETag and Last-Modified kept in `downloads.json`. A `304 Not Modified` means it is the latest; otherwise the server's date and size say what is newer, without downloading it. For a file BrickEd didn't download (no record of what was sent), it compares sizes the first time. LDraw's and Rebrickable's servers make their ETags from a file's date and size (nginx's `"<mtime>-<size>"`, in hex), not from its contents, so one can't be worked out from a zip downloaded by hand, whose date is when it was downloaded. Instead, once a file put there by hand is found to be the same size as the server's, it takes on the server's ETag (kept in `updates.json`, with the file's size and date, so a file put there since isn't taken for it), and from then on it is asked about as one BrickEd downloaded: even a newer file of the same size is told of. LDraw's unofficial zip changes almost daily, so it is only told of once a month behind. The results are kept in `updates.json` beside `settings.json` (nothing is written into the folders), and Settings and the Start page read them. `checkPartUpdates: false` in `settings.json` turns the start-up check off (Settings has a checkbox); `BRICKED_NO_UPDATE_CHECK=1` does too, and the Playwright configs set it, so tests never ask the real servers (Check Now still asks). `BRICKED_LDRAW_DOWNLOADS` downloads from another server (a URL the zips' names are added to), and `BRICKED_DEFAULT_LIBRARY` names another default folder: the tests use both.

An unzipped library works too: a folder holding `LDConfig.ldr`, and `parts/` and `p/` (or `official/` and `unofficial/`), as other LDraw programs install it. When a folder has `complete.zip`, the zips are used and any unzipped folders beside them are ignored. Either kind of folder can also hold `models/` (example models) and `part-index.json` (see below).

For development, the simplest place is this project's `library/` folder (or a link to a folder elsewhere: `ln -s /path/to/ldraw library`); Git ignores it.

To choose the library, open **Settings** (⌘, or the ⚙ button at the right of the toolbar, or of the title bar in the app on a Mac) and go to the **Library** tab. Type a folder, or use **Browse…** in Electron, then **Use this library**. The folder is checked first. If it is a library, it is saved, and the parts, colours, thumbnails and the open model reload straight away; the model's unsaved changes and undo history are kept. In Electron, every open window switches together.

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
- `rebrickable`: which Rebrickable data is in use (below). POST `{ "path": "…" }` to change it, or `{ "path": null }` for the default folder;
- `rebrickable/data`: its summary;
- `library/download` and `rebrickable/download`: downloading them (GET how it is going, POST `{ "path", "files" }` to start), and `…/download/stop`.
- `library/updates`: whether their servers have newer files (GET the last checks, starting those due; POST `{ "check": true }` to check now, or `{ "enabled": false }` to stop checking as BrickEd starts).

### Rebrickable's data

Rebrickable's data covers the part colour availability, and BrickLink numbers for LEGO parts. The data comes from [Rebrickable's downloads](https://rebrickable.com/downloads/). Nothing of it ships with BrickEd, nor is in the Git repository: Rebrickable's data is theirs to hand out. Without it BrickEd works, but tooltips and the colour panel have no Rebrickable data, and the Parts panel can't filter by colour. The app reads it as it starts: it streams the four tables it needs (`elements`, `inventory_parts`, `color_mappings`, `part_mappings`) and three more for sets (`inventories`, `sets`, `inventory_minifigs`) out of Rebrickable's zip of all its tables, or a folder of them (`src/main/rebrickable`), and keeps the summary, about 4 MB, as `rebrickable-summary.json` beside `settings.json`. That takes about a second and a half; after that, the summary is reused until the files change.

- **Getting it:** the first time BrickEd is used, the setup dialog offers to download `all_downloads.zip` (all Rebrickable's tables in one zip, about 21 MB; BrickEd reads it without unzipping it) into the default folder: `rebrickable/` in the app's data folder, or in development the project's `rebrickable/` (Git ignores it; while it has none, a copy at `resources/rebrickable/all_downloads.zip` is used, as before). It can also take a zip or folder you have, or link to Rebrickable's page to download it yourself. **Set Up Later** puts it off for good: it isn't offered by itself again.
- **Fresher data:** **Settings > Library > Rebrickable data > Download the Latest** downloads the zip again, as the library's zips are (`src/main/downloads.ts`): if it has changed it replaces the old, which goes into `backups/`. Rebrickable asks that its downloads be fetched at most once a day, so a folder is downloaded into at most once a day (from `downloads.json`, unless the zip is missing). It is checked for updates with the library (see above), and updated where it is: the folder in use, or the one holding the `all_downloads.zip` in use (the development copy is updated by downloading into the default folder). **Change…** chooses a zip, a folder holding `all_downloads.zip`, or a folder of the CSV files (`.csv` or `.csv.gz`), which BrickEd can't update. The four are needed; without the three set tables, tooltips leave out the sets. The file is read before it is used, so a wrong one leaves the data in use alone. The choice is saved as `rebrickablePath` in `settings.json`.
- **Matching LDraw:** Rebrickable's colour ids and part numbers are its own. Its `color_mappings` and `part_mappings` link them to LDraw's and BrickLink's. A part with no LDraw mapping has the same number in both, which is true of most parts.
- **Sets:** a part's sets are those whose inventory lists it, or lists a minifigure that has it. Each set counts once, whatever the colours or numbers; a set's year is Rebrickable's. Sets within sets (`inventory_sets`, such as value packs) aren't followed.

Three environment variables are for tests:

- `BRICKED_SETTINGS` names a settings file to use instead of the real one.
- In Electron, `BRICKED_USER_DATA` names a data folder for local storage and the window layout.
- `BRICKED_HIDDEN=1` keeps windows off screen, and lets windows and document tabs close without asking to save (unsaved changes are discarded), since nobody is there to answer.

The Electron specs set all three. So they never change your settings, never wait on the storage lock of a copy of the app you have open, and never put a dialog in front of you. The setup specs also set `BRICKED_DEFAULT_LIBRARY` and `BRICKED_DEFAULT_REBRICKABLE` (empty default folders), and `BRICKED_LDRAW_DOWNLOADS` and `BRICKED_REBRICKABLE_DOWNLOADS` (a server of their own to download from). The Playwright configs set `BRICKED_NO_UPDATE_CHECK=1`, so nothing asks LDraw's or Rebrickable's servers for updates as the app starts.

## Layout

```
src/main/       Electron main: windows, menus, file dialogs, recent files, settings, updates, the app:// protocol
  library/      LibraryService (file lookup, batch, models, part index), and buildPartIndex
  rebrickable/  reading Rebrickable's tables into a summary
src/preload/    the typed window.bricked bridge (contextIsolation and sandbox on)
src/shared/     IPC contract shared by main, preload and renderer
src/core/       pure TypeScript, with no DOM, three or Vue
  ldraw/        the parser, colours (LDConfig with finishes), matrices, ports, stud snapping, collision
  document/     the document model, writing, undo history, flattening, steps, submodels, parts list
  connect/      how parts join and drive each other: Technic, hinges, swivels, gears, motors, track, couplings, minifigs
  move/         parts with moving pieces, and their pose subfiles
  flex/         flexible parts: paths, generating their lines, hanging, belts
  parts/        part knowledge the geometry can't give, as JSON (see its README)
  studio/       BrickLink Studio .io files
src/worker/     geometry worker: builds each part's geometry, stud kinds and collision shape once, cached by name
src/render/     Viewer, PartBatch, materials, SSR, studs, the studio environment, the gizmo and path handles,
                ModelView and AxisIndicator (each 3D view and its corner brick),
                GeometryClient (talks to the worker), SceneSync (document → viewer changes),
  volume/       the brick-grid volume and the light worked out from it: sky probes, bounced light, soft sun, part occlusion
  parts/        library parts on their own: thumbnails and the part preview
  reference/    a path tracer, to compare the realistic style against (development)
src/renderer/   the Vue 3 app: App.vue (dockview layout), layouts.ts, Pinia stores, Editor, panels, toolbar
build/          path aliases, the Vite plugin that serves /api/ in dev, devPaths, and the app icon
tests/          Vitest: core/ (Node), render/, renderer/ and shared/
e2e/            Playwright specs
```

`core/` and `render/` don't import Vue. The `Editor` class (`src/renderer/editor/Editor.ts`) is framework-free too: the stores wrap it, and the panels call the stores.

## How it works

### How an edit reaches the screen

1. An edit becomes an operation (`UpdateRefs`, `InsertRefs`, `RemoveRefs` and others) applied through `History`, so it can be undone. Operations that change several things are combined in a `Compound`, so undo and redo stay exact.
2. `SceneSync.sync()` (coalesced) flattens the document into placements keyed by ref-id path, and asks the worker for any parts it doesn't have yet.
3. It diffs the new placements against the last ones, and passes only the changes to `viewer.syncParts`.

Moving one brick rewrites one instance. Moving all 42,925 copies in pyramid50 takes about 220 ms.

The worker keeps the library files it has parsed, to build more parts from, up to about 80 MB (`FileCache`: 400,000 commands, some 200 bytes each). Past that, those used longest ago go, between builds and never those the builds just done used; a file needed again is fetched again. The document's embedded parts come with every request, and are kept for it only. Hidden copies are left out by `SceneSync.hidden`, so hiding and showing cost the same as an edit.

The realistic style's lighting keeps up with an edit in the same frame:

- Only the parts of it near the change are worked out again: the sky probes and bounced light within 120 LDU of the cells that changed. Only those cells of the brick-grid volume are sent to the GPU.
- The whole is worked out again once edits pause for 400 ms, and before a picture is saved.
- When a part is moved past the volume's edge, the new volume leaves room on that side, so a drag outwards doesn't make a new one at every step.

A nudge in a large model takes 40–60 ms. While motors run, panels that show only counts and colours aren't redrawn, since moving parts changes neither (`stableComputed` in `src/renderer/stable.ts`).

### Files are written back unchanged

Every line of a file is kept. A line that hasn't been edited is written back with its original text, line ending and MPD header, so opening and saving a file changes only the lines you edited. The tests check this byte for byte on every example model.

What BrickEd adds is plain LDraw, so other programs draw it:

- A **flexible part** is a subfile with an LDCad path (`0 !LDCAD PATH_…` lines) and the lines generated from it (`core/flex/`).
- A **posed part**, one with its pieces moved, is a subfile named for its pose, which the parts list counts as the part (`core/move/poseFile.ts`).
- **LSynth** hoses are drawn as LSynth made them; their constraints aren't drawn or counted.

### Drawing

All views, in every document, draw with one WebGL renderer (`src/render/RenderHub.ts`), since a page gets only a few WebGL contexts. Each view has its own camera and screen-space effects (`src/render/ModelView.ts`).

- A view draws only after its camera or the model changes, and for about a second afterwards while the reflections settle. Its own canvas keeps the picture in between, so when nothing moves nothing is drawn. Only the view you're turning draws while you orbit.
- Any change to what's drawn goes through `Viewer.invalidate()`, so a new setter that changes the picture must call it (or `resetHistory()`).
- The Info panel's frame time is measured only while drawing, and says "idle" otherwise.
- With one view in the window, the renderer's canvas is put in that view, over its own canvas, and drawn on directly (`RenderHub.chooseDirect`). This saves copying the picture. With more views, or under test automation, each view copies its picture into its own canvas, since tests read pictures from there (`Viewer.setDirectDraw`).
- A view that changes again within 100 ms of its last change is moving, and is drawn smaller: half the width and height on a high-density screen. It has a second screen-space pipeline at that size (`ModelView.lowPipeline`), and the picture is scaled up to fill the view. It is drawn at full size 150 ms after it stops. The first frame of a change is full size.
- The G-buffer can be lighter (`ScreenSpaceReflections.setGBuffer`, the Render panel's G-buffer controls). By default it has no multisampling, 8-bit targets for the base colour and normal, and FXAA; exported pictures use the full one (`FULL_GBUFFER`). The options: 2× or no multisampling, 8-bit targets for the base colour and the normal, and three targets in place of four (`GBUFFER_GLSL` in `materials.ts` describes the packing). Normals are always stored as 0–1, so either format holds them. With no multisampling, rounded silhouettes are cut at half coverage (`uGHardEdges`), as alpha to coverage with one sample dithers into dashes, and FXAA can smooth the picture after tone mapping. The FXAA pass draws into a target marked `isXRRenderTarget`, so three.js tone-maps and encodes it as it does the canvas. On an M5 Pro, against the full G-buffer (interleaved runs, best of each): no multisampling takes 25–32% off a frame, 2× takes 11–25%, three targets 5–11%, and 8-bit targets 1–6%. Apple's GPUs keep multisampled pixels on chip, so the formats matter less there than they may on other GPUs.
- Reflections and ambient occlusion can be traced at half size (`ScreenSpaceReflections.setHalfTrace`), and depth of field blurred at half size and mixed back in at full size (`DOF_COMBINE`).
- On an M5 Pro at 2× (two bricks, 1680×1536 pixels), a frame takes 3.1 ms in the editor style and 6.8 ms in the realistic style at full quality. With the Speed settings on, a still frame takes about 2.2 ms and 4.6 ms, and a moving one 0.9 ms and 1.8 ms. The cost goes with the number of pixels: most of the editor style's frame is the screen-space pipeline's G-buffer (four half-float targets, multisampled), and turning off Reflections in the editor style takes it to 0.9 ms.
- **Choose Settings for This Computer** (at the foot of the Render panel, beside Reset to defaults, and offered once the first time BrickEd runs with a library) times a fixed test scene and picks settings (`src/renderer/calibration/`). The scene is a town of brick towers made in code from common parts (`scene.ts`), so results compare between computers. It is drawn in a view of its own, the size of the documents area, at the window's pixel ratio. `choose.ts` has a ladder of settings from best looking to quickest (multisampling, precision, the half-resolution passes, Lower Resolution While Moving, then the Resolution cap; only the last two rungs turn effects off). It binary-searches for the best rung whose frames fit the budget: a moving frame within 80% of a frame at the display's refresh rate (measured, up to 60 Hz), and a still frame within 33 ms. `Viewer.timeDraws` draws a view back to back and reads a pixel back before and after, so the time includes the GPU's. Each rung gets two frames to build its shaders first, then the median of three batches. The renderer style and effects are kept as the user has them. A hidden window stops it, and a reading taken on battery says so. Undo puts the settings back.
- **Resolution** caps the renderer's pixel ratio at 2×, 1.5× or 1× (`RenderHub.setMaxPixelRatio`), and every view is sized again for it (`Viewer.pixelRatioChanged`). On a 1× display it changes nothing.
- A resized view is redrawn straight away, in the resize callback. Resizing a canvas clears it, and waiting for the next frame would show it black for a frame.
- Each view has both cameras (`ModelView.perspectiveCamera` and `orthographicCamera`). An orthographic camera's distance doesn't change the picture, so the Viewer keeps it behind the whole model (`keepInFront`), or its near plane would cut through it. Shaders that need the view direction or a size on screen use the projection rather than assuming perspective.

The worker draws a part's curves as round as it can. Wherever a curve primitive (a cylinder, disc, edge or ring of a circle) has a radius of 6 LDU or more, as a pin hole or a beam's rounded end does, it uses the library's 48-segment version (`p/48/`) in place of the usual 16. Smaller curves keep 16, and distant copies use the 8-segment versions (`p/8/`). Studs keep the library's own, as there can be tens of thousands of them. In a large model this takes the parts' geometry from 50k to 95k triangles, with no change in frame time (`hiResName` in `src/worker/geometry.ts`).

Printed parts drawn with LDraw's texmap extension (`!TEXMAP`) show their images. The parser keeps the texmaps and the `0 !:` lines, and leaves out the fallback geometry (`parseLDraw`). The worker works out where each vertex lies on its image (`src/core/ldraw/texmap.ts`, the same planar, cylindrical and spherical projections as LDView's), and sends each image once, premultiplied by its alpha in linear light and stretched to a square of one of two sizes (`TEXMAP_SIZES`): 512 pixels for an image no bigger than that, 1024 for the rest. Each size is an array texture that all views share (`src/render/texmaps.ts`), and every image is a layer of one, so a textured part needs no material of its own. A layer is counted by the geometry that uses it, in the 3D views and the part preview, and freed when the last of it goes; the lowest free layer is reused, and a texture halves once a quarter of it or less is in use. A view keeps the geometry of the last 64 parts nothing uses any more (`KEEP_UNUSED`), so closing a document or moving a part under a model's texmap frees its images and geometry in time. The worker sends an image only the first time; geometry built later with an image freed since asks for it again. The brick shader picks the texture and layer from the mesh's `vtex` and lays the image over the part's colour by its alpha, only where it covers the part. A textured mesh carries `vtex`, (u, v, id + 1), the id being the texture's index × 4096 plus the layer (`LAYERS_APART`); other meshes have none, and read 0.

Images can also come with the model. An MPD's `0 !DATA` blocks (LDraw's embedded data) are files of the document of their own (`isDataFile`), kept as written and left out of the submodels, and go to the worker with each geometry request; a texmap looks for its image there before the library. Studio's custom parts carry theirs as `0 PE_TEX_INFO <base64>`, with u and v per corner after each triangle's points (v from the image's bottom), and the image goes on those triangles in the file and the files it draws. An image given in a file is keyed by a hash of its content (`imageHash`), so two documents' images of the same name don't clash. A cylindrical or spherical texmap that goes all the way round repeats its image across, and a triangle across the seam is taken on past it (`triangleTexCoords`). Older files write a `!DATA` block as `0 FILE <name>` followed by `0 !DATA START` and `0 !DATA END`; that reads the same.

A texmap can also be written in a model or submodel, over the parts placed under it. Copies of parts are instanced, so `flatten` gives each copy under one a part of its own to be drawn with (`FlatPlacement.drawn`): the texmap, taken into the copy's own space, laid on the part. SceneSync sends those to the worker with the embedded parts, and draws the copy from it. Everything else about the copy (its studs, size and place in the parts list) is the part's. Copies placed the same way under the same texmap share one. The worker doesn't build such a part from its text: it lays the texmap on the part's own geometry (`withTexmap`), kept for the next time (`texmapBases`, the last 32), working out only where each corner lies on the image, so a copy moved under the texmap costs about what a plain one does (64 copies moved at once: 10 to 25 ms). The copy says whose shape it is (`PartGeometryData.shapeOf`), so the brick-grid volume's cells and the baked occlusion are made once for the part and all its copies.

A texmap's `0 !:` lines and its fallback are kept, each marked by which drawing it is in (`Cmd.only`, `PartRef.texmapOnly` in a model). The worker fetches a part's images before building it, and a texmap whose image is missing or unreadable draws its fallback, as a program without texmaps would; `flatten` does the same for a model's texmaps with the images SceneSync has found missing. A `STEP` ends the texmaps in force, as the spec says. Studio's `PE_TEX_PATH n m …` aims an image at one line, by its index among a file's type 1, 3 and 4 lines, then one line inside the file that draws, and so on.

Where a print covers transparent plastic its ink is opaque (`texmapInk`): nothing shows through it, and it is lit as an opaque surface. The editor style draws transparent faces without depth, in an order fixed per direction (`triangleOrder.ts`), so a part's walls under its print could be drawn after it and tint it; a printed transparent part first draws its ink's depth alone, with the opaque parts (`inkDepth`), and what is behind the ink is hidden. glTF and OBJ export bake each image onto each colour it is on (`bakeTexmap`), as neither format's material can lay an image over its colour by the image's alpha; the baked image has a one-pixel border of the colour, so beyond the image the part's colour shows, as drawn. OBJ's images are PNGs beside it (`name-print-1.png` and on), named by its MTL's `map_Kd`. MTL can't say an image stops at its edge in one direction and repeats in the other, and not every program reads its `-clamp`, so printed triangles are cut where they leave the image (`cutAtImages`), and the pieces beyond it written in the plain colour. Copying parts brings the embedded images their texmaps use.

Three examples show each way a part gets its picture: `examples/texmaps-library.ldr` (the library's printed parts), `examples/texmaps-own.mpd` (the model's own, with its images embedded: each texmap method, `NEXT`, one texmap inside another), and `examples/texmaps-studio.io` (Studio's textures on custom parts). `build/examples/makeTextureExamples.ts` writes them, drawing their images itself; run `node build/examples/makeTextureExamples.ts`. The realistic style's instanced parts used all 16 of WebGL's vertex attributes with it, so two of the rounded edges' values ride in the spare half of `vfin`.

The realistic style's light comes from the **brick-grid volume** (`src/render/volume/`): how full of plastic each cell of the model's space is, in cells of half a stud by half a plate, kept up to date as copies move. The light worked out from it is the same from every view and every frame, so nothing has to settle:

- **Sky probes** (`SkyProbes.ts`) trace cones from a grid of probes through the volume, for how much sky each side of each probe sees.
- **Bounced light** (`BounceLight.ts`) lights the volume's cells, and gathers their light at the probes.
- **Soft sun** (`sunShadow.ts`) sizes the shadow's blur by how far the blocker is, found in the volume.
- **Part occlusion** (`partOcclusion.ts`) covers the detail below the volume's cells: how much of a part's own surface it shades itself, worked out once per part.

The older screen-space sky occlusion (`SkyOcclusion.ts`) is still there, for comparison.

### Joining and snapping

- **Stud snapping** (`src/core/ldraw/studSnap.ts`). The studs are the stud primitives a part is drawn with that a brick goes on (`isSnapStud`); Duplo studs are kept apart (`isDuploStud`). Parts don't record where their underside takes studs, so that is a lattice one stud apart over the part's footprint, at its bottom, or at the open ends of the tubes underneath where it has them. For each stud near the pointer, the socket that puts the grabbed point nearest the pointer is found directly on the lattice. With collision detection on, taken studs are passed over.
- **Ports and joints** (`src/core/ldraw/ports.ts`, `src/core/connect/`). Pin holes, axle holes, axles, pins, bars, clips and click hinges come from the primitives a part is drawn with. What the geometry can't tell (hinges, gears, motors, track, couplings, minifigure joints) is data in `src/core/parts/*.json`, described in [its README](src/core/parts/README.md). The connection graph says which parts are joined, and which side of a joint turns.
- **Moving pieces** (`src/core/move/`). Parts drawn in several shapes (`-f1`, `-f2`, …) move between them; the hinge table covers the rest.
- **Replacing with fewer parts** (`src/core/document/replaceParts.ts`). The selected bricks, plates and tiles, read from their descriptions and checked against their bounds, become a grid of cells a stud across and a plate high, each knowing its part and whether its top is open and studded. The library's plain bricks, plates, tiles and baseplates (`basicParts` in `src/renderer/stores/library.ts`) give the forms to fill it with: boxes, and the L of a corner part, each way round. Which cells a corner fills isn't in its name, so it is read from the part's solid, the 2 LDU cells the lighting uses (`render/volume/partGrid.ts`): those more than half full (`solidCells`). That is done for corners in the model too, and when one is put in, it is turned until its cells are the ones it fills. Baseplates, a 4 LDU slab under their studs, go on a grid of their own, a layer as thick as they are. An exact cover search tries the biggest forms first at the first cell not yet covered, which any form covering it must cover with its own first cell, and cuts off fills that can't beat the fewest found. It stops after 200,000 tries: a thousand plates take about 30 ms. Each box becomes a tile where its whole top was smooth and open, else a plate or brick, in the colour of most of what it covers. Slopes don't fill whole cells, so they are merged instead (`src/core/document/replaceSlopes.ts`): slopes of one family (angle, depth, height and kind, from the description, checked against bounds with the width along x and the depth along z, as LDraw draws them) that stand side by side, turned alike and at one height, are a run. Its width is made of the fewest widths the family comes in, and each piece takes the run's turn. Technic bricks and plates with holes are bricks and plates of their own kinds: a piece covering one is Technic too, and says where its holes differ from theirs. The ways for the bricks and plates and those for the slopes are combined, with either left as they are. The Editor shows a choice in the model, as an edit applied outside the history (`previewReplacement`), and records it as one step when kept. Anything else done meanwhile puts the parts back first.
- **Collision detection** (`src/core/ldraw/collision.ts`, `src/worker/collisionShape.ts`). Each part's shape is a set of boxes following its surface, built in the worker from its triangles: every 2 LDU cell a triangle passes through, merged into boxes (about 80 a part). Studs and joint primitives are left out, and each triangle is moved a hundredth of an LDU into the part first, so stacked bricks never share a cell. Overall boxes are tested first, through a spatial grid, then the boxes with the separating axis test. On pyramid50's 42,925 bricks (600,000 boxes), a test takes about 20 µs.

### Panels

- **Document tabs** are in panes side by side (`src/renderer/docPanes.ts`, kept by the editor store): a tab drags along its row to reorder it, onto another pane's row, or onto the left or right quarter of a pane's views to open a new pane there (up to four). The document in front of the pane last clicked is the window's: the menus and panels act on it. Every document's views stay in one container, placed over their pane's part of it, so moving a tab never rebuilds its views. The panes aren't saved: a window opens with one.
- **Model Tree** draws only the rows in sight, so it lists models of any size quickly. Steps are read from the file's lines each time (`core/document/steps.ts`) and numbered in build order (`core/document/buildOrder.ts`). Rearranging them is a `ReorderLines` operation, which finds references by id. Submodel contexts are in `core/document/context.ts`, and the file operations in `core/document/submodels.ts`. Points and directions go into a context by the inverse of its placement, so a copy placed mirrored, scaled or skewed is edited as it shows: right on screen is right, and a turn shows the way it was asked for (in a mirrored copy the turn in its own space is the other way round: `Editor.contextHand`). Lengths are the copy's own units: in a copy at twice the size, a grid step is twice as long in the model. The gizmo measures drags in the model and the Editor turns them into the copy's units (`gizmoValueInContext`). It draws its arrows along the copy's axes, made square, and a mirrored frame by a scale of -1. A copy placed flattened can't be entered.
- **Parts panel.** Categories are split into groups from LDraw's description conventions (`src/renderer/partCategories.ts`), and the search is `src/renderer/partSearch.ts`. Pictures are drawn when they first scroll into view and cached for as long as the window is open: a screenful takes about 0.3 s. The pictures and the Part panel's preview share one set of part models (`src/render/parts/`), from a second geometry worker. The colour filter keeps the parts Rebrickable lists in the chosen colour (`partsMadeIn` in `src/renderer/stores/library.ts`, worked out once for each colour), and draws their pictures in it; it isn't saved, so the panel opens with every part.
- **Parts list** is a fold over the scene's flattened placements (`core/document/partsList.ts`), so it's always the model as drawn.
- **Image export** draws a transparent picture twice, on black and on grey, and takes each pixel's alpha from how much the two differ (`render/imageAlpha.ts`).
- **Building instructions** are listed in `core/document/instructions.ts`: the steps in build order, each with the parts it adds (counted once for a submodel's first copy) and the model it is drawn in. While they are drawn the Editor overrides its step and hidden parts (`Editor.instructionPicture`), and the Viewer frames the corners of each part's box from the active view's direction, as close as they fit (`Viewer.renderFramed`). `layoutPages` sizes each page's pictures from those, as large as each page has room for. `planCallouts` takes the small submodels out of the sequence into callouts of the steps that place them, laid beside their pictures. A step's ROTSTEP (`core/document/rotstep.ts`) turns the framing camera the other way about the model. The Properties panel edits the step shown's ROTSTEP line (`withStepView`): **Use This View** reads the active camera back as the ABS turn that shows it (`Viewer.activeViewTurn`, `absoluteTurn`, `anglesOf`), and **Look From It** turns the view by the same axes the pictures use (`Viewer.lookFromTurn`). The dialog's preview is the HTML in a frame, scaled to fit, and Export saves it as it is. `core/document/instructionsHtml.ts` writes one HTML page, its thumbnails each once as a CSS class; the PDF is that page printed by a hidden window with JavaScript off (`src/main/pdf.ts`).
- **3D export** is `src/render/modelExport.ts`. Faces whose winding isn't known (not BFC-certified all the way down), which the app draws from both sides, are kept two-sided: glTF's materials are two-sided, and OBJ writes such a face twice, back to back (`PartModel.twoSided`, from the worker's bevel codes). Studio files are `src/core/studio/` (a small ZIP reader and writer, with the traditional ZIP encryption Studio uses).

### Settings

Every preference, with its default, is in `src/renderer/settings.ts`: the render settings, the grid, the pivot, steps, the layout new documents start with, the Parts panel's category and view, and Export Image's transparent background. Change a default there. Each is kept per user in the window's local storage. When a saved value isn't valid, such as one from an older version, the default is used, field by field. The library folder and Rebrickable's data are app settings, kept by the main process in `settings.json`.

**Help › Keyboard and Mouse** lists `src/renderer/shortcuts.ts`; keep it in step with the key handling in `ViewportPanel.vue`.

### The app icon

The icon is a 2×2 brick in isometric view, held in the teal selection corners the editor uses, on the app's dark panel colour. `build/icon/makeIcon.ts` draws it from LDraw sizes and writes `resources/icon.svg`, `icon.png` (1024 px), `icon.icns` (macOS, made with `iconutil`, so only on a Mac) and `icon.ico` (16 to 256 px), plus `src/renderer/public/icon.svg` for the page's favicon. The files BrickEd opens have icons of their own, made from it: the app icon on a white page, above the file's type (LDR, MPD or IO) on a band of the same teal, written as `resources/file-<ext>.svg`, `.icns` and `.ico`, which `fileAssociations` in `electron-builder.yml` names. To change them, edit the script and run `node build/icon/makeIcon.ts`.

## Licence

MIT: see [LICENCE](LICENCE).

LEGO® is a trademark of the LEGO Group, which does not sponsor, authorise or endorse this project. LDraw™ is a trademark of the Estate of James Jessiman.
