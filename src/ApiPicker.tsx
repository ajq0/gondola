import ArrowLeft from "@lucide/solid/icons/arrow-left";
import X from "@lucide/solid/icons/x";
import { createSignal, For, onSettled, Show } from "solid-js";

// One operation of an OpenAPI spec under Specs, see server/openapi.ts.
type Operation = {
  spec: string;
  method: string;
  path: string;
  id?: string;
  summary?: string;
  url: string;
  pathValues: Record<string, unknown>;
  query: string[];
  optionalQuery: string[];
  headers: string[];
  body?: unknown;
};

const propertyName = (name: string) => (/^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name));

// The url as code. Each {name} becomes ${path.name} in a template literal,
// so /users/{id} becomes `/users/${path.id}`.
function urlCode(url: string, names: string[]) {
  if (!names.length) return JSON.stringify(url);
  const literal = (text: string) => text.replace(/[`\\]|\$\{/g, (match) => `\\${match}`);
  const parts = url.split(/\{([^}]+)\}/);
  const code = parts.map((part, i) => {
    if (i % 2 === 0) return literal(part);
    if (propertyName(part) === part) return `\${path.${part}}`;
    return `\${path[${JSON.stringify(part)}]}`;
  });
  return `\`${code.join("")}\``;
}

// The request code for an operation. Path parameters come first in `path`,
// with the spec's default or example, and fill the url. Required headers
// come empty. Every query parameter is in `query`: a required one empty, an
// optional one undefined, which leaves it out until it gets a value.
function requestCode(operation: Operation) {
  const lines: string[] = [];
  const title = [operation.id, operation.summary].filter(Boolean).join(": ");
  if (title) lines.push(`// ${title}`);
  const names = Object.keys(operation.pathValues);
  if (names.length) {
    lines.push("const path = {");
    for (const name of names) lines.push(`  ${propertyName(name)}: ${JSON.stringify(operation.pathValues[name])},`);
    lines.push("};");
  }
  const headers = operation.headers.map((name) => `${JSON.stringify(name)}: ""`).join(", ");
  lines.push("return /** @satisfies {HttpRequest} */ ({");
  lines.push(`  method: "${operation.method}",`);
  lines.push(`  url: ${urlCode(operation.url, names)},`);
  if (operation.query.length || operation.optionalQuery.length) {
    lines.push("  query: {");
    for (const name of operation.query) lines.push(`    ${propertyName(name)}: "",`);
    for (const name of operation.optionalQuery) lines.push(`    ${propertyName(name)}: undefined,`);
    lines.push("  },");
  }
  lines.push(`  headers: ${headers ? `{ ${headers} }` : "{}"},`);
  if (operation.body !== undefined) lines.push(`  body: ${JSON.stringify(operation.body, null, 2).replaceAll("\n", "\n  ")},`);
  lines.push("});");
  return lines.join("\n");
}

// First lists the OpenAPI specs under Specs, then the operations of the one
// you pick, filtered by what you type. Picking an operation hands its request
// code to `onPick`.
export function ApiPicker(props: { onPick: (code: string) => void; onClose: () => void }) {
  let dialog!: HTMLDialogElement;
  const [operations, setOperations] = createSignal<Operation[]>();
  const [problems, setProblems] = createSignal<string[]>([]);
  const [spec, setSpec] = createSignal<string>();
  const [search, setSearch] = createSignal("");

  const specs = () => [...new Set((operations() ?? []).map((operation) => operation.spec))];
  const countIn = (name: string) => {
    const count = (operations() ?? []).filter((operation) => operation.spec === name).length;
    return `${count} ${count === 1 ? "operation" : "operations"}`;
  };

  const shown = () => {
    const words = search().toLowerCase().split(/\s+/).filter(Boolean);
    return (operations() ?? []).filter((operation) => {
      if (operation.spec !== spec()) return false;
      const text = [operation.method, operation.path, operation.id, operation.summary].join(" ").toLowerCase();
      return words.every((word) => text.includes(word));
    });
  };

  const openSpec = (name: string | undefined) => {
    setSearch("");
    setSpec(name);
  };

  const pick = (operation: Operation) => {
    dialog.close();
    props.onPick(requestCode(operation));
  };

  onSettled(() => {
    dialog.showModal();
    fetch("/api/operations")
      .then((res) => res.json())
      .then((reply) => {
        setOperations(reply.operations);
        setProblems(reply.problems);
      });
  });

  return (
    <dialog class="api-picker" ref={dialog} onClose={() => props.onClose()}>
      <div class="dialog-header">
        <Show when={spec()} fallback="Insert a request from OpenAPI">
          {(name) => (
            <>
              <button title="Back to the specs" onClick={() => openSpec(undefined)}>
                <ArrowLeft size={14} />
              </button>
              <span class="path">{name()}</span>
            </>
          )}
        </Show>
        <span class="spacer" />
        <button title="Close" onClick={() => dialog.close()}>
          <X size={14} />
        </button>
      </div>
      <Show
        when={spec()}
        fallback={
          <>
            <For each={problems()}>{(problem) => <p class="error">{problem}</p>}</For>
            <Show when={specs().length || !operations()} fallback={<p class="empty">No OpenAPI 3 specs yet. Add one under Specs.</p>}>
              <ul class="operations">
                <For each={specs()}>
                  {(name) => (
                    <li>
                      <button onClick={() => openSpec(name)}>
                        <span class="path">{name}</span>
                        <span class="summary">{countIn(name)}</span>
                      </button>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
          </>
        }
      >
        <form
          class="dialog-row"
          onSubmit={(e) => {
            e.preventDefault();
            if (shown().length) pick(shown()[0]);
          }}
        >
          <input
            class="field"
            placeholder="Filter by method, path or name"
            value={search()}
            onInput={(e) => setSearch(e.currentTarget.value)}
            spellcheck={false}
            ref={(input) => requestAnimationFrame(() => input.focus())}
          />
        </form>
        <ul class="operations">
          <For each={shown()}>
            {(operation) => (
              <li>
                <button onClick={() => pick(operation)}>
                  <span class="method">{operation.method}</span>
                  <span class="path">{operation.path}</span>
                  <span class="summary">{operation.summary ?? operation.id}</span>
                </button>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </dialog>
  );
}
