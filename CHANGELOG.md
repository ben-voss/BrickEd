<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

# Release notes

The Start page shows the section for the running version (the version in package.json). Before a release, rename
Unreleased to the new version. Each section takes paragraphs, `###` headings and `-` lists, with **bold**, `code`
and [links](https://example.com) in them.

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
