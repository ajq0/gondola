export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type Key = string | number;
export type Path = Key[];

type Row = { id: string; parent: string; path: Path; key?: Key; value: Json; depth: number };

// Maps a container depth (its path length) to the only child keys that
// containers at that depth keep.
export type Filter = Map<number, Set<Key>>;

export function isContainer(value: Json): value is Json[] | { [key: string]: Json } {
  return typeof value === "object" && value !== null;
}

function entries(value: Json[] | { [key: string]: Json }): [Key, Json][] {
  if (Array.isArray(value)) return value.map((child, i) => [i, child]);
  return Object.entries(value);
}

export function pathId(path: Path): string {
  return JSON.stringify(path);
}

export function idPath(id: string): Path {
  return JSON.parse(id);
}

export function getAt(root: Json, path: Path): Json {
  let value: any = root;
  for (const key of path) value = value[key];
  return value;
}

// The tree flattened to the rows currently on screen: a node's children
// follow it only when its id is in `expanded` and `keep` accepts them.
export function visibleRows(root: Json, expanded: Set<string>, keep?: (path: Path) => boolean): Row[] {
  const rows: Row[] = [];
  const walk = (value: Json, path: Path, parent: string, depth: number) => {
    const id = pathId(path);
    rows.push({ id, parent, path, key: path.at(-1), value, depth });
    if (!isContainer(value) || !expanded.has(id)) return;
    for (const [key, child] of entries(value)) {
      const childPath = [...path, key];
      if (keep && !keep(childPath)) continue;
      walk(child, childPath, id, depth + 1);
    }
  };
  walk(root, [], "", 0);
  return rows;
}

// Ids of the closed containers just below the open part of the subtree at
// `path`. Opening them reveals one more level everywhere under it.
export function closedFrontier(root: Json, path: Path, expanded: Set<string>): string[] {
  const ids: string[] = [];
  const walk = (value: Json, path: Path) => {
    if (!isContainer(value)) return;
    for (const [key, child] of entries(value)) {
      if (!isContainer(child)) continue;
      const childPath = [...path, key];
      if (expanded.has(pathId(childPath))) walk(child, childPath);
      else ids.push(pathId(childPath));
    }
  };
  walk(getAt(root, path), path);
  return ids;
}

// Each selected key is kept in every container at its parent's depth, so
// selecting users[0].name shows only `name` in every user.
export function buildFilter(paths: Path[]): Filter {
  const filter: Filter = new Map();
  for (const path of paths) {
    if (!path.length) continue;
    const depth = path.length - 1;
    if (!filter.has(depth)) filter.set(depth, new Set());
    filter.get(depth)!.add(path[depth]);
  }
  return filter;
}

// Which nodes survive a filter. Nodes above the deepest filtered depth stay
// only if they lead to a kept node, so differently shaped siblings vanish
// instead of showing up empty. `open` lists the containers that lead to a
// kept node, to unfold what the filter compares.
export function applyFilter(root: Json, filter: Filter): { keep: (path: Path) => boolean; open: string[] } {
  const deepest = Math.max(...filter.keys());
  const kept = new Set<string>();
  const open: string[] = [];
  const walk = (value: Json, path: Path): boolean => {
    const depth = path.length;
    const allowed = depth ? filter.get(depth - 1) : undefined;
    if (allowed && !allowed.has(path[depth - 1])) return false;
    if (depth > deepest) {
      kept.add(pathId(path));
      return true;
    }
    let leads = false;
    if (isContainer(value)) {
      for (const [key, child] of entries(value)) if (walk(child, [...path, key])) leads = true;
    }
    if (leads) open.push(pathId(path));
    if (!leads && !allowed && depth) return false;
    kept.add(pathId(path));
    return true;
  };
  walk(root, []);
  return { keep: (path) => path.length > deepest + 1 || kept.has(pathId(path)), open };
}

export function filterLabel(filter: Filter): string {
  return [...filter]
    .toSorted(([a], [b]) => a - b)
    .map(([depth, keys]) => `$${"[*]".repeat(depth)} {${[...keys].join(", ")}}`)
    .join("  ");
}

// Deleting in this order keeps the remaining paths valid: later array
// indices go before earlier ones, children before their parents.
export function compareForDelete(a: Path, b: Path): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] === b[i]) continue;
    if (typeof a[i] === "number" && typeof b[i] === "number") return (b[i] as number) - (a[i] as number);
    return String(a[i]).localeCompare(String(b[i]));
  }
  return b.length - a.length;
}

// JS accessor syntax, so a path can be pasted into code: $.users[3]["first name"]
export function pathLabel(path: Path): string {
  let label = "$";
  for (const key of path) {
    if (typeof key === "number") label += `[${key}]`;
    else if (/^[A-Za-z_$][\w$]*$/.test(key)) label += `.${key}`;
    else label += `[${JSON.stringify(key)}]`;
  }
  return label;
}

export function typeName(value: Json): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

export function preview(value: Json): string {
  if (Array.isArray(value)) return `[${value.length}]`;
  if (isContainer(value)) return `{${Object.keys(value).length}}`;
  return JSON.stringify(value);
}

// Edits show values as JSON literals. Input that isn't valid JSON becomes a
// string, so typing `hello` doesn't need quotes.
export function parseLoose(text: string): Json {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
