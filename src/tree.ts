// The sidebar's tree, saved as workflows/tree.json. A folder has children, a
// workflow doesn't. Ids are stable and never shown; names are shown and may
// repeat. A workflow's files live under its id, so moving or renaming only
// changes the tree.
//
// A request is a workflow with a single request step, shown as one row that
// opens that step.
export type TreeNode = { id: string; name: string; kind?: "request"; children?: TreeNode[] };

export type NewKind = "workflow" | "request" | "folder";

// Into a folder, at its end, or at the top level without one; or next to a
// node, before or after it.
export type Place = { into: string | undefined } | { before: string } | { after: string };

export const newId = () => crypto.randomUUID().slice(0, 8);

export function find(nodes: TreeNode[], id: string): TreeNode | undefined {
  for (const node of nodes) {
    if (node.id === id) return node;
    const found = find(node.children ?? [], id);
    if (found) return found;
  }
}

export const remove = (nodes: TreeNode[], id: string): TreeNode[] =>
  nodes
    .filter((node) => node.id !== id)
    .map((node) => (node.children ? { ...node, children: remove(node.children, id) } : node));

export const update = (nodes: TreeNode[], id: string, change: (node: TreeNode) => TreeNode): TreeNode[] =>
  nodes.map((node) => {
    if (node.id === id) return change(node);
    return node.children ? { ...node, children: update(node.children, id, change) } : node;
  });

export function insert(nodes: TreeNode[], node: TreeNode, place: Place): TreeNode[] {
  if ("into" in place) {
    if (place.into === undefined) return [...nodes, node];
    return update(nodes, place.into, (folder) => ({ ...folder, children: [...folder.children!, node] }));
  }
  const next = "before" in place ? place.before : place.after;
  const i = nodes.findIndex((other) => other.id === next);
  if (i >= 0) return nodes.toSpliced("before" in place ? i : i + 1, 0, node);
  return nodes.map((other) => (other.children ? { ...other, children: insert(other.children, node, place) } : other));
}

// The node `place` puts things next to or into, undefined for the top.
export function anchorOf(place: Place) {
  if ("into" in place) return place.into;
  if ("before" in place) return place.before;
  return place.after;
}

// Moves a node, unless that would put a folder inside itself.
export function move(nodes: TreeNode[], id: string, place: Place) {
  const node = find(nodes, id);
  const anchor = anchorOf(place);
  if (!node || (anchor !== undefined && (anchor === id || find(node.children ?? [], anchor)))) return;
  return insert(remove(nodes, id), node, place);
}

// The folders around a node, outermost first.
export function foldersAround(nodes: TreeNode[], id: string): string[] | undefined {
  for (const node of nodes) {
    if (node.id === id) return [];
    const inner = foldersAround(node.children ?? [], id);
    if (inner) return [node.id, ...inner];
  }
}

// The ids of the workflows in a node: itself, or every one in a folder.
export const workflowsIn = (node: TreeNode): string[] =>
  node.children ? node.children.flatMap(workflowsIn) : [node.id];

export const firstWorkflow = (nodes: TreeNode[]) => nodes.flatMap(workflowsIn)[0];

// "New folder 1", or the next number not used next to it.
export function nextName(siblings: TreeNode[], base: string) {
  let n = 1;
  while (siblings.some((node) => node.name === `${base} ${n}`)) n++;
  return `${base} ${n}`;
}
