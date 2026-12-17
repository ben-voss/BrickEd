<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import { ArrowDown, ArrowUp, Pencil, Plus, SquarePen, Trash2 } from "lucide-vue-next";
import { useEditorStore } from "../stores/editor";

/**
 * The document's submodels: rename (double-click the name), reorder, delete
 * (with every copy of it), edit one in place, or add another copy. The
 * submodel being edited is highlighted.
 */
const store = useEditorStore();
const mod = navigator.platform.startsWith("Mac") ? "⌘" : "Ctrl+";

const items = computed(() => {
  void store.rev;
  return store.editor?.submodels() ?? [];
});
const editing = computed(() => store.contextFile);

const renaming = ref<string | null>(null);
const draft = ref("");
const problem = ref<string | null>(null);
const input = ref<HTMLInputElement[]>();

async function startRename(key: string, name: string) {
  renaming.value = key;
  draft.value = name.replace(/\.ldr$/i, "");
  problem.value = null;
  await nextTick();
  input.value?.[0]?.select();
}
function onInput() {
  problem.value = renaming.value ? (store.editor?.submodelNameProblem(renaming.value, draft.value) ?? null) : null;
}
function commit() {
  if (!renaming.value || !store.editor) return;
  const p = store.editor.renameSubmodel(renaming.value, draft.value);
  if (p) {
    problem.value = p;
    return;
  }
  renaming.value = null;
}
function cancel() {
  renaming.value = null;
  problem.value = null;
}
</script>

<template>
  <div class="submodels">
    <div class="actions">
      <button class="new" title="A new, empty submodel, placed in the model and opened for editing" @click="store.command('submodel-new')">
        <Plus :size="14" /> New submodel
      </button>
      <button
        class="new"
        :disabled="store.selection.length === 0"
        :title="`Move the selected parts into a new submodel (${mod}G)`"
        @click="store.command('submodel-from-selection')"
      >
        From selection
      </button>
      <button
        class="new"
        :disabled="store.selectedSubmodels === 0"
        :title="`Replace the selected submodel copies with their parts (⇧${mod}G)`"
        @click="store.command('submodel-inline')"
      >
        Inline
      </button>
    </div>
    <p v-if="items.length === 0" class="muted empty">
      No submodels yet. Select parts and choose <strong>From selection</strong> ({{ mod }}G) to make one.
    </p>
    <ul aria-label="Submodels">
      <li v-for="(s, i) in items" :key="s.key" :class="{ editing: s.key === editing }" :data-key="s.key">
        <template v-if="renaming === s.key">
          <input
            ref="input"
            v-model="draft"
            class="rename"
            :aria-label="`New name for ${s.name}`"
            :aria-invalid="!!problem"
            @input="onInput"
            @keydown.enter.prevent="commit"
            @keydown.esc.prevent.stop="cancel"
            @blur="problem ? cancel() : commit()"
          />
          <span v-if="problem" class="problem" role="alert">{{ problem }}</span>
        </template>
        <template v-else>
          <span class="name" :title="`${s.name}: double-click to rename`" @dblclick="startRename(s.key, s.name)">{{
            s.name.replace(/\.ldr$/i, "")
          }}</span>
          <span class="uses muted">{{ s.uses === 0 ? "unused" : s.uses === 1 ? "1 copy" : `${s.uses} copies` }}</span>
          <span class="tools">
            <button
              :aria-label="`Edit ${s.name}`"
              :title="s.uses ? 'Edit it (in its first copy)' : 'Not used in the model: add a copy to edit it'"
              :disabled="s.uses === 0"
              @click="store.editor?.editSubmodel(s.key)"
            >
              <SquarePen :size="13" />
            </button>
            <button :aria-label="`Add a copy of ${s.name}`" title="Add a copy to the model" @click="store.editor?.addSubmodelCopy(s.key)">
              <Plus :size="13" />
            </button>
            <button :aria-label="`Rename ${s.name}`" title="Rename" @click="startRename(s.key, s.name)">
              <Pencil :size="13" />
            </button>
            <button :aria-label="`Move ${s.name} up`" title="Move up" :disabled="i === 0" @click="store.editor?.moveSubmodel(s.key, -1)">
              <ArrowUp :size="13" />
            </button>
            <button
              :aria-label="`Move ${s.name} down`"
              title="Move down"
              :disabled="i === items.length - 1"
              @click="store.editor?.moveSubmodel(s.key, 1)"
            >
              <ArrowDown :size="13" />
            </button>
            <button
              :aria-label="`Delete ${s.name}`"
              :title="s.uses ? `Delete it, and its ${s.uses === 1 ? 'copy' : `${s.uses} copies`}` : 'Delete it'"
              @click="store.editor?.deleteSubmodel(s.key)"
            >
              <Trash2 :size="13" />
            </button>
          </span>
        </template>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.submodels {
  display: flex;
  flex-direction: column;
  min-height: 0;
  flex: 1;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  padding: 6px 8px;
}
.new {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: none;
  color: var(--text);
  font-size: 12px;
}
.new:disabled {
  color: var(--muted);
  opacity: 0.6;
}
.new:hover:not(:disabled) {
  background: var(--hover);
}
.empty {
  padding: 0 8px;
}
ul {
  flex: 1;
  margin: 0;
  padding: 0 0 4px;
  overflow: auto;
  list-style: none;
}
li {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-height: 22px;
  padding: 1px 8px;
  user-select: none;
}
li:hover {
  background: var(--hover);
}
li.editing {
  background: var(--accent-dim);
}
.name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.uses {
  flex: none;
  font-size: 11px;
}
.tools {
  display: flex;
  margin-left: auto;
  visibility: hidden;
}
li:hover .tools,
li:focus-within .tools {
  visibility: visible;
}
.tools button {
  display: grid;
  place-items: center;
  padding: 2px 3px;
  border: none;
  border-radius: 3px;
  background: none;
  color: var(--muted);
}
.tools button:hover:not(:disabled) {
  color: var(--text);
  background: rgba(255, 255, 255, 0.08);
}
.tools button:disabled {
  opacity: 0.35;
}
.rename {
  flex: 1;
  min-width: 0;
  font-size: 12px;
}
.rename[aria-invalid="true"] {
  outline: 1px solid #e5484d;
}
.problem {
  flex-basis: 100%;
  color: #ff8a8d;
  font-size: 11px;
}
</style>
