// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { defineStore } from "pinia";
import { reactive, watch } from "vue";
import type { Editor } from "../editor/Editor";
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

  /** Pushes every setting into one document's viewer. */
  function applyTo(e: Editor) {
    const v = e.viewer;
    v.setRenderStyle(settings.style);
    v.setLines(settings.edges, settings.conditional);
    v.setEdgeFade(settings.fadeEdges);
    v.setStudLod(settings.studLod);
    v.setShadows(settings.shadows);
    v.setReflections(settings.reflections);
    v.setSubsurface(settings.subsurface);
    v.setCloudiness(settings.cloudiness);
    v.setSkyShading(settings.skyShading);
    v.setSunBrightness(settings.sunBrightness);
    v.setLightFollowsView(settings.lightFollowsView);
    v.setBounceUpdates(settings.bounceUpdates);
    v.setBloom(settings.bloom);
    v.setBloomStrength(settings.bloomStrength);
    v.setColorVariation(settings.variation);
    v.setDepthOfField(settings.depthOfField);
    v.setDofStrength(settings.dofStrength);
    v.setDofTilt(settings.dofTilt);
    v.setAxisIndicator(settings.axisIndicator);
    v.setMotionResolution(settings.motionResolution);
    v.setHalfReflections(settings.halfReflections);
    v.setHalfDepthOfField(settings.halfDepthOfField);
    v.setGBuffer({
      samples: settings.gbufferSamples,
      albedo8: settings.gbufferPrecision !== "half",
      info8: settings.gbufferPrecision === "all8",
      packed: settings.gbufferPacked,
      fxaa: settings.fxaa,
    });
  }

  /** Every open document draws with the same settings. */
  const editors = () => editorStore.docs.map((d) => d.editor);

  watch(settings, () => {
    saveSetting("view", settings);
    editors().forEach(applyTo);
  });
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

  return { settings, reset };
});
