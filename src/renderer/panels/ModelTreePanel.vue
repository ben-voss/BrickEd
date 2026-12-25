<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { lsynthConstraints } from "@core/document/lsynth";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { Boxes, ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, Footprints, Pencil, Plus, Trash2 } from "lucide-vue-next";
import { normaliseName } from "@core/ldraw/parse";
import { actsAsPart, type PartRef } from "@core/document/Document";
import { isStepLine, stepsOf } from "@core/document/steps";
import { globalStep } from "@core/document/buildOrder";
import { shownPart } from "@core/flex/pathFile";
import { useEditorStore, type DocTree } from "../stores/editor";
import { useLibraryStore } from "../stores/library";
import { colorLabel, cssColor } from "../colors";
import { Eye, EyeOff, X } from "lucide-vue-next";
import { cmdKey, openContextMenu, type MenuEntry, type MenuItem } from "../contextMenu";
import { selectionItems, stepEdgeItems } from "../menus";
import { stableComputed } from "../stable";

/**
 * The model as a tree: the main model's parts
 * in file order, with submodels expandable to show what they contain, at any
 * depth, and a header for each building step. Steps are numbered across the
 * whole model in build order (a submodel's steps come before the step that
 * places it: see core/document/buildOrder.ts), and clicking one shows the
 * model up to it, editing the file it is a step of. Submodel rows rename,
 * copy, clone and delete their submodel; submodels the model doesn't use are listed
 * at the end. Selecting here and in the viewport
 * is the same selection. Rows of the submodel being edited are the
 * selectable ones; clicking a row elsewhere edits the submodel it is in, and
 * double-clicking a submodel edits it. The eye on a row hides or shows it.
 * Rows of the file being edited can be dragged to reorder them, into
 * another step, or into another submodel or a step of one (see dropWhere). Right-clicking a row, a step or the list opens a menu of
 * what can be done to it (and to the selection). Only the rows in sight are drawn, so models of any size
 * list quickly.
 */
const store = useEditorStore();
const library = useLibraryStore();
onMounted(() => library.load());

interface PartRow {
  kind: "part";
  id: number;
  file: string;
  color: number;
  depth: number;
  /** A submodel of the document (expandable), not a part. */
  submodel: boolean;
  /** The submodel's file key (submodel rows). */
  subKey: string | null;
  /** In the context being edited (selectable as it is). */
  top: boolean;
  key: string;
  /** Reference ids from the main model down to the file this row is in. */
  parent: number[];
  /** Hidden itself, or inside something hidden. */
  hidden: "itself" | "inside" | null;
  /** Its building step (of the whole model). */
  step: number;
  /** In a step after the one shown (so not drawn). */
  later: boolean;
}
interface StepRow {
  kind: "step";
  /** Of the whole model. */
  step: number;
  /** As shown: "11", or "9.3.2" in dot notation. */
  label: string;
  /** Of its file. */
  local: number;
  /** Its rows are folded away. */
  collapsed: boolean;
  /** How many parts and submodel copies the step adds. */
  parts: number;
  depth: number;
  top: boolean;
  key: string;
  /** The step shown. */
  current: boolean;
}
/** A submodel the model doesn't use (listed after the tree), or the heading over them. */
interface UnusedRow {
  kind: "unused";
  key: string;
  subKey: string | null;
  name: string;
  depth: 0;
  top: false;
}
type Row = PartRow | StepRow | UnusedRow;

/** Every row's height (CSS pixels): fixed, so only the rows in sight need drawing. */
const ROW = 20;
/** Rows drawn beyond the edges of the list, so a quick scroll doesn't show gaps. */
const OVERSCAN = 12;

const mod = navigator.platform.startsWith("Mac") ? "⌘" : "Ctrl+";
const submodels = stableComputed(() => {
  void store.rev;
  return store.editor?.submodels() ?? [];
});
const usesOf = computed(() => new Map(submodels.value.map((s) => [s.key, s.uses])));

/**
 * The folding is kept with the document (see DocTree in stores/editor), so
 * each tab keeps its own, and a document reopens folded as it was left:
 * which submodel rows are open; whether steps are folded unless opened (the
 * start, and after Fold All) or open unless folded (after Unfold All); and
 * the step headers (by row key) opened or folded since.
 */
const spareTree: DocTree = { expanded: new Set(), foldByDefault: true, toggled: new Set(), scrollTop: 0, restored: 0 };
const tree = computed(() => store.activeDoc?.tree ?? spareTree);
const expanded = computed({ get: () => tree.value.expanded, set: (s) => (tree.value.expanded = s) });
const foldByDefault = computed({ get: () => tree.value.foldByDefault, set: (f) => (tree.value.foldByDefault = f) });
const toggled = computed({ get: () => tree.value.toggled, set: (s) => (tree.value.toggled = s) });
const isFolded = (key: string) => foldByDefault.value !== toggled.value.has(key);
/** The step header (row key) over each part row's key, folded or not: to unfold the step of a part selected in a view. */
let stepKeyOf = new Map<string, string>();

const rows = stableComputed<Row[]>(() => {
  void store.rev;
  const doc = store.document;
  const ed = store.editor;
  if (!doc || !ed) return [];
  const files = new Map(doc.files.map((f) => [f.key, f]));
  const order = ed.buildOrder();
  const headers = order.steps.length > 1;
  const out: Row[] = [];
  const stepKeys = new Map<string, string>();
  const context = store.context.join("/");
  const shown = store.currentStep;
  const walk = (fileKey: string, depth: number, prefix: string, parent: number[]) => {
    const f = files.get(fileKey);
    if (!f || depth > 16) return;
    const top = parent.join("/") === context;
    const { count } = stepsOf(f.lines);
    let local = 1;
    let head = null as StepRow | null;
    const header = () => {
      const step = globalStep(order, f.key, local) ?? local;
      if (!headers) return;
      const key = `${prefix}#${local}`;
      head = {
        kind: "step",
        step,
        label: ed.stepLabel(step),
        local,
        depth,
        top,
        key,
        current: shown === step,
        collapsed: isFolded(key),
        parts: 0,
      };
      out.push(head);
    };
    header();
    // LSynth's constraints aren't parts of the model (see core/document/lsynth.ts).
    const constraints = lsynthConstraints(f);
    for (const l of f.lines) {
      if (l.kind === "ref" && constraints.has(l)) continue;
      if (l.kind !== "ref") {
        if (isStepLine(l) && local < count) {
          local++;
          header();
        }
        continue;
      }
      const r = l as PartRef;
      const key = `${prefix}/${r.id}`;
      if (head) {
        head.parts++;
        stepKeys.set(key, head.key);
        if (head.collapsed) continue;
      }
      const sub = files.get(normaliseName(r.file));
      const submodel = !!sub && sub !== doc.files[0] && !actsAsPart(sub);
      const path = key.slice(1);
      const hidden = ed.isHiddenItself(path) ? "itself" : ed.isHidden(path) ? "inside" : null;
      const later = ed.pastStep(path);
      const step = order.addedAt.get(r.id) ?? 1;
      out.push({
        kind: "part",
        id: r.id,
        // A submodel by its own name (its 0 FILE line), whatever case the reference spells it in.
        // A flexible part as the library part it is.
        file: submodel ? sub!.name : shownPart(doc, r.file),
        color: r.color,
        depth,
        submodel,
        subKey: submodel ? sub!.key : null,
        top,
        key,
        parent,
        hidden,
        step,
        later,
      });
      if (submodel && expanded.value.has(key)) walk(sub!.key, depth + 1, key, [...parent, r.id]);
    }
  };
  walk(doc.files[0].key, 0, "", []);
  stepKeyOf = stepKeys;
  const unused = submodels.value.filter((s) => s.uses === 0);
  if (unused.length) {
    out.push({ kind: "unused", key: "#unused", subKey: null, name: "Unused submodels", depth: 0, top: false });
    for (const s of unused) out.push({ kind: "unused", key: `#unused/${s.key}`, subKey: s.key, name: s.name, depth: 0, top: false });
  }
  return out;
});

/** The parts and submodel copies of the file being edited, folded steps' included. */
const topCount = computed(() => {
  void store.rev;
  return store.editor?.steps().stepOf.size ?? 0;
});
const selected = computed(() => new Set(store.selection));

function describe(row: PartRow) {
  return library.describe(row.file);
}

/** How many copies of a submodel row's file the model uses (a submodel's row shows "×3" for more than one). */
const copiesOf = (row: PartRow) => usesOf.value.get(row.subKey!) ?? 1;

/** A row's name, without its extension. */
const rowName = (row: PartRow | UnusedRow) => (row.kind === "part" ? row.file : row.name).replace(/\.(dat|ldr)$/i, "");

/** Folds a step's rows away, or unfolds them. */
function toggleStep(row: StepRow) {
  const s = new Set(toggled.value);
  if (s.has(row.key)) s.delete(row.key);
  else s.add(row.key);
  toggled.value = s;
}

/** Unfolds step headers (by row key). */
function unfold(keys: string[]) {
  const folded = keys.filter(isFolded);
  if (!folded.length) return;
  const s = new Set(toggled.value);
  for (const k of folded) {
    if (s.has(k)) s.delete(k);
    else s.add(k);
  }
  toggled.value = s;
}

/** Folds every step (fold: true), or unfolds them all. */
function foldAll(fold: boolean) {
  foldByDefault.value = fold;
  toggled.value = new Set();
}

/** Unfolds the step a part row (by key) is in, if it is folded. */
function unfoldStepOf(key: string) {
  const step = stepKeyOf.get(key);
  if (step) unfold([step]);
}

/**
 * Unfolds the steps a row is in, from the main model down (by reference
 * ids). Each level's rows are only listed once the level above is unfolded,
 * so the list is worked out again at each.
 */
function revealPath(ids: readonly number[]) {
  let key = "";
  ids.forEach((id, i) => {
    key += `/${id}`;
    void rows.value; // lists this level's rows (and the steps they are in)
    unfoldStepOf(key);
    // Open the submodels on the way down.
    if (i < ids.length - 1 && !expanded.value.has(key)) expanded.value = new Set([...expanded.value, key]);
  });
}

// Show the rows of the submodel being edited.
watch(
  () => store.context.join("/"),
  () => {
    const s = new Set(expanded.value);
    let key = "";
    for (const id of store.context) s.add((key += `/${id}`));
    expanded.value = s;
  },
  { immediate: true },
);

// The copy being edited, and the step shown, are unfolded, so their parts can be seen.
watch(
  () => [store.currentStep, store.context.join("/")] as const,
  () => {
    revealPath(store.context);
    const current = rows.value.filter((r): r is StepRow => r.kind === "step" && r.current && r.top).map((r) => r.key);
    unfold(current);
  },
  { immediate: true },
);

function toggle(row: PartRow) {
  const s = new Set(expanded.value);
  if (s.has(row.key)) s.delete(row.key);
  else s.add(row.key);
  expanded.value = s;
}

let anchor: number | null = null;
function click(row: PartRow, e: MouseEvent) {
  const ed = store.editor;
  if (!ed) return;
  if (!row.top) {
    // A row in another submodel (or further out): edit the submodel it's in, with it selected.
    anchor = row.id;
    ed.setContext(row.parent, [row.id]);
    if (ed.pastStep(row.key.slice(1))) ed.setStep(row.step);
    return;
  }
  // A part of a later step: show its step, so it can be seen (it is a step of this file).
  if (row.later) ed.setStep(row.step);
  if (e.shiftKey && anchor !== null) {
    // Range from the last clicked row.
    const tops = rows.value.filter((r): r is PartRow => r.kind === "part" && r.top).map((r) => r.id);
    const [a, b] = [tops.indexOf(anchor), tops.indexOf(row.id)].sort((x, y) => x - y);
    ed.select(tops.slice(a, b + 1), e.metaKey || e.ctrlKey ? "add" : "replace");
    return;
  }
  anchor = row.id;
  ed.select([row.id], e.metaKey || e.ctrlKey ? "toggle" : "replace");
}

function clickStep(row: StepRow) {
  store.editor?.setStep(row.current ? null : row.step);
}

// ---- Submodel tools: rename, add a copy, clone, delete ----

/** The row being renamed (its key), the name typed, and what's wrong with it. */
const renaming = ref<{ row: string; subKey: string; name: string } | null>(null);
const draft = ref("");
const problem = ref<string | null>(null);
const renameInput = ref<HTMLInputElement[]>();

async function startRename(row: PartRow | UnusedRow) {
  const s = submodels.value.find((x) => x.key === row.subKey);
  if (!s) return;
  renaming.value = { row: row.key, subKey: s.key, name: s.name };
  draft.value = s.name.replace(/\.ldr$/i, "");
  problem.value = null;
  await nextTick();
  renameInput.value?.[0]?.select();
}
function onRenameInput() {
  problem.value = renaming.value ? (store.editor?.submodelNameProblem(renaming.value.subKey, draft.value) ?? null) : null;
}
function commitRename() {
  if (!renaming.value || !store.editor) return;
  const p = store.editor.renameSubmodel(renaming.value.subKey, draft.value);
  if (p) {
    problem.value = p;
    return;
  }
  renaming.value = null;
}
function cancelRename() {
  renaming.value = null;
  problem.value = null;
}
const subName = (row: PartRow | UnusedRow) => submodels.value.find((x) => x.key === row.subKey)?.name ?? "";
function copiesTitle(row: PartRow | UnusedRow) {
  const uses = usesOf.value.get(row.subKey!) ?? 0;
  return uses ? `Delete it, and its ${uses === 1 ? "copy" : `${uses} copies`}` : "Delete it";
}

// ---- Only the rows in sight are drawn ----

const scroller = ref<HTMLElement>();
const scrollTop = ref(0);
const height = ref(400);
const first = computed(() => Math.max(0, Math.floor(scrollTop.value / ROW) - OVERSCAN));
const visible = computed(() => rows.value.slice(first.value, Math.ceil((scrollTop.value + height.value) / ROW) + OVERSCAN));

let resizer: ResizeObserver | null = null;
watch(scroller, (el) => {
  resizer?.disconnect();
  if (!el) return;
  height.value = el.clientHeight;
  scrollTop.value = el.scrollTop;
  resizer = new ResizeObserver(() => (height.value = el.clientHeight));
  resizer.observe(el);
});
onBeforeUnmount(() => resizer?.disconnect());

function onScroll(e: Event) {
  scrollTop.value = (e.target as HTMLElement).scrollTop;
  tree.value.scrollTop = scrollTop.value;
}

// Another document in front, or this one's state put back: scroll as it was left (once its rows are drawn).
watch(
  () => [store.activeDocId, tree.value.restored] as const,
  async () => {
    const at = tree.value.scrollTop;
    await nextTick();
    requestAnimationFrame(() => {
      if (scroller.value) scroller.value.scrollTop = at;
    });
  },
);

/**
 * Scrolls a row (by index) into view, if it isn't: by as little as it takes,
 * or, given `atTop`, to the top with that many rows above it.
 */
function scrollToRow(i: number, atTop?: number) {
  const el = scroller.value;
  if (!el || i < 0) return;
  const y = i * ROW;
  const out = y < el.scrollTop || y + ROW > el.scrollTop + el.clientHeight;
  if (!out) return;
  if (atTop !== undefined) el.scrollTop = Math.max(0, y - atTop * ROW);
  else if (y < el.scrollTop) el.scrollTop = y;
  else el.scrollTop = y + ROW - el.clientHeight;
}

/** The first selected row of the file being edited, in tree order. */
const firstSelected = () => rows.value.findIndex((r) => r.kind === "part" && r.top && selected.value.has(r.id));

// Keep the selection in view when it changes (in a view, the Parts List, a menu…).
watch(
  () => store.selection.join(","),
  async () => {
    const sel = store.selection;
    if (!sel.length) return;
    // In folded steps: unfold them (and those they are in), to show the parts.
    for (const id of sel) revealPath([...store.context, id]);
    // Once the list has grown to take the rows unfolded: before, the scroll would stop at its old end.
    await nextTick();
    scrollToRow(firstSelected());
  },
);

// The selected parts moving in the list (Move to Top or Bottom of Step, a drag, an undo of
// one): follow them, so the top of the set shows, with as much of it as fits below.
watch(
  () => {
    void store.rev;
    return [store.context.join("/"), store.selection.join(","), store.editor?.selectionLines().join(",") ?? ""] as const;
  },
  async ([context, selection, lines], old) => {
    if (!old || context !== old[0] || selection !== old[1] || lines === old[2] || !lines) return;
    for (const id of store.selection) revealPath([...store.context, id]);
    await nextTick();
    const el = scroller.value;
    const first = firstSelected();
    if (!el || first < 0) return;
    let last = first;
    rows.value.forEach((r, i) => {
      if (r.kind === "part" && r.top && selected.value.has(r.id)) last = i;
    });
    const shown = first * ROW >= el.scrollTop && (last + 1) * ROW <= el.scrollTop + el.clientHeight;
    if (!shown) el.scrollTop = Math.max(0, (first - 1) * ROW);
  },
);

// Entering a submodel (or leaving one): bring its rows into view, the selection's if there is one.
watch(
  () => store.context.join("/"),
  async () => {
    await nextTick();
    const sel = firstSelected();
    if (sel >= 0) scrollToRow(sel);
    // With the submodel's own row above them, where there is one.
    else
      scrollToRow(
        rows.value.findIndex((r) => r.kind === "part" && r.top),
        1,
      );
  },
);

// ---- Dragging rows of the file being edited to reorder them ----

const ROWS_TYPE = "application/x-bricked-rows";
const dragging = ref<number[] | null>(null);
/** Where a drop would go: the row's key, and before or after it (a step header: into that step). */
const dropAt = ref<{ key: string; where: "before" | "after" | "into" } | null>(null);

function dragStart(row: PartRow, e: DragEvent) {
  if (!row.top || !e.dataTransfer) return;
  // The selection, if the row is in it (in file order); else just the row.
  dragging.value = selected.value.has(row.id)
    ? rows.value.filter((r): r is PartRow => r.kind === "part" && r.top && selected.value.has(r.id)).map((r) => r.id)
    : [row.id];
  e.dataTransfer.effectAllowed = "move";
  e.dataTransfer.setData(ROWS_TYPE, dragging.value.join(","));
}

/**
 * Where a drop on a row would put the rows dragged, or null if it can't take them:
 * - rows of the file being edited: before or after them, and into a step header (that step);
 * - into a submodel: the middle of its row in the file being edited, anywhere on a row of it
 *   further in, or an unused submodel's row (the end of its last step);
 * - a step header of another file: that step of it.
 * Hidden submodels and steps after the one shown take drops too.
 */
function dropWhere(row: Row, e: DragEvent): "before" | "after" | "into" | null {
  if (row.kind === "step") return "into";
  if (row.kind === "unused") return row.subKey ? "into" : null;
  if (!row.top) return row.submodel ? "into" : null;
  if (row.submodel && dragging.value?.includes(row.id)) return e.offsetY < ROW / 2 ? "before" : "after";
  if (row.submodel && e.offsetY > ROW / 4 && e.offsetY < (ROW * 3) / 4) return "into";
  return e.offsetY < ROW / 2 ? "before" : "after";
}

function dragOver(row: Row, e: DragEvent) {
  if (!dragging.value) return;
  const where = dropWhere(row, e);
  if (!where) return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
  if (dropAt.value?.key !== row.key || dropAt.value.where !== where) dropAt.value = { key: row.key, where };
}

/** The copy a step header's file is seen through: reference ids from the main model (its key, before the #). */
const stepPath = (row: StepRow) => row.key.slice(0, row.key.lastIndexOf("#")).split("/").filter(Boolean).map(Number);

function drop(row: Row, e: DragEvent) {
  const ids = dragging.value;
  const at = dropAt.value;
  dragEnd();
  const ed = store.editor;
  if (!ids || !at || at.key !== row.key || !ed) return;
  e.preventDefault();
  let problem: string | null = null;
  if (row.kind === "step" && row.top) ed.moveRefs(ids, { stepStart: row.local });
  else if (row.kind === "step") problem = ed.moveRefsInto(ids, { path: stepPath(row), step: row.local });
  else if (row.kind === "unused") problem = ed.moveRefsInto(ids, { path: null, fileKey: row.subKey! });
  else if (at.where === "into") problem = ed.moveRefsInto(ids, { path: [...row.parent, row.id] });
  else ed.moveRefs(ids, at.where === "before" ? { before: row.id } : { after: row.id });
  if (problem) ed.onBlocked(problem);
}

function dragEnd() {
  dragging.value = null;
  dropAt.value = null;
}

/** What a step header's delete button removes. */
function stepDeleteTitle(row: StepRow) {
  const parts = row.parts === 0 ? "" : row.parts === 1 ? " and its part" : ` and its ${row.parts} parts`;
  if (row.top) return `Delete this step${parts}`;
  // A step of another file: every copy of it changes.
  const name = store.editor?.stepInfo(row.step)?.name.replace(/\.ldr$/i, "");
  return `Delete this step${parts} from ${name} (in every copy of it)`;
}

/** What the delete button on a row removes. */
function deleteTitle(row: PartRow) {
  const what = row.submodel ? "this copy of the submodel" : "this part";
  if (row.top) return `Delete ${what}`;
  // A row inside a submodel: its file changes, so every copy of it does.
  const file = row.parent.length ? store.editor?.fileOfRef(row.parent.at(-1)!) : null;
  return file ? `Delete ${what} from ${file.replace(/\.ldr$/i, "")} (in every copy of it)` : `Delete ${what}`;
}

function rowClass(row: PartRow | UnusedRow) {
  if (row.kind === "unused") return "unused";
  return {
    selected: row.top && selected.value.has(row.id),
    inner: !row.top,
    hidden: !!row.hidden,
    later: row.later,
    // The copy being edited.
    editing: row.submodel && row.key.slice(1) === store.context.join("/"),
  };
}
// ---- Right-click menus ----

/** A part or submodel row: selects it (as a click would) unless it is selected, then the selection's commands. */
function partMenu(row: PartRow, e: MouseEvent) {
  const ed = store.editor;
  if (!ed) return;
  if (!row.top) {
    // In another submodel: edit that one, with the row selected (as clicking it does).
    ed.setContext(row.parent, [row.id]);
  } else if (!selected.value.has(row.id)) {
    anchor = row.id;
    ed.select([row.id]);
  }
  const path = row.key.slice(1);
  // The selection's commands first, with Hide (or Show) for this row (and the rest of the selection, when it is part of one).
  const hide: MenuItem =
    row.hidden === "inside"
      ? { label: "Show (Inside a Hidden Submodel)", disabled: true }
      : row.hidden
        ? { label: "Show", run: () => ed.setHidden(path, false) }
        : { label: store.selection.length > 1 ? "Hide Selected" : "Hide", shortcut: "H", run: () => store.command("hide-selected") };
  const items: MenuEntry[] = selectionItems(store, { hide, edit: false });
  if (row.subKey) {
    const key = row.subKey;
    const name = subName(row).replace(/\.ldr$/i, "");
    items.push(
      "-",
      { label: `Edit ${name}`, run: () => ed.setContext([...row.parent, row.id], []) },
      { label: "Rename Submodel…", run: () => void startRename(row) },
      { label: "Add a Copy", run: () => void ed.addSubmodelCopy(key) },
      // This copy becomes a submodel of its own, to change apart from the other copies.
      { label: "Clone", run: () => void ed.cloneSubmodelCopy(row.id) },
      { label: `Delete ${name} and ${copiesWord(key)}`, run: () => ed.deleteSubmodel(key), danger: true },
    );
  }
  if (row.later) items.push("-", { label: `Show Up to Step ${ed.stepLabel(row.step)}`, run: () => ed.setStep(row.step) });
  // Last, within its step.
  items.push("-", ...stepEdgeItems(store));
  openContextMenu(e, items);
}

/** "its copy" or "its 3 copies" of a submodel (by file key). */
function copiesWord(key: string) {
  const uses = usesOf.value.get(key) ?? 0;
  return uses === 1 ? "Its Copy" : `Its ${uses} Copies`;
}

/** A step header: show it, fold it, add and remove steps around it, and move the selection into it. */
function stepMenu(row: StepRow, e: MouseEvent) {
  const ed = store.editor;
  if (!ed) return;
  // Steps are added and removed around the step shown: show this one first.
  const at = (c: Parameters<typeof store.command>[0]) => () => {
    ed.setStep(row.step);
    store.command(c);
  };
  const sel = row.top ? store.selection : [];
  openContextMenu(e, [
    row.current
      ? { label: "Show All Steps", run: () => ed.setStep(null) }
      : { label: `Show Up to Step ${row.label}`, run: () => ed.setStep(row.step) },
    { label: row.collapsed ? "Unfold" : "Fold", run: () => toggleStep(row) },
    { label: "Unfold All Steps", run: () => foldAll(false) },
    { label: "Fold All Steps", run: () => foldAll(true) },
    "-",
    { label: "Insert Step Before", run: at("step-insert-before") },
    { label: "Insert Step After", run: at("step-insert-after") },
    { label: "Remove Step", run: at("step-remove"), disabled: store.stepCount < 2, danger: true },
    { label: row.parts ? "Delete Step and Its Parts" : "Delete Step", run: () => ed.deleteStep(row.step), danger: true },
    "-",
    {
      label: sel.length > 1 ? `Move ${sel.length} Selected Parts Here` : "Move Selected Part Here",
      run: () => ed.moveRefs(sel, { stepStart: row.local }),
      disabled: sel.length === 0,
    },
  ]);
}

/** A submodel the model doesn't use. */
function unusedMenu(row: UnusedRow, e: MouseEvent) {
  const ed = store.editor;
  const key = row.subKey;
  if (!ed || !key) return;
  openContextMenu(e, [
    { label: "Rename Submodel…", run: () => void startRename(row) },
    { label: "Add a Copy", run: () => void ed.addSubmodelCopy(key) },
    { label: "Clone", run: () => void ed.cloneSubmodel(key) },
    "-",
    { label: "Delete Submodel", run: () => ed.deleteSubmodel(key), danger: true },
  ]);
}

/** The list away from the rows. */
function listMenu(e: MouseEvent) {
  openContextMenu(e, [
    { label: "New Submodel", run: () => store.command("submodel-new") },
    { label: "Paste", shortcut: cmdKey("V"), run: () => void store.pasteParts() },
    { label: "Select All", shortcut: cmdKey("A"), run: () => store.command("select-all") },
    "-",
    { label: "Unfold All Steps", run: () => foldAll(false) },
    { label: "Fold All Steps", run: () => foldAll(true) },
  ]);
}

const dropClass = (row: Row) => (dropAt.value?.key === row.key ? `drop-${dropAt.value.where}` : "");
</script>

<template>
  <div class="panel tree">
    <p v-if="!store.editor" class="muted empty">No model is open.</p>
    <template v-else>
      <div class="header">
        <strong>{{ store.title }}</strong>
        <span class="muted count">{{ topCount }} items</span>
        <button class="fold" aria-label="Unfold all steps" title="Unfold every step" @click="foldAll(false)">
          <ChevronsUpDown :size="15" />
        </button>
        <button class="fold" aria-label="Fold all steps" title="Fold every step away, showing only their headers" @click="foldAll(true)">
          <ChevronsDownUp :size="15" />
        </button>
      </div>
      <div class="actions">
        <button
          class="new"
          title="A new, empty submodel, placed in the model and opened for editing"
          @click="store.command('submodel-new')"
        >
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
      <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
      <p v-if="rows.length === 0" class="muted empty">The model is empty. Drag parts in from the part library.</p>
      <div ref="scroller" class="scroller" @scroll="onScroll" @contextmenu="listMenu">
        <div class="spacer" :style="{ height: `${rows.length * ROW}px` }">
          <ul aria-label="Model tree" :style="{ transform: `translateY(${first * ROW}px)` }">
            <template v-for="row in visible" :key="row.key">
              <li
                v-if="row.kind === 'step'"
                class="step"
                :class="[{ current: row.current, inner: !row.top }, dropClass(row)]"
                :style="{ paddingLeft: `${8 + row.depth * 14}px` }"
                :title="row.current ? 'Show every step' : `Show the model up to step ${row.step}`"
                @click="clickStep(row)"
                @contextmenu="stepMenu(row, $event)"
                @dragover="dragOver(row, $event)"
                @dragleave="dropAt?.key === row.key && (dropAt = null)"
                @drop="drop(row, $event)"
              >
                <span
                  class="twisty"
                  :title="row.collapsed ? 'Show this step\'s parts' : 'Fold this step\'s parts away'"
                  :aria-label="row.collapsed ? `Unfold step ${row.step}` : `Fold step ${row.step}`"
                  :aria-expanded="!row.collapsed"
                  role="button"
                  @click.stop="toggleStep(row)"
                  ><ChevronRight v-if="row.collapsed" :size="16" /><ChevronDown v-else :size="16"
                /></span>
                <span class="label" :title="`Step ${row.label}`"
                  ><Footprints class="kind" :size="12" aria-hidden="true" /><span class="sr">Step </span>{{ row.label }}</span
                >
                <span v-if="row.collapsed" class="folded">{{ row.parts === 1 ? "1 part" : `${row.parts} parts` }}</span>
                <button
                  class="delete step-delete"
                  :title="stepDeleteTitle(row)"
                  :aria-label="`Delete step ${row.label}`"
                  @click.stop="store.editor?.deleteStep(row.step)"
                  @dblclick.stop
                >
                  <X :size="13" />
                </button>
              </li>
              <li v-else-if="row.kind === 'unused' && !row.subKey" class="section muted" @contextmenu.prevent.stop>{{ row.name }}</li>
              <li
                v-else
                class="part"
                :data-id="row.kind === 'part' && row.top ? row.id : undefined"
                :data-key="row.subKey ?? undefined"
                :class="[rowClass(row), dropClass(row)]"
                :style="{ paddingLeft: `${8 + row.depth * 14}px` }"
                :draggable="row.kind === 'part' && row.top"
                @click="row.kind === 'part' && click(row, $event)"
                @contextmenu="row.kind === 'part' ? partMenu(row, $event) : unusedMenu(row, $event)"
                @dblclick="row.kind === 'part' && row.submodel && store.editor?.setContext([...row.parent, row.id], [])"
                @dragstart="row.kind === 'part' && dragStart(row, $event)"
                @dragover="dragOver(row, $event)"
                @dragleave="dropAt?.key === row.key && (dropAt = null)"
                @drop="drop(row, $event)"
                @dragend="dragEnd"
              >
                <template v-if="row.kind === 'part'">
                  <span
                    class="twisty"
                    :role="row.submodel ? 'button' : undefined"
                    :aria-label="row.submodel ? (expanded.has(row.key) ? `Close ${row.file}` : `Open ${row.file}`) : undefined"
                    :aria-expanded="row.submodel ? expanded.has(row.key) : undefined"
                    @click.stop="row.submodel && toggle(row)"
                    ><template v-if="row.submodel"
                      ><ChevronDown v-if="expanded.has(row.key)" :size="16" /><ChevronRight v-else :size="16" /></template
                  ></span>
                  <span
                    class="swatch"
                    :title="colorLabel(library.colorOf(row.color), row.color)"
                    :style="{ background: cssColor(library.colorOf(row.color)) }"
                  />
                </template>
                <input
                  v-if="renaming?.row === row.key"
                  ref="renameInput"
                  v-model="draft"
                  class="rename"
                  :aria-label="`New name for ${renaming.name}`"
                  :aria-invalid="!!problem"
                  @click.stop
                  @dblclick.stop
                  @input="onRenameInput"
                  @keydown.enter.prevent="commitRename"
                  @keydown.esc.prevent.stop="cancelRename"
                  @blur="problem ? cancelRename() : commitRename()"
                />
                <template v-else>
                  <Boxes v-if="row.subKey" class="kind" :size="13" aria-hidden="true" />
                  <span class="file" :title="rowName(row)">{{ rowName(row) }}</span>
                  <!-- A submodel: its icon says so ("Submodel" for screen readers), and how many copies there are. -->
                  <span
                    v-if="row.kind === 'part' && row.submodel"
                    class="desc muted"
                    :title="copiesOf(row) > 1 ? `Submodel, ${copiesOf(row)} copies` : 'Submodel'"
                    ><span class="sr">Submodel, </span
                    ><template v-if="copiesOf(row) > 1">×{{ copiesOf(row) }}<span class="sr"> copies</span></template></span
                  >
                  <span v-else class="desc muted" :title="row.kind === 'part' ? describe(row) : undefined">{{
                    row.kind === "part" ? describe(row) : "unused"
                  }}</span>
                </template>
                <!-- At the row's right edge, over the end of its text if the panel is narrow (see .buttons). -->
                <span class="buttons">
                  <span v-if="row.subKey" class="tools">
                    <button
                      :aria-label="`Rename ${subName(row)}`"
                      title="Rename the submodel"
                      @click.stop="startRename(row)"
                      @dblclick.stop
                    >
                      <Pencil :size="13" />
                    </button>
                    <button
                      :aria-label="`Add a copy of ${subName(row)}`"
                      title="Add a copy to the file being edited"
                      @click.stop="store.editor?.addSubmodelCopy(row.subKey)"
                      @dblclick.stop
                    >
                      <Plus :size="13" />
                    </button>
                    <button
                      :aria-label="`Delete ${subName(row)}`"
                      :title="copiesTitle(row)"
                      @click.stop="store.editor?.deleteSubmodel(row.subKey)"
                      @dblclick.stop
                    >
                      <Trash2 :size="13" />
                    </button>
                  </span>
                  <button
                    v-if="row.kind === 'part'"
                    class="delete"
                    :title="deleteTitle(row)"
                    :aria-label="row.submodel ? `Delete this copy of ${row.file}` : `Delete ${row.file}`"
                    @click.stop="store.editor?.deleteRefs([row.id])"
                    @dblclick.stop
                  >
                    <X :size="13" />
                  </button>
                  <button
                    v-if="row.kind === 'part'"
                    class="eye"
                    :class="{ off: row.hidden }"
                    :disabled="row.hidden === 'inside'"
                    :title="row.hidden === 'inside' ? 'Inside a hidden submodel: show that to show this' : row.hidden ? 'Show' : 'Hide'"
                    :aria-label="row.hidden ? `Show ${row.file}` : `Hide ${row.file}`"
                    @click.stop="store.editor?.setHidden(row.key.slice(1), !row.hidden)"
                    @dblclick.stop
                  >
                    <EyeOff v-if="row.hidden" :size="13" />
                    <Eye v-else :size="13" />
                  </button>
                </span>
              </li>
            </template>
          </ul>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.tree {
  display: flex;
  flex-direction: column;
  padding: 0;
}
.header {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 8px;
  border-bottom: 1px solid var(--border);
}
.header .count {
  margin-left: auto;
}
.fold {
  display: grid;
  place-items: center;
  padding: 1px 3px;
  border: none;
  border-radius: 3px;
  background: none;
  color: var(--muted);
}
.fold:hover {
  color: var(--text);
  background: rgba(255, 255, 255, 0.08);
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  padding: 6px 8px;
  border-bottom: 1px solid var(--border);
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
.problem {
  margin: 0;
  padding: 4px 8px;
  color: #ff8a8d;
  font-size: 11px;
}
li {
  user-select: none; /* double-clicking a row enters a submodel; it shouldn't select text */
}
.scroller {
  flex: 1;
  min-height: 0;
  overflow: auto;
}
.spacer {
  position: relative;
}
ul {
  position: absolute;
  inset: 0 0 auto 0;
  margin: 0;
  padding: 0;
  list-style: none;
}
li {
  position: relative;
  display: flex;
  align-items: center;
  gap: 6px;
  box-sizing: border-box;
  height: 20px;
  padding: 0 8px;
  white-space: nowrap;
  overflow: hidden;
  cursor: default;
}
li.step {
  color: var(--muted);
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
li.step .folded {
  font-weight: 400;
  text-transform: none;
  letter-spacing: 0;
}
li.step.current {
  color: var(--accent);
}
li.later .file,
li.later .desc,
li.later .swatch {
  opacity: 0.45;
  font-style: italic;
}
/* Where a dragged row would land. */
li.drop-before {
  box-shadow: inset 0 2px 0 var(--accent);
}
li.drop-after {
  box-shadow: inset 0 -2px 0 var(--accent);
}
li.drop-into {
  background: var(--accent-dim);
}
li:hover {
  background: var(--hover);
}
li.selected {
  background: var(--accent-dim);
}
li.inner {
  opacity: 0.75;
}
li.hidden .file,
li.hidden .desc,
li.hidden .swatch {
  opacity: 0.4;
}
/*
 * A row's buttons (a submodel's tools, delete, the eye), pinned to its right
 * edge on the row's own background, so a narrow panel cuts the text short
 * rather than pushing them out of sight. They show on hover; a hidden row's
 * eye shows always.
 */
.buttons {
  position: absolute;
  inset: 0 0 0 auto;
  display: none;
  align-items: center;
  padding: 0 8px 0 4px;
  background: var(--panel);
}
li:hover .buttons,
li:focus-within .buttons,
.buttons:has(.eye.off) {
  display: flex;
}
li:hover .buttons {
  background: linear-gradient(var(--hover), var(--hover));
}
li.selected .buttons {
  background: linear-gradient(var(--accent-dim), var(--accent-dim)), var(--panel);
}
/* Not hovered, a hidden row shows only its eye. */
li:not(:hover):not(:focus-within) .buttons > :not(.eye) {
  display: none;
}
/* The eye: the right-most button. */
.eye {
  flex: none;
  display: grid;
  place-items: center;
  padding: 1px 3px;
  border: none;
  background: none;
  color: var(--muted);
  visibility: hidden;
}
li:hover .eye,
.eye.off {
  visibility: visible;
}
/* Delete: left of the eye, on hover. */
.delete {
  flex: none;
  display: grid;
  place-items: center;
  padding: 1px 3px;
  border: none;
  border-radius: 3px;
  background: none;
  color: var(--muted);
  visibility: hidden;
}
li:hover .delete {
  visibility: visible;
}
/* A step header has no eye: its delete button goes at the right on its own. */
.step-delete {
  margin-left: auto;
}
.delete:hover {
  color: #ff8a8d;
  background: rgba(255, 255, 255, 0.08);
}
.eye:disabled {
  opacity: 0.4;
}
/* The open and close arrows of submodels and steps: big enough to hit easily. */
.twisty {
  display: grid;
  place-items: center;
  width: 18px;
  height: 18px;
  margin-left: -4px;
  flex: none;
  border-radius: 3px;
  cursor: pointer;
  color: var(--muted);
}
.twisty[role="button"]:hover {
  color: var(--text);
  background: rgba(255, 255, 255, 0.08);
}
/*
 * The name, then the description filling what is left, so the buttons stay at
 * the right. Short of room, the description goes first, then the name is cut
 * short (its title has all of it).
 */
.file {
  flex: 0 1 auto;
  min-width: 2em;
  overflow: hidden;
  text-overflow: ellipsis;
}
.desc {
  flex: 1 1 0;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
/* What a row is (a submodel, a step), as an icon. */
.kind {
  flex: none;
  color: var(--muted);
}
li.step .label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
li.step.current .kind {
  color: var(--accent);
}
/* Text for screen readers only (an icon says it on screen). */
.sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.empty {
  padding: 0 8px;
}
li.section {
  margin-top: 4px;
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
li.editing {
  box-shadow: inset 2px 0 0 var(--accent);
}
/* A submodel row's tools: shown on hover, left of delete and the eye. */
.tools {
  display: flex;
  flex: none;
  visibility: hidden;
}
li:hover .tools,
li:focus-within .tools {
  visibility: visible;
}
.tools button {
  display: grid;
  place-items: center;
  padding: 1px 3px;
  border: none;
  border-radius: 3px;
  background: none;
  color: var(--muted);
}
.tools button:hover {
  color: var(--text);
  background: rgba(255, 255, 255, 0.08);
}
.rename {
  flex: 1;
  min-width: 0;
  height: 18px;
  font-size: 12px;
}
.rename[aria-invalid="true"] {
  outline: 1px solid #e5484d;
}
</style>
