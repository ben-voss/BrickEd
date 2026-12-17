// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { fileURLToPath } from "node:url";

const at = (p: string) => fileURLToPath(new URL(`../src/${p}`, import.meta.url));

export const aliases = {
  "@core": at("core"),
  "@render": at("render"),
  "@worker": at("worker"),
  "@shared": at("shared"),
  "@renderer": at("renderer"),
};
