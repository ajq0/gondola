import ChevronDown from "@lucide/solid/icons/chevron-down";
import ChevronRight from "@lucide/solid/icons/chevron-right";
import Funnel from "@lucide/solid/icons/funnel";
import { createEffect, createMemo, createSignal, flush, For, onSettled, Show, snapshot } from "solid-js";
import {
  applyFilter,
  buildFilter,
  closedFrontier,
  type Filter,
  filterLabel,
  getAt,
  idPath,
  isContainer,
  type Json,
  type Path,
  pathId,
  pathLabel,
  parseLoose,
  preview,
  typeName,
  visibleRows,
} from "./json";

type Props = {
  value: Json;
  // Without these the navigator is read-only.
  onEdit?: (path: Path, value: Json) => void;
  onDelete?: (paths: Path[]) => void;
};

// One row is the cursor; any number of rows are selected. Keyboard commands
// act on the selection. Shift+arrows select a range of the anchor's siblings.
export function Navigator(props: Props) {
  const root = pathId([]);
  const [expanded, setExpanded] = createSignal(new Set([root]));
  const [cursor, setCursor] = createSignal(root);
  const [anchor, setAnchor] = createSignal(root);
  const [selection, setSelection] = createSignal(new Set([root]));
  const [editing, setEditing] = createSignal<string | null>(null);
  const [filter, setFilter] = createSignal<Filter>(new Map());
  const filtered = createMemo(() => (filter().size ? applyFilter(props.value, filter()) : undefined));
  const rows = createMemo(() => visibleRows(props.value, expanded(), filtered()?.keep));
  const index = createMemo(() => rows().findIndex((row) => row.id === cursor()));
  let tree!: HTMLDivElement;

  const selectOnly = (id: string) => {
    setCursor(id);
    setAnchor(id);
    setSelection(new Set([id]));
  };

  const toggleSelected = (id: string) => {
    const next = new Set(selection());
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setCursor(id);
    setAnchor(id);
    setSelection(next);
  };

  const selectedPaths = () => [...selection()].map(idPath);
  const siblingsOf = (id: string) => {
    const parent = rows().find((row) => row.id === id)?.parent;
    return rows().filter((row) => row.parent === parent);
  };
  const clamp = (i: number, length: number) => Math.min(Math.max(i, 0), length - 1);

  const move = (delta: number) => selectOnly(rows()[clamp(index() + delta, rows().length)].id);

  const moveSibling = (delta: number) => {
    const siblings = siblingsOf(cursor());
    const at = siblings.findIndex((row) => row.id === cursor());
    selectOnly(siblings[(at + delta + siblings.length) % siblings.length].id);
  };

  const extendSelection = (delta: number) => {
    const siblings = siblingsOf(anchor());
    const from = siblings.findIndex((row) => row.id === anchor());
    const at = siblings.findIndex((row) => row.id === cursor());
    const to = clamp((at < 0 ? from : at) + delta, siblings.length);
    setCursor(siblings[to].id);
    setSelection(new Set(siblings.slice(Math.min(from, to), Math.max(from, to) + 1).map((row) => row.id)));
  };

  // A closed container opens; an open one opens the next closed level below it.
  const open = () => {
    const next = new Set(expanded());
    for (const path of selectedPaths()) {
      const id = pathId(path);
      if (!isContainer(getAt(props.value, path))) continue;
      if (!next.has(id)) next.add(id);
      else for (const below of closedFrontier(props.value, path, expanded())) next.add(below);
    }
    setExpanded(next);
  };

  const close = () => {
    const openIds = [...selection()].filter((id) => expanded().has(id));
    if (openIds.length) {
      const next = new Set(expanded());
      for (const id of openIds) next.delete(id);
      setExpanded(next);
      return;
    }
    const path = idPath(cursor());
    if (path.length) selectOnly(pathId(path.slice(0, -1)));
  };

  const setOpen = (id: string, isOpen: boolean) => {
    const next = new Set(expanded());
    if (isOpen) next.add(id);
    else next.delete(id);
    setExpanded(next);
  };

  const remove = () => {
    const paths = selectedPaths().filter((path) => path.length);
    if (!props.onDelete || !paths.length) return;
    const at = index();
    props.onDelete(paths);
    flush();
    selectOnly(rows()[clamp(at, rows().length)].id);
  };

  const copy = () => {
    const values = selectedPaths().map((path) => snapshot(getAt(props.value, path)));
    const value = values.length === 1 ? values[0] : values;
    navigator.clipboard.writeText(JSON.stringify(value, null, 2));
  };

  const filterToSelection = () => {
    setFilter(buildFilter(selectedPaths()));
    flush();
    setExpanded(new Set([...expanded(), ...(filtered()?.open ?? [])]));
  };

  const finishEdit = () => {
    setEditing(null);
    tree.focus();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const row = rows()[index()] ?? rows()[0];
    switch (e.key) {
      case "ArrowDown":
        if (e.shiftKey) extendSelection(1);
        else move(1);
        break;
      case "ArrowUp":
        if (e.shiftKey) extendSelection(-1);
        else move(-1);
        break;
      case "Tab":
        moveSibling(e.shiftKey ? -1 : 1);
        break;
      case "ArrowRight":
        open();
        break;
      case "ArrowLeft":
        close();
        break;
      case "Enter":
        if (isContainer(row.value)) setOpen(row.id, !expanded().has(row.id));
        else if (props.onEdit) setEditing(row.id);
        break;
      case "Delete":
      case "Backspace":
        remove();
        break;
      case "f":
        filterToSelection();
        break;
      case "Escape":
        if (filter().size) setFilter(new Map());
        else selectOnly(row.id);
        break;
      case "c":
        if (!e.ctrlKey && !e.metaKey) return;
        copy();
        break;
      default:
        return;
    }
    e.preventDefault();
  };

  return (
    <section class="navigator">
      <div class="tree" ref={tree} tabindex="0" onKeyDown={onKeyDown}>
        <For each={rows()} keyed={(row) => row.id}>
          {(row) => {
            let el!: HTMLDivElement;
            createEffect(
              () => row().id === cursor(),
              (isCursor) => {
                if (isCursor) el.scrollIntoView({ block: "nearest" });
              },
            );
            const toggle = () => setOpen(row().id, !expanded().has(row().id));
            return (
              <div
                ref={el}
                class={["row", { selected: selection().has(row().id), cursor: row().id === cursor() }]}
                style={{ "padding-left": `${row().depth * 1.25 + 0.25}rem` }}
                onClick={(e) => (e.ctrlKey || e.metaKey ? toggleSelected(row().id) : selectOnly(row().id))}
                onDblClick={() => {
                  if (isContainer(row().value)) toggle();
                  else if (props.onEdit) setEditing(row().id);
                }}
              >
                <span class="toggle" onClick={toggle}>
                  <Show when={isContainer(row().value)}>
                    {expanded().has(row().id) ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  </Show>
                </span>
                <Show when={row().key !== undefined}>
                  <span class="key">{row().key}</span>
                  <span class="colon">:</span>
                </Show>
                <Show
                  when={editing() === row().id}
                  fallback={<span class={["value", typeName(row().value)]}>{preview(row().value)}</span>}
                >
                  <Editor
                    value={row().value}
                    onCommit={(value) => {
                      props.onEdit!(row().path, value);
                      finishEdit();
                    }}
                    onCancel={finishEdit}
                  />
                </Show>
              </div>
            );
          }}
        </For>
      </div>
      <footer>
        <span class="path">{pathLabel(idPath(cursor()))}</span>
        <Show when={selection().size > 1}>
          <span>{selection().size} selected</span>
        </Show>
        <Show when={filter().size}>
          <span class="filter">
            <Funnel size={12} />
            {filterLabel(filter())} · Esc clears
          </span>
        </Show>
        <span class="keys">
          ↑↓ move · ⇧↑↓ select siblings · Tab next sibling · → open more · ← close · f filter to selection · Enter
          edit · Del delete · Ctrl+click add to selection
        </span>
      </footer>
    </section>
  );
}

function Editor(props: { value: Json; onCommit: (value: Json) => void; onCancel: () => void }) {
  let input!: HTMLInputElement;
  onSettled(() => {
    input.focus();
    input.select();
  });
  return (
    <input
      ref={input}
      class="editor"
      defaultValue={JSON.stringify(props.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") props.onCommit(parseLoose(input.value));
        if (e.key === "Escape") props.onCancel();
      }}
      onBlur={() => props.onCancel()}
    />
  );
}
