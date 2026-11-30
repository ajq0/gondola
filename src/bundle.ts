import type { SavedStep } from "./Step";
import { find, newId, type TreeNode, workflowsIn } from "./tree";

// A folder, workflow or request with everything under it, as one file to
// share: its tree and each workflow's steps by the workflow's id. Outputs stay
// out, since replies can echo tokens; a JSON step keeps its document as
// edited.
type Bundle = { gondola: 1; node: TreeNode; workflows: Record<string, { steps: SavedStep[] }> };

const workflowUrl = (id: string) => `/api/workflows/${encodeURIComponent(id)}`;

export async function exportBundle(node: TreeNode): Promise<Bundle> {
  const workflows: Bundle["workflows"] = {};
  for (const id of workflowsIn(node)) {
    const res = await fetch(workflowUrl(id));
    if (!res.ok && res.status !== 404) throw new Error(`Couldn't read ${find([node], id)!.name}: ${res.status}`);
    // A request nobody opened yet has no folder, and gets its starter on import.
    const saved: { steps: SavedStep[] } = res.ok ? await res.json() : { steps: [] };
    workflows[id] = {
      steps: saved.steps.map(({ cached, ...step }) => {
        if (step.kind === "json" && cached) return { ...step, original: cached.value };
        return step;
      }),
    };
  }
  return { gondola: 1, node, workflows };
}

// Saves an export's workflows under new ids, so importing twice gives two
// copies, and returns its node with those ids to put in the tree.
export async function importBundle(text: string): Promise<TreeNode> {
  const bundle = JSON.parse(text) as Bundle;
  if (bundle?.gondola !== 1 || typeof bundle.node?.name !== "string" || typeof bundle.workflows !== "object") {
    throw new Error("This isn't a gondola export.");
  }
  const ids = new Map<string, string>();
  const renew = (node: TreeNode): TreeNode => {
    const id = newId();
    ids.set(node.id, id);
    if (!node.children) return { ...node, id };
    return { ...node, id, children: node.children.map(renew) };
  };
  const node = renew(bundle.node);
  for (const [old, id] of ids) {
    const workflow = bundle.workflows[old];
    if (!workflow) continue;
    const res = await fetch(workflowUrl(id), {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ steps: workflow.steps }),
    });
    if (!res.ok) {
      throw new Error(`Couldn't import ${find([node], id)!.name}: ${(await res.json()).error ?? res.status}`);
    }
  }
  return node;
}
