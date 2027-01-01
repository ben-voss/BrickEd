<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

# Roadmap

- Make file icon distinct from the app icon.

- Add part prices from Bricklink.   Show prices in the parts chooser tool tips and the part preview panel.  Show the total cost for all the parts in the model.

- Add uploading a wanted list into Bricklink & updating an existing parts list.  This will require some kind of account authorization.

- Import LDD .lxf files

- Test with dificult models from the community.  Create a mechanism to list links to test models that the test runner can download and cache locally to run the tests with.  This way we can avoid commiting files owned by other people.  Any files that fail to download
are skipped in the tests.  Split the tests into a download step that is run manually to avoid hitting public web links too often.

- Package the connection data as part of the release artifacts & document its structure

- Re-examine the parts library for missing connectivity possibilites and refine the connectivity data.

- Expand the test cases for moving parts.  Add support for switching points on track pieces - both manual switches and electric control.

- Add a UI for controlling electric bricks - motors, lights etc.  Motors need speed and direction.

- Add exporting a video of parts moving.

- Add collision diagnostics - Tell me when parts interset another and highlight were.

- Add track circuit diagnostics - tell me when my 9V track layout will cause a short circuit.

- Add splitting a part into smaller part combinations.

