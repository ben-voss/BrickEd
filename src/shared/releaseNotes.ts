// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * The release notes in CHANGELOG.md, for the Start page: one section per
 * version (`## 0.1.0-beta`), written in a small part of Markdown (paragraphs,
 * `###` headings and `-` lists, with **bold**, `code` and [links](url) in
 * them). They are read into blocks the page draws itself, so nothing in the
 * file becomes HTML.
 */

/** A run of text: plain, bold, code, or a link. */
export interface Inline {
  text: string;
  bold?: boolean;
  code?: boolean;
  href?: string;
}

export type NoteBlock = { kind: "heading"; text: Inline[] } | { kind: "paragraph"; text: Inline[] } | { kind: "list"; items: Inline[][] };

/** The lines of a version's section, or null when there is none. */
function section(markdown: string, version: string): string[] | null {
  const lines = markdown.replace(/<!--[\s\S]*?-->/g, "").split(/\r?\n/);
  const start = lines.findIndex((l) => /^##\s/.test(l) && l.replace(/^##\s+/, "").trim() === version);
  if (start < 0) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^##?\s/.test(l));
  return end < 0 ? rest : rest.slice(0, end);
}

/** Only http(s) and mailto links are kept; others are left as text. */
const safeHref = (href: string) => (/^(https?:|mailto:)/i.test(href) ? href : undefined);

/** Text with **bold**, `code` and [links](url) in it. */
export function inline(text: string): Inline[] {
  const out: Inline[] = [];
  const re = /\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let at = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > at) out.push({ text: text.slice(at, m.index) });
    if (m[1] !== undefined) out.push({ text: m[1], bold: true });
    else if (m[2] !== undefined) out.push({ text: m[2], code: true });
    else {
      const href = safeHref(m[4]);
      out.push(href ? { text: m[3], href } : { text: m[3] });
    }
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}

/** The notes for `version`, or null when CHANGELOG.md has none for it. */
export function releaseNotes(markdown: string, version: string): NoteBlock[] | null {
  const lines = section(markdown, version);
  if (!lines) return null;
  const blocks: NoteBlock[] = [];
  /** The paragraph or list item being read: its lines are joined. */
  let text: string[] = [];
  let list: Inline[][] | null = null;
  const flush = () => {
    if (!text.length) return;
    const joined = inline(text.join(" "));
    if (list) list.push(joined);
    else blocks.push({ kind: "paragraph", text: joined });
    text = [];
  };
  const endList = () => {
    flush();
    if (list?.length) blocks.push({ kind: "list", items: list });
    list = null;
  };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      endList();
    } else if (/^#{3,}\s/.test(line)) {
      endList();
      blocks.push({ kind: "heading", text: inline(line.replace(/^#+\s+/, "")) });
    } else if (/^[-*]\s/.test(line)) {
      flush();
      list ??= [];
      text = [line.replace(/^[-*]\s+/, "")];
    } else {
      // A continuation of the item or paragraph above, or (after a list item with no blank line) more of it.
      text.push(line);
    }
  }
  endList();
  return blocks.length ? blocks : null;
}
