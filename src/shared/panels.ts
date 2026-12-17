// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * The window's tool panels, as View > Panels lists them (in Electron's native
 * menu and the browser's menu bar): each can be closed from its tab and put
 * back from there.
 */
export const TOOL_PANELS = [
  { id: "library", title: "Parts" },
  { id: "preview", title: "Part" },
  { id: "colours", title: "Colours" },
  { id: "tree", title: "Model Tree" },
  { id: "properties", title: "Properties" },
  { id: "info", title: "Info" },
  { id: "render", title: "Render" },
  { id: "partslist", title: "Parts List" },
] as const;

export type ToolPanelId = (typeof TOOL_PANELS)[number]["id"];

/** View > Panels > (panel): shows the panel if it is closed, closes it if it is open. */
export type PanelCommand = `panel-${ToolPanelId}`;

export const panelCommand = (id: ToolPanelId): PanelCommand => `panel-${id}`;

/** The panel a View > Panels command is for, or null. */
export function panelOf(command: string): ToolPanelId | null {
  const id = command.startsWith("panel-") ? command.slice(6) : "";
  return TOOL_PANELS.some((p) => p.id === id) ? (id as ToolPanelId) : null;
}
