import ArrowLeft from "@lucide/solid/icons/arrow-left";
import Download from "@lucide/solid/icons/download";
import FileUp from "@lucide/solid/icons/file-up";
import FolderUp from "@lucide/solid/icons/folder-up";
import ListTree from "@lucide/solid/icons/list-tree";
import Pencil from "@lucide/solid/icons/pencil";
import Trash from "@lucide/solid/icons/trash";
import X from "@lucide/solid/icons/x";
import { createSignal, For, onSettled, Show } from "solid-js";
import { parse as parseYaml } from "yaml";
import type { Json } from "./json";
import { Navigator } from "./Navigator";

type Service = { name: string; methods: { name: string; requestStream: boolean; responseStream: boolean }[] };

const specFile = /\.(proto|ya?ml|json)$/i;

const specApi = (path: string) => `/api/specs/${path.split("/").map(encodeURIComponent).join("/")}`;

// A spec being viewed: its text, and for YAML or JSON what it parses to.
type Viewed = { path: string; text: string; value?: Json };

// The shared specs/ folder: its files, viewing, renaming and removing them,
// uploading files or a whole folder, saving an OpenAPI spec from a url, and
// asking a gRPC server what it serves through reflection.
export function Specs(props: { onClose: () => void }) {
  let dialog!: HTMLDialogElement;
  const [files, setFiles] = createSignal<string[]>([]);
  const [error, setError] = createSignal("");
  const [address, setAddress] = createSignal("grpc://localhost:50051");
  const [services, setServices] = createSignal<Service[]>();
  const [asking, setAsking] = createSignal(false);
  const [specUrl, setSpecUrl] = createSignal("");
  const [specName, setSpecName] = createSignal("");
  const [downloading, setDownloading] = createSignal(false);
  const [renaming, setRenaming] = createSignal<string>();
  const [viewed, setViewed] = createSignal<Viewed>();

  const refresh = async () => setFiles(await (await fetch("/api/specs")).json());

  // A folder upload keeps the paths inside the folder, so imports between
  // its files still resolve. The folder's own name is dropped.
  const upload = async (list: FileList | null) => {
    setError("");
    for (const file of list ?? []) {
      const path = file.webkitRelativePath.split("/").slice(1).join("/") || file.name;
      if (!specFile.test(path)) continue;
      const res = await fetch(specApi(path), { method: "PUT", body: file });
      if (!res.ok) setError((await res.json()).error ?? `Couldn't upload ${path}`);
    }
    refresh();
  };

  const download = async () => {
    setDownloading(true);
    setError("");
    const res = await fetch("/api/spec-url", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: specUrl().trim(), name: specName() }),
    });
    setDownloading(false);
    if (res.ok) {
      setSpecUrl("");
      setSpecName("");
    } else setError((await res.json()).error);
    refresh();
  };

  const view = async (path: string) => {
    setError("");
    const res = await fetch(specApi(path));
    if (!res.ok) return setError(`Couldn't open ${path}: ${res.status}`);
    const text = await res.text();
    let value: Json | undefined;
    if (!path.endsWith(".proto")) {
      try {
        value = parseYaml(text);
      } catch {}
    }
    setViewed({ path, text, value });
  };

  const rename = async (path: string, name: string) => {
    setRenaming();
    setError("");
    const res = await fetch(specApi(path), {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name }),
    });
    if (!res.ok) setError((await res.json()).error);
    refresh();
  };

  // The name field of a file, without its folder and extension. Enter or
  // leaving it renames, Escape doesn't.
  const nameField = (path: string) => {
    const base = path.split("/").pop()!.replace(specFile, "");
    let done = false;
    const finish = (name?: string) => {
      if (done) return;
      done = true;
      if (name && name !== base) rename(path, name);
      else setRenaming();
    };
    return (
      <input
        class="tree-rename"
        value={base}
        spellcheck={false}
        ref={(input) =>
          requestAnimationFrame(() => {
            input.focus();
            input.select();
          })
        }
        onKeyDown={(e) => {
          if (e.key === "Enter") finish(e.currentTarget.value.trim());
          if (e.key === "Escape") {
            // Only the field, not the dialog.
            e.preventDefault();
            finish();
          }
        }}
        onBlur={(e) => finish(e.currentTarget.value.trim())}
      />
    );
  };

  const remove = async (path: string) => {
    await fetch(specApi(path), { method: "DELETE" });
    refresh();
  };

  const listServices = async () => {
    setAsking(true);
    setServices();
    setError("");
    const res = await fetch("/api/reflection", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: address() }),
    });
    const reply = await res.json();
    setAsking(false);
    if (res.ok) setServices(reply);
    else setError(reply.error);
  };

  onSettled(() => {
    dialog.showModal();
    refresh();
  });

  return (
    <dialog ref={dialog} class={{ wide: !!viewed() }} onClose={() => props.onClose()}>
      <div class="dialog-header">
        <Show when={viewed()} fallback="Specs">
          {(shown) => (
            <>
              <button title="Back to the specs" onClick={() => setViewed()}>
                <ArrowLeft size={14} />
              </button>
              <span class="path">{shown().path}</span>
            </>
          )}
        </Show>
        <span class="spacer" />
        <button title="Close" onClick={() => dialog.close()}>
          <X size={14} />
        </button>
      </div>
      <Show when={viewed()}>
        {(shown) => (
          <div class="spec-view">
            <Show when={shown().value !== undefined} fallback={<pre class="spec-text">{shown().text}</pre>}>
              <Navigator value={shown().value!} />
            </Show>
          </div>
        )}
      </Show>
      <div class="spec-list" hidden={!!viewed()}>
        <p class="hint">
          Files here work in every workflow. A gRPC request looks its service up in the .proto files first, then asks
          the server.
        </p>
        <Show when={files().length} fallback={<p class="empty">No files yet.</p>}>
          <ul class="spec-files">
            <For each={files()}>
              {(path) => (
                <li>
                  <Show
                    when={renaming() === path}
                    fallback={
                      <button class="spec-open" title={`View ${path}`} onClick={() => view(path)}>
                        <span class="path">{path}</span>
                      </button>
                    }
                  >
                    {nameField(path)}
                  </Show>
                  <span class="spacer" />
                  <button title={`Rename ${path}`} onClick={() => setRenaming(path)}>
                    <Pencil size={14} />
                  </button>
                  <button title={`Remove ${path}`} onClick={() => remove(path)}>
                    <Trash size={14} />
                  </button>
                </li>
              )}
            </For>
          </ul>
        </Show>
        <div class="dialog-row">
          <label class="button">
            <FileUp size={14} />
            Upload files
            <input
              type="file"
              multiple
              accept=".proto,.yaml,.yml,.json"
              hidden
              onChange={(e) => upload(e.currentTarget.files)}
            />
          </label>
          <label class="button">
            <FolderUp size={14} />
            Upload folder
            <input
              type="file"
              hidden
              ref={(input) => (input.webkitdirectory = true)}
              onChange={(e) => upload(e.currentTarget.files)}
            />
          </label>
        </div>
        <form
          class="dialog-row"
          onSubmit={(e) => {
            e.preventDefault();
            download();
          }}
        >
          <input
            class="field"
            value={specUrl()}
            onInput={(e) => setSpecUrl(e.currentTarget.value)}
            placeholder="https://…/openapi.json"
            spellcheck={false}
          />
          <input
            class="field spec-name"
            value={specName()}
            onInput={(e) => setSpecName(e.currentTarget.value)}
            placeholder="Name, e.g. petstore"
            spellcheck={false}
          />
          <button type="submit" disabled={downloading() || !specUrl().trim()}>
            <Download size={14} />
            Add from URL
          </button>
        </form>
        <div class="dialog-header">Server reflection</div>
        <form
          class="dialog-row"
          onSubmit={(e) => {
            e.preventDefault();
            listServices();
          }}
        >
          <input
            class="field"
            value={address()}
            onInput={(e) => setAddress(e.currentTarget.value)}
            spellcheck={false}
          />
          <button type="submit" disabled={asking()}>
            <ListTree size={14} />
            List services
          </button>
        </form>
        <span class="error">{error()}</span>
        <Show when={services()}>
          {(list) => (
            <Show
              when={list().length}
              fallback={<p class="empty">Reflection works, but the server lists no services.</p>}
            >
              <ul class="services">
                <For each={list()}>
                  {(service) => (
                    <li>
                      <span class="path">{service.name}</span>
                      <ul>
                        <For each={service.methods}>
                          {(method) => (
                            <li class="path">
                              {method.name}
                              <Show when={method.requestStream || method.responseStream}>
                                <span class="kind">
                                  {[method.requestStream && "client stream", method.responseStream && "server stream"]
                                    .filter(Boolean)
                                    .join(", ")}
                                </span>
                              </Show>
                            </li>
                          )}
                        </For>
                      </ul>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
          )}
        </Show>
      </div>
    </dialog>
  );
}
