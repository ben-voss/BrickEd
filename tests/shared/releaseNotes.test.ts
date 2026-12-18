// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { inline, releaseNotes } from "@shared/releaseNotes";

const root = path.resolve(__dirname, "../..");

const SAMPLE = `<!-- a header -->
# Release notes

## 1.1.0

- One
- Two, which goes on
  over two lines

## 1.0.0

The first. See [the site](https://example.com).

### Getting started

- **Bold** and \`code\`
More of the same item.

Last words.
`;

describe("release notes", () => {
  it("are the running version's section, and no other's", () => {
    expect(releaseNotes(SAMPLE, "1.1.0")).toEqual([
      { kind: "list", items: [[{ text: "One" }], [{ text: "Two, which goes on over two lines" }]] },
    ]);
    expect(releaseNotes(SAMPLE, "2.0.0")).toBeNull();
  });

  it("have paragraphs, headings and lists, with bold, code and links in them", () => {
    expect(releaseNotes(SAMPLE, "1.0.0")).toEqual([
      { kind: "paragraph", text: [{ text: "The first. See " }, { text: "the site", href: "https://example.com" }, { text: "." }] },
      { kind: "heading", text: [{ text: "Getting started" }] },
      {
        kind: "list",
        items: [[{ text: "Bold", bold: true }, { text: " and " }, { text: "code", code: true }, { text: " More of the same item." }]],
      },
      { kind: "paragraph", text: [{ text: "Last words." }] },
    ]);
  });

  it("keep only web and mail links", () => {
    expect(inline("[x](javascript:void) [y](mailto:a@example.com)")).toEqual([
      { text: "x" },
      { text: " " },
      { text: "y", href: "mailto:a@example.com" },
    ]);
  });

  it("are in CHANGELOG.md for the version in package.json", () => {
    const { version } = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    const notes = releaseNotes(fs.readFileSync(path.join(root, "CHANGELOG.md"), "utf8"), version);
    expect(notes?.length).toBeGreaterThan(0);
  });
});
