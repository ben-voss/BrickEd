<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { computed } from "vue";
import { GROUND_COLOURS, useViewStore } from "../stores/view";
import { useEditorStore } from "../stores/editor";
import { useCalibrationStore } from "../stores/calibration";

/**
 * Every render setting: the renderer (editor or realistic) and its
 * parameters. Shown in the Render panel, and with descriptions and values in
 * the Settings dialog (`detailed`). Changes apply at once and are saved.
 */
defineProps<{ detailed?: boolean }>();

const view = useViewStore();
const s = view.settings;
const realistic = computed(() => s.style === "realistic");
const editors = useEditorStore();
/** The active view's projection: each view keeps its own (its arrangement saves it), as O and the view menu switch it. */
const orthographic = computed(() => editors.activeOrthographic);
const project = (ortho: boolean) => {
  if (ortho !== orthographic.value) editors.toggleOrthographic();
};
const fixed = (v: number, digits = 2) => v.toFixed(digits);
const calib = useCalibrationStore();
/** The display's own pixel ratio: a Resolution above it changes nothing. */
const displayRatio = window.devicePixelRatio || 1;
const lastChosen = computed(() => {
  const at = calib.record.at ? new Date(calib.record.at) : null;
  return at && !Number.isNaN(at.getTime()) ? at.toLocaleDateString() : "";
});
</script>

<template>
  <div class="render-settings" :class="{ detailed }">
    <h3>Renderer</h3>
    <div class="segmented" role="radiogroup" aria-label="Renderer">
      <button :class="{ on: s.style === 'editor' }" role="radio" :aria-checked="s.style === 'editor'" @click="s.style = 'editor'">
        Editor
      </button>
      <button :class="{ on: s.style === 'realistic' }" role="radio" :aria-checked="s.style === 'realistic'" @click="s.style = 'realistic'">
        Realistic
      </button>
    </div>
    <p v-if="detailed" class="note">
      {{
        realistic
          ? "Rounded edges, studio lighting with sunshine, reflections and bloom: for looking at a model."
          : "Flat colours with LDraw edge lines, quick to draw: for building."
      }}
    </p>

    <h3>Projection</h3>
    <div class="segmented" role="radiogroup" aria-label="Projection">
      <button :class="{ on: !orthographic }" role="radio" :aria-checked="!orthographic" @click="project(false)">Perspective</button>
      <button
        :class="{ on: orthographic }"
        role="radio"
        :aria-checked="orthographic"
        title="No perspective: sizes don't shrink with distance (O)"
        @click="project(true)"
      >
        Orthographic
      </button>
    </div>
    <p v-if="detailed" class="note">For the active view: each view keeps its own.</p>

    <h3>Display</h3>
    <label :class="{ off: realistic }"
      ><input v-model="s.edges" type="checkbox" :disabled="realistic" /> Edges
      <small v-if="detailed">LDraw edge lines (editor renderer)</small></label
    >
    <label :class="{ off: realistic }"
      ><input v-model="s.conditional" type="checkbox" :disabled="realistic" /> Conditional lines
      <small v-if="detailed">Outlines of curved surfaces</small></label
    >
    <label :class="{ off: realistic }" title="Fade edge lines as parts get small on screen"
      ><input v-model="s.fadeEdges" type="checkbox" :disabled="realistic" /> Fade edges
      <small v-if="detailed">Fade lines on parts far away</small></label
    >
    <label title="Fewer stud segments far away, none in the distance"
      ><input v-model="s.studLod" type="checkbox" /> Stud level of detail
      <small v-if="detailed">Simpler studs far away: faster on big models</small></label
    >
    <label><input v-model="s.shadows" type="checkbox" /> Shadows</label>
    <label
      ><input v-model="s.reflections" type="checkbox" /> Reflections
      <small v-if="detailed">Parts reflect each other (screen-space)</small></label
    >
    <label class="row" title="The brick in the top right of each view: click a side to look from it"
      >Axis indicator
      <select v-model="s.axisIndicator" aria-label="Axis indicator">
        <option value="sides">Sides (Top, Front…)</option>
        <option value="axes">Axes (X, Y, Z)</option>
        <option value="off">Hidden</option>
      </select></label
    >

    <template v-if="realistic || detailed">
      <h3>Realistic</h3>
      <p v-if="detailed && !realistic" class="note">Used by the realistic renderer.</p>
      <label title="Light passing into light-coloured plastic"
        ><input v-model="s.subsurface" type="checkbox" /> Subsurface scattering
        <small v-if="detailed">Light glowing through light-coloured plastic</small></label
      >
      <label class="row" title="How cloudy transparent plastic is: a little haze makes clear bricks easier to see">
        Cloudiness
        <span class="slider"
          ><input v-model.number="s.cloudiness" type="range" min="0" max="1" step="0.05" aria-label="Cloudiness" /><output
            v-if="detailed"
            >{{ fixed(s.cloudiness) }}</output
          ></span
        >
      </label>
      <label title="Hollows, undersides and the gaps between bricks darker, for the sky they don't see"
        ><input v-model="s.skyShading" type="checkbox" /> Sky shading
        <small v-if="detailed">Soft shade in hollows and under overhangs; settles a moment after the view stops turning</small></label
      >
      <label class="row">
        Ground
        <select v-model="s.ground">
          <option v-for="g in GROUND_COLOURS" :key="String(g.code)" :value="g.code">{{ g.label }}</option>
        </select>
      </label>
      <label class="row" title="Slight colour differences between copies, like real bricks">
        Colour variation
        <span class="slider"
          ><input v-model.number="s.variation" type="range" min="0" max="3" step="0.05" /><output v-if="detailed">{{
            fixed(s.variation)
          }}</output></span
        >
      </label>
      <label class="row" title="Brighter sun: stronger contrast, and highlights that glow with bloom">
        Sun
        <span class="slider"
          ><input v-model.number="s.sunBrightness" type="range" min="0.5" max="3" step="0.05" aria-label="Sun brightness" /><output
            v-if="detailed"
            >{{ fixed(s.sunBrightness) }}</output
          ></span
        >
      </label>
      <label title="The light stays where it is relative to you as the view turns, as if the model turned under it"
        ><input v-model="s.lightFollowsView" type="checkbox" /> Light follows view
        <small v-if="detailed">Turning the view turns the model under a fixed light, so the side you see stays lit</small></label
      >
      <label class="row" title="How the light bounced between parts keeps up as the light turns with the view"
        >Bounce light
        <select v-model="s.bounceUpdates" aria-label="Bounce light updates">
          <option value="spread">Spread over frames</option>
          <option value="coarse">Coarser grid</option>
          <option value="full">Full every frame</option>
        </select></label
      >
      <label title="Highlights brighter than white glow, as through a camera lens"
        ><input v-model="s.bloom" type="checkbox" /> Bloom
        <small v-if="detailed">Glow around the brightest highlights (a brighter sun makes more)</small></label
      >
      <label class="row" :class="{ off: !s.bloom }"
        >Glow
        <span class="slider"
          ><input v-model.number="s.bloomStrength" type="range" min="0" max="3" step="0.05" :disabled="!s.bloom" /><output
            v-if="detailed"
            >{{ fixed(s.bloomStrength) }}</output
          ></span
        ></label
      >
      <label title="Double-click a part to focus on it"
        ><input v-model="s.depthOfField" type="checkbox" /> Depth of field
        <small v-if="detailed">Double-click a part to focus on it</small></label
      >
      <p v-if="s.depthOfField && orthographic" class="note">Not in an orthographic view: it has no lens.</p>
      <label class="row" :class="{ off: !s.depthOfField }"
        >Blur
        <span class="slider"
          ><input v-model.number="s.dofStrength" type="range" min="0" max="2" step="0.05" :disabled="!s.depthOfField" /><output
            v-if="detailed"
            >{{ fixed(s.dofStrength) }}</output
          ></span
        ></label
      >
      <label class="row" :class="{ off: !s.depthOfField }"
        >Tilt
        <span class="slider"
          ><input v-model.number="s.dofTilt" type="range" min="-60" max="60" step="1" :disabled="!s.depthOfField" /><output v-if="detailed"
            >{{ s.dofTilt }}°</output
          ></span
        ></label
      >
    </template>

    <h3>Speed</h3>
    <label class="row" title="How many pixels are drawn for each on screen: fewer is quicker, and softer on a high-resolution display"
      >Resolution
      <select v-model.number="s.maxPixelRatio" aria-label="Resolution">
        <option :value="2">Full (up to 2×)</option>
        <option :value="1.5">1.5×</option>
        <option :value="1">1×</option>
      </select></label
    >
    <p v-if="detailed" class="note">
      This display is {{ displayRatio }}×<template v-if="displayRatio <= 1">: every choice draws the same</template>.
    </p>
    <label title="Turning the view or dragging parts draws a smaller picture, sharp again as soon as it stops"
      ><input v-model="s.motionResolution" type="checkbox" /> Lower resolution while moving
      <small v-if="detailed">Smoother turning and dragging; sharp again when still</small></label
    >
    <label title="Reflections and shading worked out on a quarter of the pixels"
      ><input v-model="s.halfReflections" type="checkbox" /> Reflections at half resolution
      <small v-if="detailed">Faster, with slightly softer reflections</small></label
    >
    <label :class="{ off: !s.depthOfField || !realistic }" title="The out-of-focus blur worked out on a quarter of the pixels"
      ><input v-model="s.halfDepthOfField" type="checkbox" :disabled="!s.depthOfField || !realistic" /> Depth of field at half resolution
      <small v-if="detailed">Faster blur (realistic renderer)</small></label
    >
    <p v-if="detailed" class="note">
      How the realistic renderer (and reflections) keep what they draw first, for every pixel: lighter is quicker, and a little rougher.
    </p>
    <label class="row" title="Samples a pixel for smooth edges: each one more costs as much again"
      >Multisampling
      <select v-model.number="s.gbufferSamples" aria-label="Multisampling">
        <option :value="4">4×</option>
        <option :value="2">2×</option>
        <option :value="0">Off</option>
      </select></label
    >
    <label class="row" title="How finely colours and surface directions are kept"
      >Precision
      <select v-model="s.gbufferPrecision" aria-label="Precision">
        <option value="half">16-bit</option>
        <option value="albedo8">8-bit colours</option>
        <option value="all8">8-bit colours and normals</option>
      </select></label
    >
    <p v-if="s.gbufferPacked && s.gbufferPrecision === 'all8'" class="note">With three targets, normals stay 16-bit.</p>
    <label title="Three targets in place of four: reflected light kept as brightness only"
      ><input v-model="s.gbufferPacked" type="checkbox" /> Three targets
      <small v-if="detailed">Less to store; reflected light's colour approximated</small></label
    >
    <label title="Smooths edges after drawing: for when multisampling is lower or off"
      ><input v-model="s.fxaa" type="checkbox" /> Smooth edges (FXAA)
      <small v-if="detailed">Cheap edge smoothing; softens fine detail a little</small></label
    >

    <p class="actions">
      <button @click="view.reset()">Reset to defaults</button>
      <button
        :disabled="calib.phase !== 'idle'"
        title="Draws a test scene for a few seconds, and chooses the settings that look best while turning stays smooth"
        @click="calib.start()"
      >
        Choose Settings for This Computer…
      </button>
    </p>
    <p v-if="detailed || lastChosen" class="note">
      <template v-if="detailed"
        >Times a test scene, and sets the Speed settings and Resolution (and on a slow computer, effects) for it.</template
      >
      <template v-if="lastChosen">
        Last chosen {{ lastChosen }}<template v-if="calib.record.gpu"> for {{ calib.record.gpu }}</template
        >.</template
      >
    </p>
  </div>
</template>

<style scoped>
.render-settings label {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 2px 0;
}
.render-settings label.row {
  justify-content: space-between;
}
.render-settings label.row select,
.slider {
  width: 55%;
}
.slider {
  display: flex;
  align-items: center;
  gap: 6px;
}
.slider input {
  flex: 1;
  min-width: 0;
}
output {
  width: 3.2em;
  text-align: right;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}
small {
  margin-left: auto;
  color: var(--muted);
  font-size: 11px;
}
.note {
  margin: 4px 0 0;
  color: var(--muted);
  font-size: 12px;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 12px 0 0;
}
.detailed label {
  padding: 3px 0;
}
.off {
  opacity: 0.45;
}
</style>
