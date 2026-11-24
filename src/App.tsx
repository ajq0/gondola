import Download from "@lucide/solid/icons/download";
import FolderOpen from "@lucide/solid/icons/folder-open";
import Plus from "@lucide/solid/icons/plus";
import { createEffect, createSignal, createStore, For, onSettled, Show, snapshot } from "solid-js";
import { downloadJson } from "./download";
import { compareForDelete, type Json, type Key, type Path } from "./json";
import { Navigator } from "./Navigator";
import { createStepState, type StepKind, type StepState, starterCode } from "./Step";
import { Workflow } from "./Workflow";

type SavedWorkflow = { source?: Json; steps: { name: string; kind: StepKind; code: string }[] };

// The URL hash names the open workflow, so a reload reopens it.
const hashName = () => decodeURIComponent(location.hash.slice(1)) || "untitled";

export function App() {
  // `doc` is the document being browsed and edited. `source` is the document
  // as it was loaded, which is what the workflow saves: edits are not part
  // of a workflow.
  const [store, setStore] = createStore<{ name: string; doc: Json | undefined }>({ name: "", doc: undefined });
  const [source, setSource] = createSignal<Json>();
  const [steps, setSteps] = createSignal<StepState[]>([]);
  // The workflow whose files are loaded. Saving waits for it, and keying the
  // workflow view on it resets that view when another workflow opens.
  const [opened, setOpened] = createSignal<string>();
  const [names, setNames] = createSignal<string[]>([]);
  // Bumped on every load; keying the navigator on it resets folds and selection.
  const [loads, setLoads] = createSignal(0);
  const [error, setError] = createSignal("");

  const showDoc = (name: string, doc: Json | undefined) => {
    setStore((s) => {
      s.name = name;
      s.doc = doc;
    });
    setLoads((n) => n + 1);
  };

  const load = (name: string, text: string) => {
    let doc: Json;
    try {
      doc = JSON.parse(text);
    } catch (e) {
      setError(`${name}: ${(e as Error).message}`);
      return;
    }
    setSource(doc);
    showDoc(name, doc);
    setError("");
  };

  const openFile = async (file: File) => load(file.name, await file.text());

  const openWorkflow = async (name: string) => {
    const res = await fetch(`/api/workflows/${encodeURIComponent(name)}`);
    if (!res.ok && res.status !== 404) {
      setError(`Couldn't open ${name}: ${res.status}`);
      return;
    }
    const saved: SavedWorkflow = res.ok ? await res.json() : { steps: [] };
    if (name !== hashName()) return;
    const firstStep = { name: "step1", kind: "transform" as const, code: starterCode.transform };
    const savedSteps = saved.steps.length ? saved.steps : [firstStep];
    setSource(saved.source);
    setSteps(savedSteps.map((step) => createStepState(step.name, step.kind, step.code)));
    showDoc("source.json", saved.source);
    setOpened(name);
    setError("");
  };

  const save = async (name: string, workflow: SavedWorkflow) => {
    const res = await fetch(`/api/workflows/${encodeURIComponent(name)}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(workflow),
    });
    if (!res.ok) setError(`Couldn't save ${name}: ${(await res.json()).error ?? res.status}`);
    else if (!names().includes(name)) setNames([...names(), name].sort());
  };

  createEffect(
    () => ({
      name: opened(),
      source: source(),
      steps: steps().map((step) => ({ name: step.name, kind: step.kind, code: step.code() })),
    }),
    ({ name, source, steps }) => {
      if (!name) return;
      const timer = setTimeout(() => save(name, { source, steps }), 500);
      return () => clearTimeout(timer);
    },
  );

  const newWorkflow = () => {
    const name = prompt("Workflow name")?.trim();
    if (!name) return;
    if (!/^[\w-]+$/.test(name)) setError("A workflow name can only have letters, digits, _ and -.");
    else location.hash = name;
  };

  // The parent of the value at `path` and its key in that parent. The root
  // value lives at store.doc, so the empty path resolves to [store, "doc"].
  const locate = (draft: { doc: Json | undefined }, path: Path): [any, Key] => {
    let parent: any = draft;
    let key: Key = "doc";
    for (const k of path) {
      parent = parent[key];
      key = k;
    }
    return [parent, key];
  };

  const edit = (path: Path, value: Json) =>
    setStore((s) => {
      const [parent, key] = locate(s, path);
      parent[key] = value;
    });

  const remove = (paths: Path[]) =>
    setStore((s) => {
      for (const path of paths.toSorted(compareForDelete)) {
        const [parent, key] = locate(s, path);
        if (Array.isArray(parent)) parent.splice(key as number, 1);
        else delete parent[key];
      }
    });

  onSettled(() => {
    fetch("/api/workflows")
      .then((res) => res.json())
      .then(setNames, () => setError("Couldn't list workflows"));
    openWorkflow(hashName());
    const onHashChange = () => openWorkflow(hashName());
    const onPaste = (e: ClipboardEvent) => {
      if (e.target instanceof Element && e.target.closest("input, textarea, .monaco-editor")) return;
      const text = e.clipboardData?.getData("text");
      if (text) load("pasted.json", text);
    };
    const onDragOver = (e: DragEvent) => e.preventDefault();
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      const file = e.dataTransfer?.files[0];
      if (file) openFile(file);
    };
    window.addEventListener("hashchange", onHashChange);
    document.addEventListener("paste", onPaste);
    document.addEventListener("dragover", onDragOver);
    document.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("hashchange", onHashChange);
      document.removeEventListener("paste", onPaste);
      document.removeEventListener("dragover", onDragOver);
      document.removeEventListener("drop", onDrop);
    };
  });

  return (
    <main>
      <header>
        <strong>gondola</strong>
        <select onChange={(e) => (location.hash = e.currentTarget.value)}>
          <For each={names().includes(opened() ?? "") ? names() : [opened() ?? "", ...names()]}>
            {(name) => (
              <option value={name} selected={name === opened()}>
                {name}
              </option>
            )}
          </For>
        </select>
        <button onClick={newWorkflow}>
          <Plus size={14} />
          New
        </button>
        <label class="button">
          <FolderOpen size={14} />
          Open
          <input
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(e) => {
              const file = e.currentTarget.files?.[0];
              if (file) openFile(file);
              e.currentTarget.value = "";
            }}
          />
        </label>
        <button disabled={store.doc === undefined} onClick={() => downloadJson(store.name, snapshot(store.doc!))}>
          <Download size={14} />
          Download
        </button>
        <span class="name">{store.name}</span>
        <span class="error">{error()}</span>
      </header>
      <Show when={opened()} keyed>
        {(_name) => (
          <>
            <Show when={store.doc !== undefined} fallback={<p class="empty">Open, drop or paste JSON.</p>}>
              <section class="pane">
                <div class="pane-header">source</div>
                <Show when={loads()} keyed>
                  {(_load) => <Navigator value={store.doc!} onEdit={edit} onDelete={remove} />}
                </Show>
              </section>
            </Show>
            <Workflow source={store.doc} steps={steps()} onStepsChange={setSteps} />
          </>
        )}
      </Show>
    </main>
  );
}
