import ChevronDown from "@lucide/solid/icons/chevron-down";
import ChevronRight from "@lucide/solid/icons/chevron-right";
import ChevronUp from "@lucide/solid/icons/chevron-up";
import Funnel from "@lucide/solid/icons/funnel";
import SearchIcon from "@lucide/solid/icons/search";
import X from "@lucide/solid/icons/x";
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
  openLeaves,
  type Path,
  pathId,
  pathLabel,
  parseLoose,
  preview,
  search,
  typeName,
  visibleRows,
} from "./json";

// Every row is this high, see .row in style.css. Only the rows in view and
// `overscan` around them are rendered, so a keypress updates a few dozen rows
// however many are open.
const rowHeight = 22;
const overscan = 10;

type Props = {
  value: Json;
  // Without these the navigator is read-only.
  onEdit?: (path: Path, value: Json) => void;
  onDelete?: (paths: Path[]) => void;
  // Lists the root's entries last to first, e.g. a stream's newest message on
  // top. Paths keep their real indexes.
  reversed?: boolean;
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
  const rows = createMemo(() => visibleRows(props.value, expanded(), filtered()?.keep, props.reversed));
  const index = createMemo(() => rows().findIndex((row) => row.id === cursor()));
  let tree!: HTMLDivElement;
  let searchField!: HTMLInputElement;

  const [scrollTop, setScrollTop] = createSignal(0);
  const [viewHeight, setViewHeight] = createSignal(0);
  const first = () => Math.max(0, Math.floor(scrollTop() / rowHeight) - overscan);
  const inView = createMemo(() =>
    rows().slice(first(), Math.ceil((scrollTop() + viewHeight()) / rowHeight) + overscan),
  );

  // Scrolls just enough to show the cursor's row. A hidden navigator has no
  // height and leaves it.
  createEffect(index, (i) => {
    if (i < 0 || !tree.clientHeight) return;
    const top = i * rowHeight;
    if (top < tree.scrollTop) tree.scrollTop = top;
    else if (top + rowHeight > tree.scrollTop + tree.clientHeight) tree.scrollTop = top + rowHeight - tree.clientHeight;
    // Now, not on the scroll event, so the cursor's row is there next frame.
    setScrollTop(tree.scrollTop);
  });

  onSettled(() => {
    const observer = new ResizeObserver(() => setViewHeight(tree.clientHeight));
    observer.observe(tree);
    return () => observer.disconnect();
  });

  // Search: the field shows while `searching`, and the matches stay marked
  // while there is a query.
  const [searching, setSearching] = createSignal(false);
  const [query, setQuery] = createSignal("");
  const matches = createMemo(() => (query() ? search(props.value, query(), filtered()?.keep, props.reversed) : []));
  const matchIds = createMemo(() => new Set(matches().map(pathId)));
  const matchAt = () => matches().findIndex((path) => pathId(path) === cursor());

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

  // The reverse: closes the deepest open level below an open container, and
  // the container itself once nothing below it is open.
  const close = () => {
    const next = new Set(expanded());
    for (const path of selectedPaths()) {
      const id = pathId(path);
      if (!expanded().has(id)) continue;
      const leaves = openLeaves(props.value, path, expanded());
      if (leaves.length) for (const leaf of leaves) next.delete(leaf);
      else next.delete(id);
    }
    setExpanded(next);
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

  // Opens the containers around a path and puts the cursor on it.
  const reveal = (path: Path) => {
    const next = new Set(expanded());
    for (let i = 0; i < path.length; i++) next.add(pathId(path.slice(0, i)));
    setExpanded(next);
    flush();
    selectOnly(pathId(path));
  };

  // The next or previous match after the cursor, wrapping around.
  const jump = (delta: number) => {
    const count = matches().length;
    if (!count) return;
    const at = matchAt();
    let next = (at + delta + count) % count;
    if (at < 0) next = delta > 0 ? 0 : count - 1;
    reveal(matches()[next]);
  };

  const openSearch = () => {
    setSearching(true);
    flush();
    searchField.focus();
    searchField.select();
  };

  const closeSearch = () => {
    setSearching(false);
    setQuery("");
    tree.focus();
  };

  // Typing goes to the first match, unless the cursor is on one already.
  createEffect(query, () => {
    if (matches().length && matchAt() < 0) reveal(matches()[0]);
  });

  // Marks where the query is in a key or a plain value's text.
  const marked = (text: string) => {
    const at = query() ? text.toLowerCase().indexOf(query().toLowerCase()) : -1;
    if (at < 0) return text;
    const end = at + query().length;
    return (
      <>
        {text.slice(0, at)}
        <mark>{text.slice(at, end)}</mark>
        {text.slice(end)}
      </>
    );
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
        if (e.ctrlKey || e.metaKey) openSearch();
        else filterToSelection();
        break;
      case "/":
        openSearch();
        break;
      case "n":
        jump(1);
        break;
      case "N":
        jump(-1);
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
      <Show when={searching()}>
        <div class="search">
          <SearchIcon size={14} />
          <input
            ref={searchField}
            class="search-field"
            placeholder="Search keys and values"
            spellcheck={false}
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") jump(e.shiftKey ? -1 : 1);
              else if (e.key === "Escape") closeSearch();
              else return;
              e.preventDefault();
            }}
          />
          <span class="search-count">
            <Show when={query()}>
              <Show when={matches().length} fallback="no matches">
                {matchAt() < 0 ? `${matches().length} matches` : `${matchAt() + 1} of ${matches().length}`}
              </Show>
            </Show>
          </span>
          <button title="Previous match (Shift+Enter)" disabled={!matches().length} onClick={() => jump(-1)}>
            <ChevronUp size={14} />
          </button>
          <button title="Next match (Enter)" disabled={!matches().length} onClick={() => jump(1)}>
            <ChevronDown size={14} />
          </button>
          <button title="Close (Esc)" onClick={closeSearch}>
            <X size={14} />
          </button>
        </div>
      </Show>
      <div
        class="tree"
        ref={tree}
        tabindex="0"
        onKeyDown={onKeyDown}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      >
        <div
          class="rows"
          style={{ height: `${rows().length * rowHeight}px`, "padding-top": `${first() * rowHeight}px` }}
        >
          <For each={inView()} keyed={(row) => row.id}>
            {(row) => {
              const toggle = () => setOpen(row().id, !expanded().has(row().id));
              return (
                <div
                  class={[
                    "row",
                    {
                      selected: selection().has(row().id),
                      cursor: row().id === cursor(),
                      match: matchIds().has(row().id),
                    },
                  ]}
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
                    <span class="key">{typeof row().key === "string" ? marked(row().key as string) : row().key}</span>
                    <span class="colon">:</span>
                  </Show>
                  <Show
                    when={editing() === row().id}
                    fallback={
                      <span class={["value", typeName(row().value)]}>
                        {isContainer(row().value) ? preview(row().value) : marked(preview(row().value))}
                      </span>
                    }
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
          ↑↓ move · ⇧↑↓ select siblings · Tab next sibling · → open more · ← close more · / search · n next match · f
          filter to selection · Enter edit · Del delete · Ctrl+click add to selection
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
