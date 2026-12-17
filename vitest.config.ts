// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { defineConfig } from "vitest/config";
import { aliases } from "./build/aliases.ts";

export default defineConfig({
  resolve: { alias: aliases },
  test: { include: ["tests/**/*.test.ts"], environment: "node" },
});
