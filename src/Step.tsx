import Download from "@lucide/solid/icons/download";
import Play from "@lucide/solid/icons/play";
import Trash from "@lucide/solid/icons/trash";
import { type Accessor, createEffect, createMemo, createSignal, type Setter, Show } from "solid-js";
import { CodeEditor } from "./CodeEditor";
import { downloadJson } from "./download";
import type { Json } from "./json";
import { Navigator } from "./Navigator";
import TransformWorker from "./transform.worker?worker";

export type StepKind = "transform" | "request";

// `value` is the last good output; it stays while `error` is set. A request
// also records what it ran with, to tell when it's stale, and its status.
export type Result = { value?: Json; error: string; ranWith?: string; status?: string };

export type StepState = {
  name: string;
  kind: StepKind;
  code: Accessor<string>;
  setCode: Setter<string>;
  result: Accessor<Result>;
  setResult: Setter<Result>;
};

export type Outputs = Record<string, Json | undefined>;

export const starterCode: Record<StepKind, string> = {
  transform: "return input;\n",
  request: 'return {\n  method: "GET",\n  url: "https://api.github.com/users/octocat",\n  headers: {},\n};\n',
};

export function createStepState(name: string, kind: StepKind, code: string): StepState {
  const [codeSignal, setCode] = createSignal(code);
  const [result, setResult] = createSignal<Result>({ error: "" });
  return { name, kind, code: codeSignal, setCode, result, setResult };
}

const timeoutMs = 5000;

// Runs a step's code in a worker. Rejects with a message to show the user.
function runCode(code: string, input: Json, steps: Outputs): Promise<Json> {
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
    worker.postMessage({ code, input, steps });
  });
}

// Sends the request the code returned through the server, which fills in
// secrets. Rejects with a message to show the user.
async function sendRequest(request: Json): Promise<{ value: Json; status: string }> {
  const started = performance.now();
  const res = await fetch("/api/request", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(request),
  });
  const reply = await res.json();
  if (!res.ok) throw reply.error;
  const status = `${reply.status} in ${Math.round(performance.now() - started)} ms`;
  if (reply.status >= 400) throw `HTTP ${status}: ${JSON.stringify(reply.body).slice(0, 200)}`;
  return { value: reply.body, status };
}

type Props = {
  step: StepState;
  // The previous step's output, undefined until it has one.
  input: Json | undefined;
  steps: Outputs;
  active: boolean;
  onActivate: () => void;
  onRemove: () => void;
};

// A transform reruns 300 ms after its code or any earlier output changes, so
// edits flow down the chain. A request runs only when asked to.
export function Step(props: Props) {
  let runs = 0;
  // What a run would use now, to compare with what the last request ran with.
  const runKey = createMemo(() => JSON.stringify({ code: props.step.code(), input: props.input, steps: props.steps }));
  const stale = () => props.step.result().ranWith !== undefined && props.step.result().ranWith !== runKey();

  // A request needs no input, so it can fetch a workflow's first document.
  const runRequest = async () => {
    const { input, steps } = props;
    const run = ++runs;
    const ranWith = runKey();
    try {
      const { value, status } = await sendRequest(await runCode(props.step.code(), input ?? null, steps));
      if (run === runs) props.step.setResult({ value, error: "", ranWith, status });
    } catch (error) {
      if (run === runs) props.step.setResult({ ...props.step.result(), error: String(error) });
    }
  };

  createEffect(
    () => ({ kind: props.step.kind, code: props.step.code(), input: props.input, steps: props.steps }),
    ({ kind, code, input, steps }) => {
      if (kind !== "transform" || input === undefined) return;
      const timer = setTimeout(() => {
        const run = ++runs;
        runCode(code, input, steps).then(
          (value) => {
            if (run === runs) props.step.setResult({ value, error: "" });
          },
          (error: string) => {
            if (run === runs) props.step.setResult({ value: props.step.result().value, error });
          },
        );
      }, 300);
      return () => clearTimeout(timer);
    },
  );

  return (
    <section class={["step", { active: props.active }]}>
      <div class="pane-header">
        {props.step.name}
        <span class="kind">{props.step.kind}</span>
        <Show when={props.step.kind === "request"}>
          <button onClick={runRequest}>
            <Play size={14} />
            Run
          </button>
          <span class="status">{props.step.result().status}</span>
          <Show when={stale()}>
            <span class="stale">stale</span>
          </Show>
        </Show>
        <span class="error">{props.step.result().error}</span>
        <span class="spacer" />
        <button
          disabled={props.step.result().value === undefined}
          onClick={() => downloadJson(`${props.step.name}.json`, props.step.result().value!)}
        >
          <Download size={14} />
          Download
        </button>
        <button title="Remove step" onClick={() => props.onRemove()}>
          <Trash size={14} />
        </button>
      </div>
      <Show
        when={props.active}
        fallback={
          <pre class="code-preview" onClick={() => props.onActivate()}>
            {props.step.code()}
          </pre>
        }
      >
        <CodeEditor value={props.step.code()} onChange={(code) => props.step.setCode(code)} />
      </Show>
      <Show when={props.step.result().value !== undefined}>
        <div class="step-output">
          <Navigator value={props.step.result().value!} />
        </div>
      </Show>
    </section>
  );
}
