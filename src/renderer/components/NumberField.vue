<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { ref, watch } from "vue";
import { formatNumber } from "@core/document/io";

/**
 * A number to edit. Enter or leaving the field applies it; Esc puts it back.
 * ↑ and ↓ add or take away `step` and apply straight away (⇧ for ten steps).
 * While it has focus, the field keeps what is being typed even if the value
 * changes underneath.
 *
 * `commit` gives the new value and the change from the value shown (an arrow
 * key: one step), so a caller can apply changes as they come even before the
 * value it shows has caught up. With no value (null), the field is an amount
 * to apply: it empties after each commit.
 */
const props = defineProps<{ value: number | null; step: number; label: string; placeholder?: string; disabled?: boolean }>();
const emit = defineEmits<{ commit: [value: number, change: number] }>();

const show = (v: number | null) => (v === null ? "" : formatNumber(Math.round(v * 1000) / 1000));
const text = ref(show(props.value));
const focused = ref(false);
/** The text last applied, until the value catches up: leaving the field after Enter doesn't apply it again. */
let sent: string | null = null;
/** What the changes so far add up to, on top of the value shown, until it catches up. */
let pending = 0;
watch(
  () => props.value,
  (v) => {
    sent = null;
    pending = 0;
    if (!focused.value) text.value = show(v);
  },
);

function send(n: number, change: number) {
  emit("commit", n, change);
  if (props.value === null) {
    // A field with no value of its own (an amount to apply): empty again, ready for the next.
    text.value = "";
    return;
  }
  sent = text.value;
  pending += change;
}

function parse(): number | null {
  const n = Number(text.value.trim().replace(",", "."));
  return text.value.trim() === "" || !Number.isFinite(n) ? null : n;
}

function commit() {
  if (text.value === sent) return;
  const n = parse();
  const shown = props.value === null ? null : props.value + pending;
  if (n === null || n === shown) text.value = show(shown);
  else send(n, n - (shown ?? 0));
}

function onKey(e: KeyboardEvent) {
  if (e.key === "Enter") {
    commit();
    (e.target as HTMLInputElement).select();
  } else if (e.key === "Escape") {
    text.value = show(props.value);
    (e.target as HTMLInputElement).blur();
  } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
    e.preventDefault();
    const change = (e.key === "ArrowUp" ? 1 : -1) * props.step * (e.shiftKey ? 10 : 1);
    const n = (parse() ?? props.value ?? 0) + change;
    text.value = show(n);
    send(n, change);
  } else return;
  e.stopPropagation();
}

function onBlur() {
  focused.value = false;
  commit();
  if (sent === null) text.value = show(props.value);
}
</script>

<template>
  <input
    v-model="text"
    class="number"
    type="text"
    inputmode="decimal"
    spellcheck="false"
    :aria-label="label"
    :placeholder="placeholder"
    :disabled="disabled"
    @focus="((focused = true), ($event.target as HTMLInputElement).select())"
    @blur="onBlur"
    @keydown="onKey"
  />
</template>

<style scoped>
.number {
  width: 100%;
  min-width: 0;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
</style>
