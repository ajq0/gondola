import Library from "@lucide/solid/icons/library";
import Moon from "@lucide/solid/icons/moon";
import Sun from "@lucide/solid/icons/sun";
import { createEffect, createSignal, flush, For, onSettled, Show } from "solid-js";
import gondolier from "../gondolier.png";
import { exportBundle, importBundle } from "./bundle";
import { download } from "./download";
import { startDrag } from "./drag";
import { expand, expanded, Sidebar, startRename, type Tree } from "./Sidebar";
import { Specs } from "./Specs";
import { storedNumber } from "./stored";
import type { Json } from "./json";
import { type SavedStep, starterCode } from "./Step";
import { dark, toggleTheme } from "./theme";
import {
  find,
  foldersAround,
  insert,
  move,
  type NewKind,
  newId,
  nextName,
  remove,
  type TreeNode,
  update,
  workflowsIn,
} from "./tree";
import { codeHeight, createWorkflowState, schemeOf, StepList, Workflow, type WorkflowState } from "./Workflow";

// The URL hash holds the shown workflow's id and its picked step, e.g.
// #3f9a1c2e/step2, so a reload shows it again.
const fromHash = () => {
  const [id = "", step] = decodeURIComponent(location.hash.slice(1)).split("/");
  return { id, step: step || undefined };
};

const newNode = (kind: NewKind, id: string, siblings: TreeNode[]): TreeNode => {
  if (kind === "folder") return { id, name: nextName(siblings, "New folder"), children: [] };
  if (kind === "request") return { id, name: nextName(siblings, "New request"), kind };
  return { id, name: nextName(siblings, "New workflow") };
};

export function App() {
  const [nodes, setNodes] = createSignal<TreeNode[]>([]);
  // Workflows load when they're expanded or shown, and then stay loaded, so
  // their runs and streams go on.
  const [loaded, setLoaded] = createSignal<WorkflowState[]>([]);
  const loading = new Map<string, Promise<WorkflowState | undefined>>();
  const [shown, setShown] = createSignal<string>();
  const [error, setError] = createSignal("");
  const [specsOpen, setSpecsOpen] = createSignal(false);
  const [specsVersion, setSpecsVersion] = createSignal(0);
  const [listWidth, setListWidth] = storedNumber("gondola.sidebarWidth", 320);

  const workflowOf = (id: string | undefined) => loaded().find((workflow) => workflow.id === id);
  const shownWorkflow = () => workflowOf(shown());
  const shownStep = () =>
    shownWorkflow()
      ?.steps()
      .find((step) => step.name === shownWorkflow()!.picked());

  // Flushed, so code right after reads the new tree, not the one before.
  const setTree = (next: TreeNode[]) => {
    setNodes(next);
    flush();
  };

  const saveTree = async (next: TreeNode[]) => {
    setTree(next);
    const res = await fetch("/api/tree", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(next),
    });
    if (!res.ok) setError(`Couldn't save the tree: ${(await res.json()).error ?? res.status}`);
  };

  const cache = async (id: string, step: string, body: string) => {
    const res = await fetch(`/api/workflows/${encodeURIComponent(id)}/cache/${step}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body,
    });
    if (!res.ok) setError(`Couldn't cache ${step}: ${(await res.json()).error ?? res.status}`);
  };

  const save = async (id: string, steps: SavedStep[]) => {
    const res = await fetch(`/api/workflows/${encodeURIComponent(id)}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ steps }),
    });
    if (!res.ok) setError(`Couldn't save ${find(nodes(), id)?.name ?? id}: ${(await res.json()).error ?? res.status}`);
  };

  // A workflow that doesn't exist yet has no steps; a request has its one.
  const load = (id: string) => {
    const pending = loading.get(id);
    if (pending) return pending;
    const promise = (async () => {
      const res = await fetch(`/api/workflows/${encodeURIComponent(id)}`);
      if (!res.ok && res.status !== 404) {
        setError(`Couldn't open ${find(nodes(), id)?.name ?? id}: ${res.status}`);
        loading.delete(id);
        return;
      }
      const saved: { steps: SavedStep[] } = res.ok ? await res.json() : { steps: [] };
      const isRequest = find(nodes(), id)?.kind === "request";
      if (isRequest && !saved.steps.length)
        saved.steps.push({ name: "request", kind: "request", code: starterCode.request });
      const workflow = createWorkflowState(id, saved.steps, isRequest, (step, { error, ...result }) =>
        cache(id, step.name, JSON.stringify({ ...result, format: step.format() })),
      );
      setLoaded([...loaded(), workflow]);
      flush();
      return workflow;
    })();
    loading.set(id, promise);
    return promise;
  };

  // Shows a workflow's step, or only the workflow when no step is given. A
  // request shows its one step. An id the tree doesn't know, e.g. typed into
  // the URL, joins it.
  const show = async (id: string, step?: string) => {
    if (!find(nodes(), id)) saveTree([...nodes(), { id, name: id }]);
    const isRequest = find(nodes(), id)!.kind === "request";
    expand([...(foldersAround(nodes(), id) ?? []), ...(isRequest ? [] : [id])]);
    const workflow = await load(id);
    if (!workflow) return;
    if (isRequest) workflow.pick(workflow.steps()[0]?.name);
    else if (step !== undefined) workflow.pick(step);
    setShown(id);
  };

  const showHash = () => {
    const { id, step } = fromHash();
    if (id) show(id, step);
    else setShown();
  };

  // The hash follows what's shown, also when a run picks a failed step.
  // Nothing shown leaves it alone, as before the tree loads.
  createEffect(
    () => {
      const workflow = shownWorkflow();
      if (!workflow) return;
      const step = workflow.picked();
      return step ? `${workflow.id}/${step}` : workflow.id;
    },
    (hash) => {
      if (hash !== undefined && decodeURIComponent(location.hash.slice(1)) !== hash)
        history.replaceState(null, "", `#${hash}`);
    },
  );

  // An expanded workflow lists its steps, so it loads.
  createEffect(
    () => [...expanded()].filter((id) => find(nodes(), id) && !find(nodes(), id)!.children),
    (ids) => {
      for (const id of ids) load(id);
    },
  );

  const tree: Tree = {
    get nodes() {
      return nodes();
    },
    get shown() {
      return shown();
    },
    running: (id) => !!workflowOf(id)?.running(),
    steps: (id) => (
      <Show when={workflowOf(id)} fallback={<p class="empty">Loading…</p>}>
        {(workflow) => <StepList workflow={workflow()} shown={shown() === id} onPick={(step) => show(id, step)} />}
      </Show>
    ),
    onRunAll: async (id) => {
      const workflow = await load(id);
      workflow?.runRange(0, workflow.steps().length - 1);
    },
    onOpenRequest: (id) => show(id),
    requestScheme: (id) => {
      const step = workflowOf(id)?.steps()[0];
      return step && schemeOf(step);
    },
    onNew: (kind, folder) => {
      const siblings = folder ? find(nodes(), folder)!.children! : nodes();
      const id = newId();
      saveTree(insert(nodes(), newNode(kind, id, siblings), { into: folder }));
      expand(folder ? [folder] : []);
      if (kind === "request") show(id);
      else expand([id]);
      startRename(id);
    },
    onRename: (id, name) => saveTree(update(nodes(), id, (node) => ({ ...node, name }))),
    onDelete: (id) => {
      const ids = workflowsIn(find(nodes(), id)!);
      // Unloaded first, so no pending save brings a workflow back.
      setLoaded(loaded().filter((workflow) => !ids.includes(workflow.id)));
      for (const workflow of ids) loading.delete(workflow);
      if (ids.includes(shown() ?? "")) {
        setShown();
        history.replaceState(null, "", location.pathname + location.search);
      }
      saveTree(remove(nodes(), id));
      for (const workflow of ids) fetch(`/api/workflows/${encodeURIComponent(workflow)}`, { method: "DELETE" });
    },
    onRunStep: (id, name) => {
      const workflow = workflowOf(id);
      const i = workflow?.steps().findIndex((step) => step.name === name) ?? -1;
      if (i >= 0) workflow!.runRange(i, i);
    },
    onDuplicateStep: (id, name) => {
      const workflow = workflowOf(id);
      const step = workflow?.steps().find((other) => other.name === name);
      if (step) show(id, workflow!.duplicate(step).name);
    },
    onRemoveStep: (id, name) => {
      const workflow = workflowOf(id);
      const step = workflow?.steps().find((other) => other.name === name);
      if (step) workflow!.remove(step);
    },
    onExport: async (id) => {
      const node = find(nodes(), id)!;
      try {
        download(`${node.name}.gondola`, (await exportBundle(node)) as unknown as Json, "json");
      } catch (error) {
        setError((error as Error).message);
      }
    },
    onImport: async (text, folder) => {
      try {
        const node = await importBundle(text);
        saveTree(insert(nodes(), node, { into: folder }));
        expand([...(folder ? [folder] : []), node.id]);
      } catch (error) {
        setError(`Couldn't import: ${(error as Error).message}`);
      }
    },
    onMove: (id, place) => {
      const next = move(nodes(), id, place);
      if (next) saveTree(next);
    },
  };

  const resizeList = (e: PointerEvent) => {
    const start = listWidth();
    startDrag(e, (dx) => setListWidth(Math.min(Math.max(start + dx, 200), 800)));
  };

  onSettled(() => {
    fetch("/api/tree")
      .then((res) => res.json())
      .then(
        (tree: TreeNode[]) => {
          setTree(tree);
          showHash();
        },
        () => setError("Couldn't load the workflows"),
      );
    window.addEventListener("hashchange", showHash);
    return () => window.removeEventListener("hashchange", showHash);
  });

  return (
    <main>
      <header>
        <img class="logo" src={gondolier} alt="" />
        <strong>gondola</strong>
        <button onClick={() => setSpecsOpen(true)}>
          <Library size={14} />
          Specs
        </button>
        <span class="error">{error()}</span>
        <button class="theme" title={dark() ? "Light mode" : "Dark mode"} onClick={toggleTheme}>
          <Show when={dark()} fallback={<Moon size={14} />}>
            <Sun size={14} />
          </Show>
        </button>
      </header>
      <Show when={specsOpen()}>
        <Specs
          onClose={() => {
            setSpecsOpen(false);
            setSpecsVersion(specsVersion() + 1);
          }}
        />
      </Show>
      <div
        class="workspace"
        style={{
          "grid-template-columns": `${listWidth()}px 0.75rem minmax(0, 1fr)`,
          "--code-height": `${codeHeight()}px`,
        }}
      >
        <Sidebar tree={tree} />
        <div class="col-resizer" onPointerDown={resizeList} />
        <For each={loaded()}>
          {(workflow) => (
            <Workflow
              workflow={workflow}
              shown={workflow.id === shown()}
              onSave={(steps) => save(workflow.id, steps)}
              specsVersion={specsVersion()}
              requestName={
                find(nodes(), workflow.id)?.kind === "request" ? find(nodes(), workflow.id)!.name : undefined
              }
              onRenameRequest={(name) => tree.onRename(workflow.id, name)}
            />
          )}
        </For>
        <Show when={!shownStep()}>
          <section class="detail">
            <div class="card result">
              <p class="empty">Click a step in the sidebar to see it here.</p>
            </div>
          </section>
        </Show>
      </div>
    </main>
  );
}
