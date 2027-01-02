<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { useEditorStore } from "../stores/editor";
import { useLibraryStore } from "../stores/library";
import { colorLabel, cssColor } from "../colors";
import NumberField from "../components/NumberField.vue";
import type { Candidate } from "@core/flex/pathFile";
import { QUICK_SHAPES } from "@core/flex/shapes";
import { anglesOf, type Rotstep, type RotstepMode } from "@core/document/rotstep";

/** The radius the quick shapes bend on, LDU (kept while the panel is open). */
const shapeRadius = ref(40);

/**
 * Exact values for the selection: its part, colour, position and rotation,
 * in the space of the model (or submodel) being edited. Positions are LDU,
 * as in the file. One part shows its own position and rotation; several show
 * their centre, and turn by an amount about it.
 */
const store = useEditorStore();
const library = useLibraryStore();
onMounted(() => library.load());

const sel = computed(() => {
  void store.rev;
  return store.editor?.selectionProperties() ?? null;
});
const running = computed(() => {
  void store.rev;
  return store.editor?.motorsRunning ?? false;
});
const steps = computed(() => {
  void store.rev;
  return store.editor?.gridSteps ?? { across: 20, vertical: 24, angle: 90 };
});

const AXES = [
  { axis: 0, name: "X", cls: "x" },
  { axis: 1, name: "Y", cls: "y" },
  { axis: 2, name: "Z", cls: "z" },
] as const;

/** Up and down (Y) step by a brick, across by a stud, as the arrow keys do. */
const moveStep = (axis: number) => (axis === 1 ? steps.value.vertical : steps.value.across);
/** An angle (degrees) turned by whole turns into −180 to 180: where a slider within a turn shows it. */
const withinTurn = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180;

const colours = computed(() => library.colors.filter((c) => c.code !== 16 && c.code !== 24));
const colour = computed(() => (sel.value?.color == null ? undefined : library.colorOf(sel.value.color)));
const where = computed(() => {
  const trail = store.contextTrail;
  return trail.length ? trail[trail.length - 1].name : null;
});

const flex = computed(() => sel.value?.flex ?? null);
const movement = computed(() => sel.value?.movement ?? null);
/** A shape's values, as its button's tip says them ("68 LDU"; "0 LDU, 90 degrees"). */
function shapeValues(values: readonly number[]): string {
  const joints = movement.value?.joints ?? [];
  return values.map((v, j) => `${v} ${joints[j]?.unit === "deg" ? "degrees" : "LDU"}`).join(", ");
}
/** A shape's button: what its description says it is ("Extended"; "Up Position" from "Complete - Up Position"), else its part number. */
function shapeLabel(part: string): string {
  const said = /\(([^()]+)\)\s*$/.exec(library.describe(part) ?? "");
  return said ? said[1].replace(/^.*\s-\s/, "") : part.replace(/\.dat$/i, "");
}
/** The shortest part of the family long enough for the path, offered when it is too short (found by the Editor). */
const longer = ref<Candidate | null>(null);
watch(
  () => [flex.value?.tooShort, flex.value?.kind.part, Math.round(flex.value?.length ?? 0)],
  async (_now, _before, onCleanup) => {
    // A drag changes the length many times over: an answer for a length since left behind (which may
    // come after a later one's) is dropped, so the part offered is one that reaches the path as it is.
    let stale = false;
    onCleanup(() => (stale = true));
    longer.value = null;
    const found = flex.value?.tooShort ? await store.editor?.longerFlexPart() : null;
    if (!stale && flex.value?.tooShort) longer.value = found ?? null;
  },
  { immediate: true },
);
const ldu = (v: number) => `${Math.round(v)} LDU`;

function onColour(e: Event) {
  const code = Number((e.target as HTMLSelectElement).value);
  if (Number.isFinite(code)) store.editor?.recolourSelection(code);
}

/** The step shown's view (its ROTSTEP), or null when all steps are shown. */
const stepView = computed(() => {
  void store.rev;
  return store.editor?.stepView() ?? null;
});
/** The step's own turn, if its line is a ROTSTEP with angles. */
const ownTurn = computed(() => {
  const own = stepView.value?.own;
  return own && own !== "end" ? own : null;
});
/** How the step is seen, for the menu: as the step before, its own turn, or not turned. */
const viewKind = computed(() => (stepView.value?.own === "end" ? "end" : ownTurn.value ? "turn" : "before"));
const MODES: { mode: RotstepMode; label: string; title: string }[] = [
  { mode: "ABS", label: "From the front", title: "The model turned from the front view (ABS)" },
  { mode: "REL", label: "From the default view", title: "The model turned from the default view (REL)" },
  { mode: "ADD", label: "From the turn before", title: "Turned again, from the turn of the step before (ADD)" },
];

function onViewKind(e: Event) {
  const kind = (e.target as HTMLSelectElement).value;
  if (kind === "before") store.editor?.setStepView(null);
  else if (kind === "end") store.editor?.setStepView("end");
  else {
    // Turned as it is seen now (from what it keeps), else as the view sees it.
    const turn = stepView.value?.turn;
    if (!turn) return store.editor?.useViewForStep();
    const [x, y, z] = anglesOf(turn.matrix).map((a) => Math.round(a * 100) / 100 + 0);
    store.editor?.setStepView({ x, y, z, mode: turn.absolute ? "ABS" : "REL" });
  }
}

function setStepTurn(change: Partial<Rotstep>) {
  if (ownTurn.value) store.editor?.setStepView({ ...ownTurn.value, ...change });
}

function setAngle(axis: 0 | 1 | 2, value: number) {
  const a = sel.value?.angles;
  if (!a) return;
  const next: [number, number, number] = [...a];
  next[axis] = value;
  store.editor?.setSelectionAngles(next);
}
</script>

<template>
  <div class="panel properties">
    <p v-if="!store.editor" class="muted">No model is open.</p>
    <template v-else>
      <div v-if="running && !sel?.motor" class="running" data-testid="motors-running">
        <span>Motors running</span>
        <button data-testid="motors-stop" @click="store.editor?.stopMotors()">Stop</button>
      </div>
      <div v-if="stepView" class="step-view" data-testid="step-view">
        <h3 title="How this step shows the model in the building instructions (a ROTSTEP): moving the view doesn't change it">
          Step {{ stepView.label }} view
        </h3>
        <div class="row">
          <select class="grow" aria-label="Step view" data-testid="step-view-kind" :value="viewKind" @change="onViewKind">
            <option value="before">{{ stepView.label === "1" ? "Not turned" : "As the step before" }}</option>
            <option value="turn">Turned</option>
            <option value="end">Not turned (ends a turn)</option>
          </select>
        </div>
        <p v-if="viewKind === 'before'" class="muted kept" data-testid="step-view-kept">
          {{
            stepView.turn ? `Turned, as step ${stepView.from ?? "before"} sets it.` : "Seen from the view the instructions are drawn from."
          }}
        </p>
        <template v-if="ownTurn">
          <div class="xyz">
            <label v-for="a in AXES" :key="a.axis" :class="a.cls">
              <span>{{ a.name }}</span>
              <NumberField
                :value="[ownTurn.x, ownTurn.y, ownTurn.z][a.axis]"
                :step="steps.angle"
                :label="`Step turn ${a.name}`"
                :data-testid="`step-turn-${a.name.toLowerCase()}`"
                @commit="(v) => setStepTurn({ [a.name.toLowerCase()]: v })"
              />
            </label>
          </div>
          <div class="row">
            <select
              class="grow"
              aria-label="Turned from"
              data-testid="step-turn-mode"
              :value="ownTurn.mode"
              @change="setStepTurn({ mode: ($event.target as HTMLSelectElement).value as RotstepMode })"
            >
              <option v-for="m in MODES" :key="m.mode" :value="m.mode" :title="m.title">{{ m.label }}</option>
            </select>
          </div>
        </template>
        <div class="shapes buttons">
          <button
            data-testid="step-view-use"
            title="Show this step as the view shows the model now (moving the view afterwards doesn't change it)"
            @click="store.editor?.useViewForStep()"
          >
            Use This View
          </button>
          <button
            data-testid="step-view-look"
            title="Turn the view to see the model as this step shows it"
            @click="store.editor?.lookFromStepView()"
          >
            Look From It
          </button>
        </div>
      </div>
      <p v-if="!sel" class="muted">Select parts to see and change their position, rotation and colour.</p>
      <template v-else>
        <p class="what">
          <template v-if="sel.count === 1">
            <span class="desc">{{ library.describe(sel.file!) || sel.file }}</span>
            <span class="muted file">{{ sel.file }}</span>
          </template>
          <template v-else>
            <span class="desc">{{ sel.count }} parts</span>
            <span v-if="sel.file" class="muted file">all {{ sel.file }}</span>
          </template>
        </p>
        <p v-if="where" class="muted space">In {{ where }}'s own space.</p>
        <p v-if="store.stepCount > 1" class="muted step-of" data-testid="selection-step">
          {{ sel.step === null ? "In several steps" : `In step ${sel.step} of ${store.stepCount}` }}
        </p>
        <div v-if="sel.point" class="point">
          <h3 title="The picked path point (the gizmo is on it); Esc goes back to the part" data-testid="point-heading">
            {{
              sel.point.end === "start" ? "Start" : sel.point.end === "end" ? "End" : `Point ${sel.point.index + 1} of ${sel.point.count}`
            }}
            <span class="unit">LDU</span>
          </h3>
          <div class="xyz">
            <label v-for="a in AXES" :key="a.axis" :class="a.cls" :title="a.axis === 1 ? 'LDraw Y points down: up is negative' : undefined">
              <span>{{ a.name }}</span>
              <NumberField
                :value="sel.point.position[a.axis]"
                :step="moveStep(a.axis)"
                :label="`Point ${a.name}`"
                :data-testid="`point-${a.name.toLowerCase()}`"
                @commit="(_v, change) => store.editor?.movePathPointBy(a.axis, change)"
              />
            </label>
          </div>
          <label
            v-if="sel.point.radius !== null"
            class="row twist"
            title="The pulley's radius: the belt keeps its length, the pulley sliding in or out"
          >
            <span class="label">Radius</span>
            <NumberField
              :value="sel.point.radius"
              :step="0.5"
              label="Pulley radius"
              data-testid="point-radius"
              @commit="(v) => store.editor?.setPathPointRadius(v)"
            />
            <span class="unit">LDU</span>
          </label>
          <div v-if="sel.point.radius !== null || sel.point.canCircle" class="circle">
            <label v-if="sel.point.canCircle" title="Round a wheel or pulley: the path touching it where the point was">
              <input
                type="checkbox"
                :checked="sel.point.radius !== null"
                data-testid="point-circle"
                @change="store.editor?.setPathPointCircle(($event.target as HTMLInputElement).checked)"
              />
              Round a circle
            </label>
            <button
              v-if="sel.point.radius !== null"
              data-testid="point-wrap"
              :title="`It goes round ${sel.point.clockwise ? 'clockwise' : 'anticlockwise'} (seen along its Z): round the other side instead`"
              @click="store.editor?.flipPathPointWrap()"
            >
              Other way round
            </button>
          </div>
        </div>

        <div v-if="flex" class="flex" data-testid="flex-status">
          <p class="muted">
            Path {{ ldu(flex.length) }} long<template v-if="flex.target !== null">; the part is {{ ldu(flex.target) }}</template
            ><template v-else>, cut to length: counted as the shortest tube that long ({{ ldu(flex.kind.length) }})</template>.
          </p>
          <p v-if="flex.target === null && flex.length > flex.kind.length + 0.5" class="warn" data-testid="flex-too-long">
            Longer than any tube in the library: counted as the longest.
          </p>
          <template v-if="flex.tooShort">
            <p class="warn" data-testid="flex-too-short">Too short: its ends are too far apart for it.</p>
            <button
              v-if="longer"
              class="use-longer"
              data-testid="flex-use-longer"
              @click="store.editor?.changeFlexPart(longer.part, longer.description)"
            >
              Use {{ longer.description }}
            </button>
            <p v-else class="muted">No longer one in the library reaches.</p>
          </template>
          <p v-if="flex.kind.loop" class="muted" data-testid="flex-belt-hint">
            A belt: double-click it to add a pulley; pick a pulley to move it or set its radius.
          </p>
          <template v-else>
            <label class="row twist" title="Roll from the start to the end, spread evenly along it; the start stays as it is">
              <span class="label">Twist</span>
              <NumberField
                :value="flex.twist"
                :step="steps.angle"
                label="Twist"
                data-testid="flex-twist"
                @commit="(v) => store.editor?.setFlexTwist(v)"
              />
              <span class="unit">degrees</span>
            </label>
            <button
              class="hang"
              data-testid="flex-hang"
              title="Let it sag between its ends, as string or a loose tube hangs (the points between its ends are replaced)"
              @click="store.editor?.hangFlexPart()"
            >
              Hang
            </button>
            <button
              class="hang"
              data-testid="flex-push-out"
              title="Move it out of the parts it runs through (its ends stay put)"
              @click="store.editor?.pushOutFlexPart()"
            >
              Push Out
            </button>
            <label class="row twist" title="The bend radius for Arc, U-Turn and S-Bend">
              <span class="label">Radius</span>
              <NumberField :value="shapeRadius" :step="1" label="Radius" data-testid="flex-radius" @commit="(v) => (shapeRadius = v)" />
              <span class="unit">LDU</span>
            </label>
            <div class="shapes">
              <button
                v-for="q in QUICK_SHAPES"
                :key="q.shape"
                :data-testid="`flex-shape-${q.shape}`"
                :title="`Lay it out ${q.radius ? `as ${q.label.toLowerCase()} of that radius` : 'straight'}, from its start, as long as it is (bending towards its start's X)`"
                @click="store.editor?.shapeFlexPart(q.shape, shapeRadius)"
              >
                {{ q.label }}
              </button>
              <button
                data-testid="flex-flip"
                title="Bend it the other way: mirrored across its start (its start stays as it is)"
                @click="store.editor?.flipFlexPart()"
              >
                Flip
              </button>
            </div>
          </template>
        </div>
        <div v-if="movement" class="movement" data-testid="movement">
          <template v-for="(joint, j) in movement.joints" :key="j">
            <h3 :title="`How far its pieces have moved from its first shape (${joint.unit === 'deg' ? 'a turn' : 'a slide'})`">
              {{ movement.joints.length > 1 ? joint.name : "Movement" }}
              <span class="unit">{{ joint.unit === "deg" ? "degrees" : "LDU" }}</span>
            </h3>
            <div class="row">
              <input
                class="slider"
                type="range"
                :aria-label="movement.joints.length > 1 ? joint.name : 'Movement'"
                :data-testid="j === 0 ? 'movement-slider' : `movement-slider-${j}`"
                :min="joint.min"
                :max="joint.max"
                :step="0.5"
                :value="joint.value"
                @input="store.editor?.previewPose(Number(($event.target as HTMLInputElement).value), j)"
                @change="store.editor?.endPose(true)"
              />
              <NumberField
                class="amount"
                :value="joint.value"
                :step="1"
                :label="movement.joints.length > 1 ? joint.name : 'Movement'"
                :data-testid="j === 0 ? 'movement-value' : `movement-value-${j}`"
                @commit="(v) => store.editor?.setPose(v, j)"
              />
            </div>
          </template>
          <div class="shapes">
            <button
              v-for="s in movement.shapes"
              :key="s.part"
              :class="{ on: s.values.every((v, j) => Math.abs(v - movement!.joints[j].value) < 0.005) }"
              :data-testid="`movement-shape-${s.values.join('_')}`"
              :title="`As the library has it: ${s.part} (${shapeValues(s.values)})`"
              @click="store.editor?.setPoseShape(s.part)"
            >
              {{ movement.shapes.length === 1 ? "Reset" : shapeLabel(s.part) }}
            </button>
          </div>
        </div>
        <div v-if="sel.joints" class="movement" data-testid="joints">
          <template v-for="(joint, j) in sel.joints" :key="j">
            <h3
              :title="
                joint.turns
                  ? 'How far it is turned at this joint, and what hangs off it (0: as the library puts them together)'
                  : 'It can\'t turn here on its own: what it would turn is joined back another way'
              "
            >
              {{ joint.name }} <span class="unit">degrees</span>
            </h3>
            <div class="row">
              <input
                class="slider"
                type="range"
                :aria-label="joint.name"
                :data-testid="`joint-slider-${j}`"
                :min="joint.min"
                :max="joint.max"
                :step="1"
                :value="joint.value"
                :disabled="!joint.turns"
                @input="store.editor?.previewJoint(Number(($event.target as HTMLInputElement).value), j)"
                @change="store.editor?.endJoint(true)"
              />
              <NumberField
                class="amount"
                :value="joint.value"
                :step="15"
                :label="joint.name"
                :disabled="!joint.turns"
                :data-testid="`joint-value-${j}`"
                @commit="(v) => store.editor?.setJoint(v, j)"
              />
            </div>
          </template>
        </div>
        <div v-if="sel.motor" class="movement" data-testid="motor">
          <h3 title="How fast it turns what is in its output (negative: the other way); it isn't saved with the model">
            Speed <span class="unit">rpm</span>
          </h3>
          <div class="row">
            <NumberField
              class="amount"
              :value="sel.motor.rpm"
              :step="10"
              label="Speed"
              data-testid="motor-speed"
              @commit="(v) => store.editor?.setMotorSpeed(v)"
            />
            <button
              :title="
                running ? 'Stops the motors, and puts back what they turned' : 'Runs every motor with an axle in it, each at its speed'
              "
              data-testid="motor-run"
              @click="running ? store.editor?.stopMotors() : store.editor?.runMotors()"
            >
              {{ running ? "Stop" : "Run" }}
            </button>
          </div>
        </div>
        <div v-if="sel.train" class="movement" data-testid="train">
          <h3
            :title="
              sel.train.wheels === null
                ? 'Put it on a track to turn its wheels'
                : 'How far its wheels have turned from the end of the track behind it: turning them moves it, and what is joined to it and on it, along the track'
            "
          >
            Wheels <span class="unit">degrees</span>
          </h3>
          <div class="row">
            <input
              class="slider"
              type="range"
              aria-label="Wheels"
              data-testid="train-wheels-slider"
              min="-180"
              max="180"
              step="1"
              :value="withinTurn(sel.train.wheels ?? 0)"
              :disabled="sel.train.wheels === null"
              @input="store.editor?.previewWheels(Number(($event.target as HTMLInputElement).value))"
              @change="store.editor?.endWheels(true)"
            />
            <NumberField
              class="amount"
              :value="sel.train.wheels ?? 0"
              :step="90"
              label="Wheels"
              :disabled="sel.train.wheels === null"
              data-testid="train-wheels"
              @commit="(v) => store.editor?.setWheels(v)"
            />
          </div>
          <h3 title="How fast its wheels turn when it runs (negative: backwards); it isn't saved with the model">
            Speed <span class="unit">rpm</span>
          </h3>
          <div class="row">
            <NumberField
              class="amount"
              :value="sel.train.rpm"
              :step="10"
              label="Speed"
              data-testid="train-speed"
              @commit="(v) => store.editor?.setMotorSpeed(v)"
            />
            <button
              :title="running ? 'Stops the motors, and puts back what they moved' : 'Runs every motor: train motors along their track'"
              data-testid="train-run"
              @click="running ? store.editor?.stopMotors() : store.editor?.runMotors()"
            >
              {{ running ? "Stop" : "Run" }}
            </button>
          </div>
        </div>
        <div v-if="sel.poses" class="movement" data-testid="poses">
          <h3 title="Puts the whole figure the selected part is in into a pose">Pose</h3>
          <div class="shapes">
            <button
              v-for="p in sel.poses"
              :key="p.name"
              :title="p.title"
              :data-testid="`pose-${p.name.replace(/ /g, '-')}`"
              @click="store.editor?.poseMinifig(p.name)"
            >
              {{ p.name }}
            </button>
          </div>
        </div>
        <p class="same muted">
          Select all of the same
          <button
            class="link"
            :title="`Every part ${where ? `in ${where} ` : ''}with the selection's colour`"
            @click="store.editor?.selectSame('colour')"
          >
            colour</button
          >,
          <button
            class="link"
            :title="`Every copy ${where ? `in ${where} ` : ''}of the selected part`"
            @click="store.editor?.selectSame('part')"
          >
            part
          </button>
          or
          <button class="link" title="Every copy of the selected part in its colour" @click="store.editor?.selectSame('both')">both</button>
        </p>

        <div class="row">
          <span class="label">Colour</span>
          <span class="swatch" :style="{ background: sel.color === null ? 'transparent' : cssColor(colour) }" />
          <select class="colour" aria-label="Colour" :value="sel.color ?? ''" @change="onColour">
            <option v-if="sel.color === null" value="" disabled>Mixed</option>
            <option v-if="sel.color !== null && !colour" :value="sel.color">{{ colorLabel(undefined, sel.color) }}</option>
            <option v-for="c in colours" :key="c.code" :value="c.code">{{ colorLabel(c, c.code) }}</option>
          </select>
        </div>

        <h3 :title="sel.count > 1 ? 'The centre of the selection' : 'The part\'s origin, as in the file'">
          {{ sel.count > 1 ? "Centre" : "Position" }} <span class="unit">LDU</span>
        </h3>
        <div class="xyz">
          <label v-for="a in AXES" :key="a.axis" :class="a.cls" :title="a.axis === 1 ? 'LDraw Y points down: up is negative' : undefined">
            <span>{{ a.name }}</span>
            <NumberField
              :value="sel.position[a.axis]"
              :step="moveStep(a.axis)"
              :label="`Position ${a.name}`"
              @commit="(_v, change) => store.editor?.moveSelectionBy(a.axis, change)"
            />
          </label>
        </div>

        <template v-if="sel.angles">
          <h3 title="Angles about X, then Y, then Z">Rotation <span class="unit">degrees</span></h3>
          <div class="xyz">
            <label v-for="a in AXES" :key="a.axis" :class="a.cls">
              <span>{{ a.name }}</span>
              <NumberField
                :value="sel.angles[a.axis]"
                :step="steps.angle"
                :label="`Rotation ${a.name}`"
                @commit="(v) => setAngle(a.axis, v)"
              />
            </label>
          </div>
        </template>
        <template v-else>
          <h3 title="Type an angle and press Enter to turn the selection about its centre">Turn by <span class="unit">degrees</span></h3>
          <div class="xyz">
            <label v-for="a in AXES" :key="a.axis" :class="a.cls">
              <span>{{ a.name }}</span>
              <NumberField
                :value="null"
                :step="steps.angle"
                :label="`Turn about ${a.name}`"
                placeholder="0"
                @commit="(v) => store.editor?.turnSelection(a.axis, v)"
              />
            </label>
          </div>
        </template>
        <p class="muted hint">
          Enter applies a value; ↑ and ↓ step by the grid ({{ steps.across }} / {{ steps.vertical }} LDU, {{ steps.angle }}°).
        </p>
      </template>
    </template>
  </div>
</template>

<style scoped>
.properties h3 {
  margin: 12px 0 4px;
}
.what {
  display: grid;
  margin: 0 0 4px;
}
.desc {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.file {
  font-size: 12px;
}
.space,
.step-of {
  margin: 0 0 4px;
  font-size: 12px;
}
.flex p {
  margin: 0 0 4px;
  font-size: 12px;
}
.flex .warn {
  color: #e5484d;
}
.use-longer {
  margin: 0 0 6px;
}
.twist {
  margin: 4px 0 8px;
}
.hang {
  margin: 0 0 8px;
}
.point {
  margin: 0 0 10px;
}
.circle {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 6px 0 0;
}
.shapes {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin: 0 0 8px;
}
.slider {
  flex: 1;
  min-width: 0;
}
.amount {
  flex: none;
  width: 64px;
}
.shapes .on {
  font-weight: 600;
}
.same {
  margin: 2px 0 0;
  font-size: 12px;
}
.running {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  margin-bottom: 8px;
}
.row {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 8px;
}
.label {
  flex: none;
  width: 48px;
  color: var(--muted);
}
.swatch {
  flex: none;
  width: 14px;
  height: 14px;
  border-radius: 2px;
  border: 1px solid rgba(0, 0, 0, 0.5);
}
.colour {
  flex: 1;
  min-width: 0;
}
.unit {
  font-weight: normal;
  color: var(--muted);
  font-size: 11px;
}
.xyz {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}
.xyz label {
  display: flex;
  align-items: center;
  gap: 4px;
}
.xyz label > span {
  flex: none;
  width: 10px;
  font-weight: 600;
  font-size: 12px;
}
/* The gizmo's colours. */
.x > span {
  color: #e5484d;
}
.y > span {
  color: #30a46c;
}
.z > span {
  color: #3e7bfa;
}
.step-view {
  margin: 0 0 10px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--border);
}
.step-view h3 {
  margin-top: 0;
}
.step-view .row {
  margin: 0 0 6px;
}
.step-view .xyz {
  margin: 0 0 6px;
}
.grow {
  flex: 1;
  min-width: 0;
}
.kept {
  margin: 0 0 6px;
  font-size: 12px;
}
.buttons {
  margin: 0;
}
.hint {
  margin-top: 10px;
  font-size: 12px;
}
</style>
