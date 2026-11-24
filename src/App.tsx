import Download from "@lucide/solid/icons/download";
import FolderOpen from "@lucide/solid/icons/folder-open";
import { createSignal, createStore, onSettled, Show, snapshot } from "solid-js";
import { downloadJson } from "./download";
import { compareForDelete, type Json, type Key, type Path } from "./json";
import { Navigator } from "./Navigator";
import { Workflow } from "./Workflow";

export function App() {
  const [store, setStore] = createStore<{ name: string; doc: Json }>({ name: "", doc: null });
  // Bumped on every load; keying the navigator on it resets folds and selection.
  const [loads, setLoads] = createSignal(0);
  const [error, setError] = createSignal("");

  const load = (name: string, text: string) => {
    let doc: Json;
    try {
      doc = JSON.parse(text);
    } catch (e) {
      setError(`${name}: ${(e as Error).message}`);
      return;
    }
    setStore((s) => {
      s.name = name;
      s.doc = doc;
    });
    setError("");
    setLoads((n) => n + 1);
  };

  const openFile = async (file: File) => load(file.name, await file.text());

  // The parent of the value at `path` and its key in that parent. The root
  // value lives at store.doc, so the empty path resolves to [store, "doc"].
  const locate = (draft: { doc: Json }, path: Path): [any, Key] => {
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
    document.addEventListener("paste", onPaste);
    document.addEventListener("dragover", onDragOver);
    document.addEventListener("drop", onDrop);
    return () => {
      document.removeEventListener("paste", onPaste);
      document.removeEventListener("dragover", onDragOver);
      document.removeEventListener("drop", onDrop);
    };
  });

  return (
    <main>
      <header>
        <strong>gondola</strong>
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
        <button disabled={!loads()} onClick={() => downloadJson(store.name, snapshot(store.doc))}>
          <Download size={14} />
          Download
        </button>
        <span class="name">{store.name}</span>
        <span class="error">{error()}</span>
      </header>
      <Show when={loads()} fallback={<p class="empty">Open, drop or paste JSON.</p>}>
        <section class="pane">
          <div class="pane-header">source</div>
          <Show when={loads()} keyed>
            {(_load) => <Navigator value={store.doc} onEdit={edit} onDelete={remove} />}
          </Show>
        </section>
        <Workflow source={store.doc} />
      </Show>
    </main>
  );
}
