<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import type { ViewStart } from "@render/ModelView";
import { useEditorStore } from "../stores/editor";
import { PART_DRAG_TYPE } from "../dnd";
import { openContextMenu } from "../contextMenu";
import { selectionItems, stepEdgeItems } from "../menus";
import ReplacePanel from "../components/ReplacePanel.vue";

/** One 3D view of document `docId`. Its views share the document's Editor; `viewId` names this one's camera. */
const props = defineProps<{ docId: string; viewId: string; start: ViewStart; ortho: boolean }>();

const store = useEditorStore();
const el = ref<HTMLDivElement>();
/** The document is the one in front (only its views show their overlays and take keys). */
const docShown = computed(() => store.activeDocId === props.docId);
const active = computed(() => docShown.value && store.activeView === props.viewId);
const progress = computed(() => store.docById(props.docId)?.progress ?? null);
/** What the substitutes offer says: how many of each kind. */
const offerText = computed(() => {
  const o = store.substituteOffer;
  if (!o) return "";
  const kinds = [o.moved && `${o.moved} moved`, o.alias && `${o.alias} alias`].filter(Boolean).join(" and ");
  const n = o.moved + o.alias;
  return `This model uses ${kinds} part${n === 1 ? "" : "s"}, which stand${n === 1 ? "s" : ""} in for other parts.`;
});

/** What the straightening offer says: which submodels. */
const straightenText = computed(() => {
  const files = store.straightenOffer?.files ?? [];
  const names = files.length <= 3 ? files.join(", ") : `${files.slice(0, 2).join(", ")} and ${files.length - 2} more`;
  return `${files.length === 1 ? "A submodel is" : `${files.length} submodels are`} placed at an angle, with ${files.length === 1 ? "its" : "their"} parts turned back inside ${files.length === 1 ? "it" : "them"} (${names}). Straighten them, so their rotations read square? The model looks the same.`;
});

onMounted(() => {
  el.value!.appendChild(store.attachView(props.docId, props.viewId, props.start, props.ortho));
  // A right-click in a view (it has selected what it was on): the selection's commands. Pastes land where it was.
  const ed = store.docById(props.docId)?.editor;
  if (ed)
    ed.onContextMenu = (e) =>
      openContextMenu(e, [...selectionItems(store, { at: { clientX: e.clientX, clientY: e.clientY } }), "-", ...stepEdgeItems(store)]);
  window.addEventListener("keydown", onKey);
});
onBeforeUnmount(() => window.removeEventListener("keydown", onKey));

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLInputElement ||
  t instanceof HTMLTextAreaElement ||
  t instanceof HTMLSelectElement ||
  (t instanceof HTMLElement && t.isContentEditable);

/** Editing keys. */
function onKey(e: KeyboardEvent) {
  const ed = store.editor;
  if (!ed || isTyping(e.target) || e.metaKey || e.ctrlKey) return;
  // Every view panel listens; the active view's panel, in the document in front, answers.
  if (!active.value) return;
  // A modal dialog (Settings) is open: its keys are its own (Esc closes it).
  if (window.document.querySelector("dialog[open]")) return;
  // A replacement shown: its panel has the keys (editing would act on parts it may put back).
  if (store.replaceOffer) return;
  // Modifiers mean what they mean for the pointer: ⇧ more (everything connected to the selection comes too; frame the whole
  // model; hide the rest), ⌥ less or fine (an LDU or a degree at a time; clear the pivot; show all).
  const how = { stack: e.shiftKey, fine: e.altKey };
  // Letters by the character typed (so other layouts keep their letters); with ⌥, by the key's place, since ⌥
  // changes the character it types on a Mac. Shift from the Shift key alone: Caps Lock doesn't turn R into ⇧R.
  const letter = e.altKey
    ? /^Key[A-Z]$/.test(e.code)
      ? e.code.slice(3).toLowerCase()
      : null
    : /^[a-z]$/i.test(e.key)
      ? e.key.toLowerCase()
      : null;
  const handled = (() => {
    switch (letter ?? e.key) {
      case "ArrowLeft":
        return (ed.nudge(-1, 0, how), true);
      case "ArrowRight":
        return (ed.nudge(1, 0, how), true);
      case "ArrowUp":
        return (ed.nudge(0, -1, how), true);
      case "ArrowDown":
        return (ed.nudge(0, 1, how), true);
      case "PageUp":
        return (ed.nudgeVertical(1, how), true);
      case "PageDown":
        return (ed.nudgeVertical(-1, how), true);
      case "r":
        return (ed.rotate(0, 1, 0, how), true); // about the vertical (LDraw Y)
      case "e":
        return (ed.rotate(0, -1, 0, how), true);
      case "t":
        return (ed.rotate(1, 0, 0, how), true);
      case "y":
        return (ed.rotate(-1, 0, 0, how), true);
      case "h":
        return (e.altKey ? ed.showAll() : e.shiftKey ? ed.hideOthers() : ed.hideSelected(), true);
      case "p":
        return (e.altKey ? ed.clearPivot() : void ed.pickPivot(), true);
      case "f":
        return (e.shiftKey ? ed.frame() : ed.frameSelection(), true);
    }
    // The rest take no modifier.
    if (e.altKey || e.shiftKey) return false;
    switch (letter ?? e.key) {
      case "Delete":
      case "Backspace":
        return (ed.deleteSelection(), true);
      case "Escape":
        return (ed.escape(), true);
      case "[":
        return (ed.stepBy(-1), true);
      case "]":
        return (ed.stepBy(1), true);
      case "c":
        return (ed.selectConnected(), true);
      case "o":
        return (store.toggleOrthographic(), true);
      case "g":
        return (ed.snapToGrid(), true);
      case "1":
        return (store.setGrid("large"), true);
      case "2":
        return (store.setGrid("medium"), true);
      case "3":
        return (store.setGrid("small"), true);
    }
    return false;
  })();
  if (handled) e.preventDefault();
}

const dragOver = ref(false);

function onDragOver(e: DragEvent) {
  if (!e.dataTransfer?.types.includes(PART_DRAG_TYPE)) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = "copy";
  dragOver.value = true;
}

async function onDrop(e: DragEvent) {
  dragOver.value = false;
  const file = e.dataTransfer?.getData(PART_DRAG_TYPE);
  if (!file) return;
  e.preventDefault();
  e.stopPropagation();
  await store.editor?.addPartAt(file, store.currentColor, e.clientX, e.clientY);
}
</script>

<template>
  <div
    class="viewport"
    :class="{ dragOver, active, several: store.viewCount > 1 }"
    @pointerdown.capture="store.activateView(docId, viewId)"
    @dragover="onDragOver"
    @dragleave="dragOver = false"
    @drop="onDrop"
  >
    <div ref="el" class="host" />
    <div v-if="progress" class="overlay">
      <div class="message">{{ progress }}</div>
    </div>
    <!-- Editing inside a submodel: where, and the way back out. -->
    <nav v-if="docShown && store.contextTrail.length" class="context" aria-label="Editing submodel">
      <button class="crumb" title="Edit the whole model (Esc with nothing selected steps out one level)" @click="store.editor?.leaveTo(0)">
        {{ store.title.replace(/\.(ldr|mpd)$/i, "") }}
      </button>
      <template v-for="(c, i) in store.contextTrail" :key="c.id">
        <span class="chevron">›</span>
        <button v-if="i < store.contextTrail.length - 1" class="crumb" @click="store.editor?.leaveTo(i + 1)">{{ c.name }}</button>
        <strong v-else class="crumb current">{{ c.name }}</strong>
      </template>
      <button class="done" title="Stop editing this submodel (double-click outside it, or Esc)" @click="store.editor?.leaveSubmodel()">
        Done
      </button>
    </nav>
    <!-- A model just opened uses moved or alias parts: offer to replace them (in its main view only). -->
    <div
      v-if="docShown && viewId === 'viewport' && store.substituteOffer?.docId === docId"
      class="offer"
      role="alertdialog"
      aria-label="Substitute parts"
    >
      <span>{{ offerText }}</span>
      <button class="primary" @click="store.reviewSubstitutes()">Review…</button>
      <button @click="store.substituteOffer = null">Not Now</button>
    </div>
    <!-- Its submodels' rotations can be straightened: offered once the substitutes offer (if any) is answered. -->
    <div
      v-else-if="docShown && viewId === 'viewport' && store.straightenOffer?.docId === docId"
      class="offer"
      role="alertdialog"
      aria-label="Straighten rotations"
    >
      <span>{{ straightenText }}</span>
      <button class="primary" @click="store.straightenRotations()">Straighten</button>
      <button @click="store.straightenOffer = null">Not Now</button>
    </div>
    <ReplacePanel v-if="docShown && viewId === 'viewport' && store.replaceOffer?.docId === docId" />
    <div v-if="docShown && store.notice && !store.error" class="notice" @click="store.notice = null">{{ store.notice }}</div>
    <div v-if="docShown && store.error" class="error" @click="store.error = null">{{ store.error }}</div>
    <div v-if="docShown && store.hiddenCount" class="hidden-note">
      {{ store.hiddenCount }} hidden
      <button class="link" title="Show everything hidden (⌥H)" @click="store.editor?.showAll()">Show all</button>
    </div>
    <div v-if="docShown && store.lastSync?.missing.length" class="missing" :title="store.lastSync.missing.join(', ')">
      {{ store.lastSync.missing.length }} missing file{{ store.lastSync.missing.length === 1 ? "" : "s" }}
    </div>
  </div>
</template>

<style scoped>
.viewport {
  position: relative;
  height: 100%;
  background: #eef1f5;
}
.viewport.several.active::after {
  content: "";
  position: absolute;
  inset: 0;
  border: 1px solid rgba(80, 160, 255, 0.55);
  pointer-events: none;
}
.context {
  position: absolute;
  top: 38px;
  left: 8px;
  display: flex;
  align-items: center;
  gap: 4px;
  max-width: calc(100% - 140px);
  padding: 3px 4px 3px 6px;
  border: 1px solid rgba(71, 166, 168, 0.7);
  border-radius: 6px;
  background: rgba(25, 29, 40, 0.88);
  white-space: nowrap;
  overflow: hidden;
}
.context .crumb {
  padding: 1px 4px;
  border: none;
  background: none;
  overflow: hidden;
  text-overflow: ellipsis;
}
.context button.crumb {
  color: var(--muted);
}
.context button.crumb:hover {
  color: var(--text);
}
.context .chevron {
  color: var(--muted);
}
.context .done {
  margin-left: 6px;
  padding: 1px 8px;
}
.viewport.dragOver {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.host,
.host :deep(.viewport-host) {
  position: absolute;
  inset: 0;
}
.host :deep(canvas) {
  display: block;
  outline: none;
}
.overlay {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  background: rgba(25, 29, 40, 0.35);
  pointer-events: none;
}
.message {
  padding: 10px 16px;
  border-radius: 6px;
  background: rgba(25, 29, 40, 0.9);
}
.error {
  position: absolute;
  left: 12px;
  bottom: 12px;
  max-width: 60%;
  padding: 8px 12px;
  border-radius: 6px;
  background: var(--danger);
  color: white;
  cursor: pointer;
}
.notice {
  position: absolute;
  left: 12px;
  bottom: 44px;
  max-width: 60%;
  padding: 8px 12px;
  border-radius: 6px;
  background: rgba(25, 29, 40, 0.9);
  color: #e8ebf0;
  cursor: pointer;
}
.offer {
  position: absolute;
  top: 12px;
  left: 50%;
  transform: translateX(-50%);
  max-width: calc(100% - 24px);
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px 6px 12px;
  border-radius: 6px;
  background: rgba(25, 29, 40, 0.92);
  color: #e8ebf0;
  font-size: 13px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.35);
}
.offer span {
  flex: 1;
}
.offer button {
  flex: none;
}
.offer .primary {
  background: var(--accent);
  border-color: var(--accent);
  color: white;
}
.hidden-note {
  position: absolute;
  left: 12px;
  bottom: 12px;
  padding: 4px 10px;
  border-radius: 6px;
  background: rgba(25, 29, 40, 0.8);
  color: #e8ebf0;
  font-size: 12px;
}
.hidden-note .link {
  margin-left: 6px;
  color: #8fb8ff;
}
.missing {
  position: absolute;
  right: 12px;
  bottom: 12px;
  padding: 4px 10px;
  border-radius: 6px;
  background: rgba(25, 29, 40, 0.8);
  font-size: 12px;
}
</style>
