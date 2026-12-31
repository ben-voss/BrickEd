// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";

// The Start page's notice of newer LDraw parts, as the dev server would report them (told so here, instead of
// asking LDraw's server).

/** The checks say library.ldraw.org has a newer complete.zip, changed at `modified`. */
async function newerZip(page: Page, modified: number) {
  await page.unroute("**/api/library/updates");
  await page.route("**/api/library/updates", (route) =>
    route.fulfill({
      json: {
        enabled: true,
        checking: false,
        library: {
          path: "/library",
          checkedAt: Date.now(),
          files: [{ id: "official", file: "complete.zip", state: "newer", modified, size: 139e6, notify: true }],
          available: true,
        },
        rebrickable: null,
      },
    }),
  );
}

test("the Start page tells of newer parts until put off, and again of newer ones still", async ({ page }) => {
  await newerZip(page, Date.parse("2026-12-30T12:00:00Z"));
  await page.goto("/");
  const notice = page.getByTestId("update-notice");
  await expect(notice).toContainText(/Newer LDraw parts are on library\.ldraw\.org \(from (30 December|December 30)\)\./);
  // Update… opens Settings › Library.
  await notice.getByTestId("update-notice-open").click();
  const dialog = page.locator("dialog.settings[open]");
  await expect(dialog.getByRole("tab", { name: "Library" })).toHaveAttribute("aria-selected", "true");
  await expect(dialog.getByTestId("library-update-available")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  // Not now: not told again of the same file, even after a reload.
  await notice.getByTestId("update-notice-later").click();
  await expect(notice).toBeHidden();
  await page.reload();
  await page.getByTestId("start-page").waitFor();
  await page.waitForTimeout(500);
  await expect(notice).toBeHidden();
  // A newer one still: told.
  await newerZip(page, Date.parse("2027-01-31T12:00:00Z"));
  await page.reload();
  await expect(notice).toContainText(/\(from (31 January|January 31)\)/);
});
