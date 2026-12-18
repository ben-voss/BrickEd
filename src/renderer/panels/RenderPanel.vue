<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import RenderSettings from "../components/RenderSettings.vue";
import { useEditorStore } from "../stores/editor";

/** The render settings as a panel; the Settings dialog shows the same, with descriptions. */
const store = useEditorStore();
</script>

<template>
  <div class="panel render">
    <p v-if="!store.editor" class="muted">No model is open.</p>
    <template v-else>
      <RenderSettings />
    </template>
  </div>
</template>
