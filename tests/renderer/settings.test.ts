// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { beforeEach, describe, expect, it } from "vitest";
import { nextTick } from "vue";
import { DEFAULTS, forgetSetting, loadSetting, saveSetting, useSetting } from "@renderer/settings";

// A localStorage of our own (the tests run in Node).
const store = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
  },
});

beforeEach(() => store.clear());

describe("settings", () => {
  it("start from the defaults, in the realistic style", () => {
    expect(loadSetting("view")).toEqual(DEFAULTS.view);
    expect(loadSetting("view").style).toBe("realistic");
    expect(loadSetting("pivot")).toBe("auto");
    expect(loadSetting("fadeSteps")).toBe(true);
  });

  it("never hand out the defaults themselves to be changed", () => {
    const v = loadSetting("view");
    v.style = "editor";
    expect(DEFAULTS.view.style).toBe("realistic");
  });

  it("round-trip through storage", () => {
    saveSetting("view", { ...DEFAULTS.view, style: "editor", ground: null });
    saveSetting("grid", { ...DEFAULTS.grid, across: 10, collide: true });
    saveSetting("partsView", "text");
    expect(loadSetting("view")).toMatchObject({ style: "editor", ground: null });
    expect(loadSetting("grid")).toMatchObject({ across: 10, collide: true });
    expect(loadSetting("partsView")).toBe("text");
    forgetSetting("partsView");
    expect(loadSetting("partsView")).toBe("grid");
  });

  it("read what earlier versions wrote", () => {
    store.set("bricked.pivot", "centre");
    store.set("bricked.steps.fade", "off");
    store.set("bricked.steps.nested", "on");
    store.set("bricked.image.transparent", "1");
    store.set("bricked.library.category", "Plate");
    store.set("bricked.view", JSON.stringify({ style: "editor", bloomStrength: 2 }));
    expect(loadSetting("pivot")).toBe("centre");
    expect(loadSetting("fadeSteps")).toBe(false);
    expect(loadSetting("nestedSteps")).toBe(true);
    expect(loadSetting("imageTransparent")).toBe(true);
    expect(loadSetting("partsCategory")).toBe("Plate");
    // Fields not saved take their defaults.
    expect(loadSetting("view")).toEqual({ ...DEFAULTS.view, style: "editor", bloomStrength: 2 });
  });

  it("replace what isn't valid with the default, field by field", () => {
    store.set("bricked.pivot", "sideways");
    store.set("bricked.layout.preset", "{not json");
    store.set("bricked.grid", JSON.stringify({ across: -5, vertical: "8", angle: 45, snap: false }));
    store.set("bricked.view", JSON.stringify({ style: "cartoon", ground: 71, axisIndicator: "axes" }));
    expect(loadSetting("pivot")).toBe("auto");
    expect(loadSetting("layoutPreset")).toBe("single");
    expect(loadSetting("grid")).toEqual({ ...DEFAULTS.grid, angle: 45, snap: false });
    expect(loadSetting("view")).toEqual({ ...DEFAULTS.view, ground: 71, axisIndicator: "axes" });
    store.set("bricked.view", "[1, 2]");
    expect(loadSetting("view")).toEqual(DEFAULTS.view);
  });

  it("save a ref as it changes", async () => {
    const view = useSetting("partsView");
    view.value = "list";
    await nextTick();
    expect(JSON.parse(store.get("bricked.library.view")!)).toBe("list");
  });
});
