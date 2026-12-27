// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { defineStore } from "pinia";
import { reactive, watch } from "vue";
import type { Editor } from "../editor/Editor";
import { renderHub } from "@render/RenderHub";
import { useEditorStore } from "./editor";
import { DEFAULTS, loadSetting, saveSetting, type ViewSettings } from "../settings";

export type { ViewSettings } from "../settings";

export const GROUND_COLOURS: { code: number | null; label: string }[] = [
  { code: 2, label: "Green baseplate" },
  { code: 71, label: "Grey baseplate" },
  { code: 19, label: "Tan baseplate" },
  { code: 15, label: "White baseplate" },
  { code: null, label: "None" },
];

export const useViewStore = defineStore("view", () => {
  // ?style=realistic overrides (handy for screenshots and tests).
  const param = new URLSearchParams(location.search).get("style");
  const settings = reactive<ViewSettings>({
    ...loadSetting("view"),
    ...(param === "realistic" || param === "editor" ? { style: param } : {}),
  });

  const editorStore = useEditorStore();

  /** Pushes every setting (or those of `s`) into one document's viewer. The Resolution setting is the window's: see setMaxPixelRatio. */
  function applyTo(e: Editor, s: ViewSettings = settings) {
    const v = e.viewer;
    v.setRenderStyle(s.style);
    v.setLines(s.edges, s.conditional);
    v.setEdgeFade(s.fadeEdges);
    v.setStudLod(s.studLod);
    v.setShadows(s.shadows);
    v.setReflections(s.reflections);
    v.setSubsurface(s.subsurface);
    v.setCloudiness(s.cloudiness);
    v.setSkyShading(s.skyShading);
    v.setSunBrightness(s.sunBrightness);
    v.setLightFollowsView(s.lightFollowsView);
    v.setBounceUpdates(s.bounceUpdates);
    v.setBloom(s.bloom);
    v.setBloomStrength(s.bloomStrength);
    v.setColorVariation(s.variation);
    v.setDepthOfField(s.depthOfField);
    v.setDofStrength(s.dofStrength);
    v.setDofTilt(s.dofTilt);
    v.setAxisIndicator(s.axisIndicator);
    v.setMotionResolution(s.motionResolution);
    v.setHalfReflections(s.halfReflections);
    v.setHalfDepthOfField(s.halfDepthOfField);
    v.setGBuffer({
      samples: s.gbufferSamples,
      albedo8: s.gbufferPrecision !== "half",
      info8: s.gbufferPrecision === "all8",
      packed: s.gbufferPacked,
      fxaa: s.fxaa,
    });
  }

  /** Every open document draws with the same settings. */
  const editors = () => editorStore.docs.map((d) => d.editor);

  watch(settings, () => {
    saveSetting("view", settings);
    editors().forEach((e) => applyTo(e));
  });
  // The Resolution setting: one renderer draws every document.
  watch(
    () => settings.maxPixelRatio,
    (cap) => renderHub.setMaxPixelRatio(cap),
    { immediate: true },
  );
  watch(
    () => settings.ground,
    (g) => editors().forEach((e) => void e.setGround(g)),
  );
  // A new document's viewer gets them too.
  editorStore.onEditorAdded((e) => {
    applyTo(e);
    void e.setGround(settings.ground);
  });

  function reset() {
    Object.assign(settings, DEFAULTS.view);
  }

  return { settings, reset, applyTo };
});
