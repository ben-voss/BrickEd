// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { ensureTestData } from "../build/testData.ts";

/** Before any test: what the tests need that isn't in the repository (see build/testData.ts). */
export default async function setup(): Promise<void> {
  await ensureTestData();
}
