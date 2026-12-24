// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { SHORTCUTS, keysOf, toOther } from "@renderer/shortcuts";

describe("Help's key list", () => {
  it("writes Mac keys the Windows and Linux way", () => {
    expect(toOther("⇧⌘S")).toBe("Ctrl+Shift+S");
    expect(toOther("⌘,")).toBe("Ctrl+,");
    expect(toOther("H / ⇧H / ⌥H")).toBe("H / Shift+H / Alt+H");
    expect(toOther("⌥← / ⌥→")).toBe("Alt+← / Alt+→");
    expect(toOther("⇧-click or ⌘-click")).toBe("Shift-click or Ctrl-click");
    expect(toOther("⇧⌥-drag or ⇧⌘-drag")).toBe("Shift+Alt-drag or Ctrl+Shift-drag");
    expect(toOther("⇧ dragging a part")).toBe("Shift dragging a part");
    expect(toOther("F1")).toBe("F1");
  });

  it("gives an entry's own Windows and Linux keys where they differ", () => {
    const menu = SHORTCUTS.flatMap((g) => g.items).find((s) => s.action.startsWith("Menu of commands"))!;
    expect(keysOf(menu, true)).toEqual(["Right-click", "⌃-click"]);
    expect(keysOf(menu, false)).toEqual(["Right-click"]);
  });

  it("leaves no Mac symbol in the Windows and Linux list", () => {
    for (const s of SHORTCUTS.flatMap((g) => g.items)) for (const k of keysOf(s, false)) expect(k).not.toMatch(/[⌘⌥⌃⇧⌫⌦]/);
  });
});
