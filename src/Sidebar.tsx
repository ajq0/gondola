import ChevronDown from "@lucide/solid/icons/chevron-down";
import ChevronRight from "@lucide/solid/icons/chevron-right";
import Copy from "@lucide/solid/icons/copy";
import Download from "@lucide/solid/icons/download";
import FolderPlus from "@lucide/solid/icons/folder-plus";
import Globe from "@lucide/solid/icons/globe";
import LoaderCircle from "@lucide/solid/icons/loader-circle";
import Pencil from "@lucide/solid/icons/pencil";
import Play from "@lucide/solid/icons/play";
import Plus from "@lucide/solid/icons/plus";
import Trash from "@lucide/solid/icons/trash";
import Upload from "@lucide/solid/icons/upload";
import X from "@lucide/solid/icons/x";
import List from "@lucide/solid/icons/list";
import { Dynamic, type JSX } from "@solidjs/web";
import { createSignal, flush, For, Show } from "solid-js";
import { find, move, type NewKind, type Place, type TreeNode, workflowsIn } from "./tree";

// The expanded folders, and workflows that show their steps, by id. Kept in
// this browser.
const expandedKey = "gondola.expanded";
function readExpanded() {
  try {
    return new Set<string>(JSON.parse(localStorage.getItem(expandedKey) ?? "[]"));
  } catch {
    return new Set<string>();
  }
}
const [expandedSignal, setExpandedSignal] = createSignal(readExpanded());
export const expanded = expandedSignal;
const setExpanded = (next: Set<string>) => {
  setExpandedSignal(next);
  // So a second change in the same tick builds on this one.
  flush();
  try {
    localStorage.setItem(expandedKey, JSON.stringify([...next]));
  } catch {}
};
// Expands these, e.g. a new folder, or a shown workflow and its folders.
export const expand = (ids: string[]) => {
  if (ids.some((id) => !expanded().has(id))) setExpanded(new Set([...expanded(), ...ids]));
};

const newKinds: [NewKind, string, typeof Plus][] = [
  ["workflow", "Workflow", List],
  ["request", "Request", Globe],
  ["folder", "Folder", FolderPlus],
];

// The node whose name is being edited. A new one starts so.
const [renaming, setRenaming] = createSignal<string>();
export const startRename = (id: string) => setRenaming(id);

// The tree and what can be done to it.
export type Tree = {
  nodes: TreeNode[];
  // The workflow or request whose step is shown, if any.
  shown: string | undefined;
  running: (id: string) => boolean;
  // A workflow's step list, or a note while it loads.
  steps: (id: string) => JSX.Element;
  // Shows a request's panel.
  onOpenRequest: (id: string) => void;
  // What a request talks to, once it's loaded; see schemeOf.
  requestScheme: (id: string) => string | undefined;
  onRunAll: (id: string) => void;
  // `folder` is where the new one goes, the top without it.
  onNew: (kind: NewKind, folder?: string) => void;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
  onMove: (id: string, place: Place) => void;
  // Downloads a node and everything under it as one file, see bundle.ts.
  onExport: (id: string) => void;
  // Adds an exported file's contents into `folder`, the top without it.
  onImport: (text: string, folder?: string) => void;
  // A step of a workflow, by the workflow's id and the step's name. Only
  // transforms and requests run.
  onRunStep: (workflow: string, step: string) => void;
  onDuplicateStep: (workflow: string, step: string) => void;
  onRemoveStep: (workflow: string, step: string) => void;
};

// A line of the context menu: an action, or text such as a question. An
// action that returns lines shows them in place of the menu, e.g. to ask
// before deleting; otherwise the menu closes.
type MenuLine = { label: string; icon: typeof Plus; danger?: boolean; run: () => MenuLine[] | void } | { text: string };

// Folders, workflows and requests in the order they were put in. A chevron
// expands a folder, or a workflow to list its steps; any number can be
// expanded. Folders only organise. Clicking a step, or a request, shows it.
//
// Right-clicking opens a menu of what can be done to the folder, workflow,
// request or step under the pointer, or of what to add at the top level.
//
// Dragging a folder or workflow onto the top or bottom half of a workflow
// puts it before or after that one; onto a folder puts it in, except its top
// quarter, which puts it before; onto the empty part of the sidebar puts it
// last at the top level. Steps don't drag and aren't a place to drop.
export function Sidebar(props: { tree: Tree }) {
  const toggle = (id: string) => {
    const next = new Set(expanded());
    if (!next.delete(id)) next.add(id);
    setExpanded(next);
  };

  // A plain variable, as drag events read it right after it's set, before a
  // signal would have its new value.
  let dragged: string | undefined;
  const [target, setTarget] = createSignal<Place>();
  const placeAt = (e: DragEvent): Place | undefined => {
    if (!(e.target instanceof Element) || e.target.closest(".tree-steps")) return;
    const row = e.target.closest<HTMLElement>("[data-id]");
    if (!row) return { into: undefined };
    const id = row.dataset.id!;
    const box = row.getBoundingClientRect();
    const y = (e.clientY - box.top) / box.height;
    if (row.dataset.folder !== undefined) return y < 0.25 ? { before: id } : { into: id };
    return y < 0.5 ? { before: id } : { after: id };
  };
  const endDrag = () => {
    dragged = undefined;
    setTarget();
  };
  // A file dragged in from outside isn't handled here; it goes on to the
  // workflow, which loads it into a JSON step.
  const onDragOver = (e: DragEvent) => {
    if (!dragged) return;
    e.stopPropagation();
    const place = placeAt(e);
    if (!place || !move(props.tree.nodes, dragged, place)) return setTarget();
    e.preventDefault();
    e.dataTransfer!.dropEffect = "move";
    setTarget(place);
  };
  const onDrop = (e: DragEvent) => {
    if (!dragged) return;
    e.preventDefault();
    e.stopPropagation();
    const id = dragged;
    const place = placeAt(e);
    endDrag();
    if (place && move(props.tree.nodes, id, place)) props.tree.onMove(id, place);
  };
  // "" is the top level.
  const dropMark = (id: string) => {
    const place = target();
    return {
      "drop-into": !!place && "into" in place && (place.into ?? "") === id,
      "drop-before": !!place && "before" in place && place.before === id,
      "drop-after": !!place && "after" in place && place.after === id,
    };
  };
  const startDrag = (e: DragEvent, node: TreeNode) => {
    e.dataTransfer!.setData("text/plain", node.name);
    e.dataTransfer!.effectAllowed = "move";
    dragged = node.id;
  };
  // A row being renamed doesn't drag, so selecting its text works.
  const canDrag = (node: TreeNode) => (renaming() === node.id ? "false" : "true");

  // Enter or leaving the field keeps the name, Esc drops it. An empty name
  // keeps the old one.
  const nameField = (node: TreeNode) => {
    let done = false;
    const finish = (name?: string) => {
      if (done) return;
      done = true;
      if (name && name !== node.name) props.tree.onRename(node.id, name);
      setRenaming();
    };
    return (
      <input
        class="tree-rename"
        value={node.name}
        spellcheck={false}
        ref={(input) =>
          requestAnimationFrame(() => {
            input.focus();
            input.select();
          })
        }
        onKeyDown={(e) => {
          if (e.key === "Enter") finish(e.currentTarget.value.trim());
          if (e.key === "Escape") finish();
        }}
        onBlur={(e) => finish(e.currentTarget.value.trim())}
      />
    );
  };
  // The icons and the name, or the field while it's renamed.
  const label = (node: TreeNode, icons: () => JSX.Element, onClick: () => void) => (
    <Show
      when={renaming() === node.id}
      fallback={
        <button class="tree-label" onClick={onClick}>
          {icons()}
          <span class="name">{node.name}</span>
        </button>
      }
    >
      <span class="tree-label">
        {icons()}
        {nameField(node)}
      </span>
    </Show>
  );
  const chevron = (id: string) => (
    <Show when={expanded().has(id)} fallback={<ChevronRight size={14} />}>
      <ChevronDown size={14} />
    </Show>
  );

  const deleteQuestion = (node: TreeNode) => {
    if (node.kind === "request") return `Delete the request ${node.name}?`;
    if (!node.children) return `Delete the workflow ${node.name}?`;
    const count = workflowsIn(node).length;
    if (!count) return `Delete the folder ${node.name}?`;
    return `Delete the folder ${node.name} and the ${count} workflow${count === 1 ? "" : "s"} in it?`;
  };
  // The context menu. One for the sidebar, placed at the pointer.
  const [menu, setMenu] = createSignal<MenuLine[]>([]);
  let menuElement!: HTMLDivElement;
  const openMenu = (e: MouseEvent, lines: MenuLine[]) => {
    e.preventDefault();
    setMenu(lines);
    flush();
    menuElement.style.left = `${e.clientX}px`;
    menuElement.style.top = `${e.clientY}px`;
    menuElement.showPopover();
    const box = menuElement.getBoundingClientRect();
    if (box.right > innerWidth - 8) menuElement.style.left = `${innerWidth - 8 - box.width}px`;
    if (box.bottom > innerHeight - 8) menuElement.style.top = `${innerHeight - 8 - box.height}px`;
    menuElement.querySelector("button")?.focus();
  };
  const runLine = (line: Extract<MenuLine, { run: unknown }>) => {
    const next = line.run();
    // Only lines; an async action's promise isn't a menu.
    if (!Array.isArray(next)) return menuElement.hidePopover();
    setMenu(next);
    flush();
    menuElement.querySelector("button")?.focus();
  };
  // A file input is the only way to open the file picker; it remembers which
  // folder the import goes into.
  let importInput!: HTMLInputElement;
  let importInto: string | undefined;
  const newLines = (folder?: string): MenuLine[] => [
    ...newKinds.map(([kind, text, icon]) => ({
      label: `New ${text.toLowerCase()}`,
      icon,
      run: () => props.tree.onNew(kind, folder),
    })),
    {
      label: "Import…",
      icon: Upload,
      run: () => {
        importInto = folder;
        importInput.click();
      },
    },
  ];
  const nodeLines = (node: TreeNode): MenuLine[] => {
    const lines = node.children ? newLines(node.id) : [];
    if (!node.children) {
      const label = node.kind === "request" ? "Send" : "Run every step";
      lines.push({ label, icon: Play, run: () => props.tree.onRunAll(node.id) });
    }
    lines.push({
      label: "Rename",
      icon: Pencil,
      run: () => {
        setRenaming(node.id);
      },
    });
    lines.push({ label: "Export", icon: Download, run: () => props.tree.onExport(node.id) });
    lines.push({
      label: "Delete…",
      icon: Trash,
      run: () => [
        { text: deleteQuestion(node) },
        { label: "Cancel", icon: X, run: () => {} },
        { label: "Delete", icon: Trash, danger: true, run: () => props.tree.onDelete(node.id) },
      ],
    });
    return lines;
  };
  const stepLines = (workflow: string, step: string, runs: boolean): MenuLine[] => [
    ...(runs ? [{ label: "Run step", icon: Play, run: () => props.tree.onRunStep(workflow, step) }] : []),
    { label: "Duplicate step", icon: Copy, run: () => props.tree.onDuplicateStep(workflow, step) },
    { label: "Remove step", icon: Trash, run: () => props.tree.onRemoveStep(workflow, step) },
  ];
  const onContextMenu = (e: MouseEvent) => {
    if (!(e.target instanceof Element) || e.target.closest("input")) return;
    if (e.target.closest(".context-menu")) return e.preventDefault();
    const step = e.target.closest<HTMLElement>("[data-step]");
    if (step) {
      const workflow = step.closest<HTMLElement>("[data-workflow]")!.dataset.workflow!;
      return openMenu(e, stepLines(workflow, step.dataset.step!, step.dataset.runs !== undefined));
    }
    if (e.target.closest(".tree-steps")) return;
    const row = e.target.closest<HTMLElement>("[data-id]");
    const node = row && find(props.tree.nodes, row.dataset.id!);
    openMenu(e, node ? nodeLines(node) : newLines());
  };

  // On hover, a workflow's or request's play; the rest is in the context menu.
  const actions = (node: TreeNode) => (
    <Show when={!node.children}>
      <span class="row-actions">
        <button
          title={node.kind === "request" ? "Send" : "Run every step"}
          onClick={() => props.tree.onRunAll(node.id)}
        >
          <Play size={14} />
        </button>
      </span>
    </Show>
  );

  const workflow = (node: TreeNode) => (
    <>
      <div
        class={["tree-row", "workflow", { shown: props.tree.shown === node.id }, dropMark(node.id)]}
        data-id={node.id}
        draggable={canDrag(node)}
        onDragStart={(e) => startDrag(e, node)}
      >
        {label(
          node,
          () => (
            <>
              {chevron(node.id)}
              <Show when={props.tree.running(node.id)}>
                <LoaderCircle size={14} class="spin" />
              </Show>
            </>
          ),
          () => toggle(node.id),
        )}
        {actions(node)}
      </div>
      <Show when={expanded().has(node.id)}>
        <div class="tree-steps" data-workflow={node.id}>
          {props.tree.steps(node.id)}
        </div>
      </Show>
    </>
  );

  // One row, no steps under it. The globe is where a workflow's chevron is,
  // and next to it what the request talks to.
  const request = (node: TreeNode) => (
    <div
      class={["tree-row", "workflow", { shown: props.tree.shown === node.id }, dropMark(node.id)]}
      data-id={node.id}
      draggable={canDrag(node)}
      onDragStart={(e) => startDrag(e, node)}
    >
      {label(
        node,
        () => (
          <>
            <Show when={props.tree.running(node.id)} fallback={<Globe size={14} />}>
              <LoaderCircle size={14} class="spin" />
            </Show>
            <Show when={props.tree.requestScheme(node.id)}>{(scheme) => <span class="scheme">{scheme()}</span>}</Show>
          </>
        ),
        () => props.tree.onOpenRequest(node.id),
      )}
      {actions(node)}
    </div>
  );

  const nodes = (list: TreeNode[]): JSX.Element => (
    <For each={list}>
      {(node) => (
        <Show when={node.children} fallback={node.kind === "request" ? request(node) : workflow(node)}>
          {(children) => (
            <>
              <div
                class={["tree-row", "folder", dropMark(node.id)]}
                data-folder
                data-id={node.id}
                draggable={canDrag(node)}
                onDragStart={(e) => startDrag(e, node)}
              >
                {label(
                  node,
                  () => chevron(node.id),
                  () => toggle(node.id),
                )}
                {actions(node)}
              </div>
              <Show when={expanded().has(node.id)}>
                <div class="tree-folder">{nodes(children())}</div>
              </Show>
            </>
          )}
        </Show>
      )}
    </For>
  );

  return (
    <nav
      class={["sidebar", { drop: dropMark("")["drop-into"] }]}
      onDragOver={onDragOver}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setTarget();
      }}
      onDrop={onDrop}
      onDragEnd={endDrag}
      onContextMenu={onContextMenu}
    >
      {nodes(props.tree.nodes)}
      <Show when={!props.tree.nodes.length}>
        <p class="empty">Right-click to add or import a workflow, request or folder.</p>
      </Show>
      <input
        ref={importInput}
        type="file"
        accept=".json"
        hidden
        onChange={async (e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          if (file) props.tree.onImport(await file.text(), importInto);
        }}
      />
      <div ref={menuElement} class="popover context-menu" popover="auto">
        <div class="popover-menu">
          <For each={menu()}>
            {(line) => (
              <Show when={"run" in line && line} fallback={<p>{"text" in line && line.text}</p>}>
                {(action) => (
                  <button class={{ danger: !!action().danger }} onClick={() => runLine(action())}>
                    <Dynamic component={action().icon} size={14} />
                    {action().label}
                  </button>
                )}
              </Show>
            )}
          </For>
        </div>
      </div>
    </nav>
  );
}
