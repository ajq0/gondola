import ArrowDown01 from "@lucide/solid/icons/arrow-down-0-1";
import ArrowDown10 from "@lucide/solid/icons/arrow-down-1-0";
import ArrowDownFromLine from "@lucide/solid/icons/arrow-down-from-line";
import ArrowDownToLine from "@lucide/solid/icons/arrow-down-to-line";
import Download from "@lucide/solid/icons/download";
import Files from "@lucide/solid/icons/files";
import FolderOpen from "@lucide/solid/icons/folder-open";
import Play from "@lucide/solid/icons/play";
import RotateCcw from "@lucide/solid/icons/rotate-ccw";
import SquareStop from "@lucide/solid/icons/square-stop";
import { Dynamic } from "@solidjs/web";
import { type Accessor, createEffect, createMemo, createSignal, type Setter, Show } from "solid-js";
import { CodeEditor } from "./CodeEditor";
import { download } from "./download";
import { startDrag } from "./drag";
import { type Format, fileFormat, parse } from "./format";
import { type Json, removeAt, setAt } from "./json";
import { Navigator } from "./Navigator";
import TransformWorker from "./transform.worker?worker";

// A JSON step outputs a document you open, paste or drop, with your edits.
// A transform outputs what its code returns. A request sends the request its
// code returns and outputs the reply body.
export type StepKind = "json" | "transform" | "request";

// `value` is the last good output; it stays while `error` is set. A request
// also records a fingerprint of the request it sent, to tell when it's stale,
// and its reply's status, headers and time in ms. A reply that is an event
// stream is a `stream`, and its value is the array of messages so far.
export type Result = {
  value?: Json;
  error: string;
  ranWith?: string;
  status?: number;
  headers?: Record<string, string>;
  ms?: number;
  stream?: boolean;
  // How a WebSocket closed, shown in the header.
  close?: { code: number; reason: string };
  // How many pages a request with pages on fetched.
  pages?: number;
};

// What a step hands to later steps: its output as `body`, and its reply's
// status and headers when it's a request. Code sees the step above's as
// `input` (or `body`), `status` and `headers`, and every earlier one's as
// `steps.name`.
export type Output = { body: Json | undefined; status?: number; headers?: Record<string, string> };

export type Outputs = Record<string, Output>;

// A step as the server stores it. `original` is a JSON step's document as
// loaded, in `format`. `cached` is what a reload restores: a JSON step's
// edited document or a request's last good run and the format of its reply.
export type SavedStep = {
  name: string;
  kind: StepKind;
  code?: string;
  paginate?: boolean;
  original?: Json;
  format?: Format;
  cached?: Omit<Result, "error"> & { format?: Format };
};

export type StepState = {
  name: string;
  kind: StepKind;
  code: Accessor<string>;
  setCode: Setter<string>;
  // A request with pages on runs its code again for every next page.
  paginate: Accessor<boolean>;
  setPaginate: Setter<boolean>;
  original: Accessor<Json | undefined>;
  // What a JSON step loaded or a request's reply came as. Transforms output JSON.
  format: Accessor<Format>;
  result: Accessor<Result>;
  setResult: Setter<Result>;
  running: Accessor<boolean>;
  // A request whose code now builds a different request than the one it sent.
  stale: () => boolean;
  // Runs a code step now. Resolves to the new result, or to undefined when
  // the run failed or a newer one replaced it.
  run: (input: Output, steps: Outputs) => Promise<Result | undefined>;
  // Runs a request's code without sending, to see whether it's stale.
  prepare: (input: Output, steps: Outputs) => Promise<void>;
  // Stops a request that is waiting or streaming. A stopped stream completes
  // with the messages that arrived.
  stop: () => void;
  // Replaces a JSON step's document and drops its edits. Without a format
  // it guesses, see `parse`.
  load: (text: string, format?: Format) => void;
};

// A short hash, so a request's fingerprint stays small however big it is.
function fingerprint(text: string) {
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (Math.imul(31, hash) + text.charCodeAt(i)) | 0;
  return hash.toString(36);
}

// Code steps start with `steps;` and `input;`, which do nothing but put both
// names in front of you.
export const starterCode: Record<StepKind, string> = {
  json: "",
  transform: "steps;\ninput;\nreturn input;\n",
  request:
    'steps;\ninput;\nreturn /** @satisfies {HttpRequest} */ ({\n  method: "GET",\n  url: "https://api.github.com/users/octocat",\n  headers: {},\n});\n',
};

export function createStepState(saved: SavedStep): StepState {
  const { name, kind } = saved;
  const [code, setCode] = createSignal(saved.code ?? "");
  const [paginate, setPaginate] = createSignal(saved.paginate ?? false);
  const [original, setOriginal] = createSignal(saved.original);
  const [format, setFormat] = createSignal<Format>(saved.format ?? saved.cached?.format ?? "json");
  const [result, setResult] = createSignal<Result>({ value: saved.original, ...saved.cached, error: "" });
  const [running, setRunning] = createSignal(false);
  // The fingerprint of the request the code builds now, or of its error.
  const [wouldSend, setWouldSend] = createSignal<string>();
  let runs = 0;
  let prepares = 0;
  let sending: AbortController | undefined;

  const stale = () => {
    const { ranWith } = result();
    return ranWith !== undefined && wouldSend() !== undefined && ranWith !== wouldSend();
  };

  const prepare = async (input: Output, steps: Outputs) => {
    const id = ++prepares;
    let key: string;
    try {
      key = fingerprint(JSON.stringify(await runCode(code(), input, steps)));
    } catch (error) {
      key = fingerprint(String(error));
    }
    if (id === prepares) setWouldSend(key);
  };

  // With pages on, the code runs again after each reply, with that reply as
  // `page`, until it returns null. The output is the pages' bodies, joined
  // into one array when they are arrays, and grows with each page. Stop keeps
  // the pages so far.
  const sendPages = async (input: Output, steps: Outputs, id: number) => {
    const started = performance.now();
    const bodies: Json[] = [];
    const sent: string[] = [];
    let page: Output | undefined;
    let next: Result = { value: [], error: "" };
    for (;;) {
      const request = await runCode(code(), input, steps, page);
      if (request === null) break;
      const key = fingerprint(JSON.stringify(request));
      if (sent.includes(key)) throw "The code built the same request twice. Return null after the last page.";
      sent.push(key);
      let reply: Reply;
      try {
        ({ reply } = await sendRequest(request, sending!.signal, () => {}));
      } catch (error) {
        if (sending!.signal.aborted) break;
        throw error;
      }
      bodies.push(reply.value ?? null);
      page = { body: reply.value, status: reply.status, headers: reply.headers };
      const value = bodies.every(Array.isArray) ? bodies.flat() : [...bodies];
      const ms = Math.round(performance.now() - started);
      next = { value, status: reply.status, headers: reply.headers, ms, pages: bodies.length, ranWith: sent[0], error: "" };
      if (id === runs) setResult(next);
    }
    return next;
  };

  const run = async (input: Output, steps: Outputs) => {
    const id = ++runs;
    setRunning(true);
    try {
      let next: Result;
      let nextFormat: Format = "json";
      if (kind === "request") sending = new AbortController();
      if (kind === "request" && paginate()) next = await sendPages(input, steps, id);
      else next = { value: await runCode(code(), input, steps), error: "" };
      if (kind === "request" && !paginate()) {
        const output = next.value!;
        const ranWith = fingerprint(JSON.stringify(output));
        const { reply, format } = await sendRequest(output, sending!.signal, (reply) => {
          if (id === runs) setResult({ ...reply, error: "", ranWith });
        });
        next = { ...reply, error: "", ranWith };
        nextFormat = format;
      }
      if (id !== runs) return;
      setResult(next);
      setFormat(nextFormat);
      if (next.ranWith) setWouldSend(next.ranWith);
      return next;
    } catch (error) {
      if (id === runs) setResult({ ...result(), error: String(error) });
    } finally {
      if (id === runs) setRunning(false);
    }
  };

  const load = (text: string, format?: Format) => {
    let doc: ReturnType<typeof parse>;
    try {
      doc = parse(text, format);
    } catch (error) {
      setResult({ ...result(), error: (error as Error).message });
      return;
    }
    setOriginal(doc.value);
    setFormat(doc.format);
    setResult({ value: doc.value, error: "" });
  };

  const stop = () => sending?.abort();

  return {
    name,
    kind,
    code,
    setCode,
    paginate,
    setPaginate,
    original,
    format,
    result,
    setResult,
    running,
    stale,
    run,
    prepare,
    stop,
    load,
  };
}

const timeoutMs = 5000;

// Runs a step's code in a worker. Rejects with a message to show the user.
function runCode(code: string, input: Output, steps: Outputs, page?: Output): Promise<Json> {
  return new Promise((resolve, reject) => {
    const worker = new TransformWorker();
    const timer = setTimeout(() => {
      worker.terminate();
      reject(`Stopped after ${timeoutMs / 1000} s. Does the code loop forever?`);
    }, timeoutMs);
    worker.onmessage = (e: MessageEvent<{ value: Json } | { error: string }>) => {
      clearTimeout(timer);
      worker.terminate();
      if ("error" in e.data) reject(e.data.error);
      else resolve(e.data.value);
    };
    worker.postMessage({ code, input: { ...input, body: input.body ?? null }, steps, page });
  });
}

type Reply = Omit<Result, "error" | "ranWith">;

// Sends the request the code returned through the server, which fills in
// secrets, and reads the server's NDJSON reply, see server/api.ts. Calls
// `onUpdate` with the reply so far as each message of a stream arrives.
// Rejects with a message to show the user.
async function sendRequest(request: Json, signal: AbortSignal, onUpdate: (reply: Reply) => void) {
  const started = performance.now();
  let reply: Reply | undefined;
  let format: Format = "json";
  const messages: Json[] = [];
  try {
    const res = await fetch("/api/request", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(request),
      signal,
    });
    for await (const line of lines(res.body!)) {
      const data = JSON.parse(line);
      if (data.error) throw data.error;
      if (data.head) {
        reply = { value: data.head.stream ? [] : undefined, status: data.head.status, headers: data.head.headers };
        if (data.head.stream) reply.stream = true;
        format = data.head.format;
      }
      if ("body" in data) reply!.value = data.body;
      if (data.close) reply!.close = data.close;
      if (data.message) {
        messages.push(data.message);
        reply!.value = [...messages];
        onUpdate({ ...reply! });
      }
    }
  } catch (error) {
    if (!signal.aborted) throw error;
    if (!reply?.stream) throw "Stopped before the reply came.";
  }
  if (!reply) throw "The server closed the connection without a reply.";
  reply.ms = Math.round(performance.now() - started);
  if (reply.status! >= 400) throw `HTTP ${reply.status} in ${reply.ms} ms: ${JSON.stringify(reply.value).slice(0, 200)}`;
  return { reply, format };
}

async function* lines(body: ReadableStream<Uint8Array>) {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop()!;
    yield* lines.filter((line) => line);
  }
}

export type RunScope = "step" | "to" | "from";

type Props = {
  step: StepState;
  // The previous step's output, whose body is undefined until it has one.
  input: Output;
  steps: Outputs;
  active: boolean;
  // Set while a run of one or more steps is going.
  busy: boolean;
  // Whether code steps rerun on their own. Off during a run, which runs them
  // itself, except while a stream is open.
  live: boolean;
  codeHeight: number;
  onCodeHeight: (height: number) => void;
  onRun: (scope: RunScope) => void;
  // Shown and saved in place of the step's name, e.g. a request's name in
  // the tree. onRename then renames that.
  name?: string;
  // Returns what's wrong with the name, or "" once the step is renamed.
  onRename: (name: string) => string;
  // Called when a JSON step's document changes, to cache it.
  onCache: (result: Result) => void;
};

// A step's panel. Every step stays mounted while another is shown, so
// transforms keep running and each output keeps its folds. A transform reruns
// 300 ms after its code or any earlier output changes, so edits flow down the
// chain. A request only sends when asked to, but its code reruns the same way
// to tell whether it's stale.
export function Step(props: Props) {
  // When the first change since the last rerun came. A rerun waits for 300 ms
  // without changes, but no more than 1 s after that, so a stream that sends
  // faster than every 300 ms still updates the steps below.
  let firstChange: number | undefined;
  createEffect(
    () => ({ code: props.step.code(), input: props.input, steps: props.steps, live: props.live }),
    ({ input, steps, live }) => {
      if (props.step.kind === "json" || input.body === undefined || !live) return;
      firstChange ??= Date.now();
      const timer = setTimeout(() => {
        firstChange = undefined;
        if (props.step.kind === "transform") props.step.run(input, steps);
        else props.step.prepare(input, steps);
      }, Math.min(300, firstChange + 1000 - Date.now()));
      return () => clearTimeout(timer);
    },
  );

  createEffect(
    () => (props.step.kind === "json" ? props.step.result().value : undefined),
    (value) => {
      if (value === undefined) return;
      const timer = setTimeout(() => props.onCache({ value, error: "" }), 500);
      return () => clearTimeout(timer);
    },
  );

  // A stream's messages show newest first unless you switch it. The output
  // keeps them in arrival order either way.
  const [newestFirst, setNewestFirst] = createSignal(true);
  const statusText = () => {
    const { status, ms, stream, value, close, pages } = props.step.result();
    if (status === undefined) return "";
    if (pages !== undefined && props.step.running()) return `${status}, ${count(pages, "page")} so far`;
    if (pages !== undefined) return `${status} in ${ms} ms, ${count(pages, "page")}`;
    if (!stream) return `${status} in ${ms} ms`;
    const messages = count((value as Json[]).length, "message");
    if (props.step.running()) return `${status}, streaming, ${messages}`;
    let text = `${status}, complete in ${ms} ms, ${messages}`;
    if (close) text += `, closed ${close.code} ${close.reason}`;
    return text.trim();
  };

  const edited = createMemo(
    () => props.step.kind === "json" && JSON.stringify(props.step.result().value) !== JSON.stringify(props.step.original()),
  );
  // A new object per load, so keying the navigator on it resets folds and
  // selection when a document is loaded but not when it is edited.
  const loaded = createMemo(() => ({ doc: props.step.original() }));
  // A JSON step's document takes the focus when the step is shown or a new
  // document loads, the way a code step's editor does when it mounts.
  let section!: HTMLElement;
  createEffect(
    () => props.active && props.step.kind === "json" && loaded(),
    (focus) => {
      if (focus) section.querySelector<HTMLElement>(".tree")?.focus();
    },
  );
  // The output keeps at least 80 px below the editor.
  const resizeCode = (e: PointerEvent) => {
    const start = props.codeHeight;
    const panel = (e.currentTarget as HTMLElement).parentElement!;
    startDrag(e, (_, dy) => props.onCodeHeight(Math.min(start + dy, panel.clientHeight - 120)));
  };
  const edit = (change: (doc: Json) => Json) =>
    props.step.setResult({ value: change(props.step.result().value!), error: "" });

  const shownName = () => props.name ?? props.step.name;
  const name = () => (
    <>
      <input
        class="step-name"
        value={shownName()}
        spellcheck={false}
        title="Rename"
        onInput={(e) => e.currentTarget.setCustomValidity("")}
        onChange={(e) => {
          e.currentTarget.setCustomValidity(props.onRename(e.currentTarget.value.trim()));
          e.currentTarget.reportValidity();
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") e.currentTarget.value = shownName();
          if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
        }}
      />
      <span class="kind">{props.step.kind}</span>
    </>
  );
  const runRange = () => (
    <>
      <button title="Run every step up to this one" disabled={props.busy} onClick={() => props.onRun("to")}>
        <ArrowDownToLine size={14} />
      </button>
      <button title="Run this step and every one after it" disabled={props.busy} onClick={() => props.onRun("from")}>
        <ArrowDownFromLine size={14} />
      </button>
    </>
  );

  // A code step has a bar for the step above its code and one for the output
  // above the output. A JSON step's document is its output, so it has one bar.
  return (
    <section ref={section} class={["detail", { hidden: !props.active }]}>
      <Show when={props.step.kind !== "json"}>
        <div class="card">
          <div class="pane-header">
            {name()}
            <Show
              when={props.step.kind === "request" && props.step.running()}
              fallback={
                <button disabled={props.busy} onClick={() => props.onRun("step")}>
                  <Play size={14} />
                  Run
                </button>
              }
            >
              <button onClick={() => props.step.stop()}>
                <SquareStop size={14} />
                Stop
              </button>
            </Show>
            {runRange()}
          </div>
          <Show when={props.active}>
            <CodeEditor
              value={props.step.code()}
              onChange={(code) => props.step.setCode(code)}
              kind={props.step.kind}
              name={props.step.name}
            />
          </Show>
        </div>
        <div class="row-resizer" onPointerDown={resizeCode} />
      </Show>
      <div class="card result">
        <div class="pane-header">
          <Show
            when={props.step.kind === "json"}
            fallback={
              <>
                output
                <span class="status">{statusText()}</span>
              </>
            }
          >
            {name()}
            <label class="button">
              <FolderOpen size={14} />
              Open
              <input
                type="file"
                accept=".json,.yaml,.yml,application/json,application/yaml"
                hidden
                onChange={async (e) => {
                  const file = e.currentTarget.files?.[0];
                  e.currentTarget.value = "";
                  if (file) props.step.load(await file.text(), fileFormat(file.name));
                }}
              />
            </label>
            <Show when={edited()}>
              <button
                title="Drop the edits"
                onClick={() => props.step.setResult({ value: props.step.original(), error: "" })}
              >
                <RotateCcw size={14} />
                Reset
              </button>
            </Show>
            {runRange()}
          </Show>
          <Show when={props.step.stale()}>
            <span class="stale">stale</span>
          </Show>
          <Show when={props.step.result().stream}>
            <button
              title={newestFirst() ? "Newest first, show oldest first" : "Oldest first, show newest first"}
              onClick={() => setNewestFirst(!newestFirst())}
            >
              <Dynamic component={newestFirst() ? ArrowDown10 : ArrowDown01} size={14} />
            </button>
          </Show>
          <span class="spacer" />
          <Show when={props.step.kind === "request"}>
            <button
              class={{ on: props.step.paginate() }}
              aria-pressed={props.step.paginate() ? "true" : "false"}
              title="Pages: run the code again for each next page, with the previous reply as page, until it returns null"
              onClick={() => props.step.setPaginate(!props.step.paginate())}
            >
              <Files size={14} />
              Pages
            </button>
          </Show>
          <button
            title={`Save as ${props.step.format()}`}
            disabled={props.step.result().value === undefined}
            onClick={() => download(shownName(), props.step.result().value!, props.step.format())}
          >
            <Download size={14} />
            Download
          </button>
        </div>
        <Show when={props.step.result().error}>
          <p class="step-error">{props.step.result().error}</p>
        </Show>
        <Show when={props.step.result().value !== undefined} fallback={<p class="empty">{emptyText[props.step.kind]}</p>}>
          <Show when={props.step.kind === "json"} fallback={<Navigator value={props.step.result().value!} reversed={props.step.result().stream && newestFirst()} />}
          >
            <Show when={loaded()} keyed>
              {(_loaded) => (
                <Navigator
                  value={props.step.result().value!}
                  onEdit={(path, value) => edit((doc) => setAt(doc, path, value))}
                  onDelete={(paths) => edit((doc) => removeAt(doc, paths))}
                />
              )}
            </Show>
          </Show>
        </Show>
      </div>
    </section>
  );
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const emptyText: Record<StepKind, string> = {
  json: "Open, drop or paste JSON or YAML.",
  transform: "No output yet.",
  request: "Not run yet.",
};
