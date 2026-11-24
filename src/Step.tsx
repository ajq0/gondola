import Download from "@lucide/solid/icons/download";
import Trash from "@lucide/solid/icons/trash";
import { type Accessor, createEffect, type Setter, Show } from "solid-js";
import { CodeEditor } from "./CodeEditor";
import { downloadJson } from "./download";
import type { Json } from "./json";
import { Navigator } from "./Navigator";
import TransformWorker from "./transform.worker?worker";

// `value` is the last good output; it stays while `error` is set.
export type Result = { value?: Json; error: string };

export type StepState = {
  id: number;
  name: string;
  code: Accessor<string>;
  setCode: Setter<string>;
  result: Accessor<Result>;
  setResult: Setter<Result>;
};

export type Outputs = Record<string, Json | undefined>;

const timeoutMs = 5000;

// Rejects with a message to show the user.
function runTransform(code: string, input: Json, steps: Outputs): Promise<Json> {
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

type Props = {
  step: StepState;
  // The previous step's output, undefined until it has one.
  input: Json | undefined;
  steps: Outputs;
  active: boolean;
  onActivate: () => void;
  onRemove: () => void;
};

// A transform step. It reruns 300 ms after its code or any earlier output
// changes, so edits flow down the chain.
export function Step(props: Props) {
  let runs = 0;

  createEffect(
    () => ({ code: props.step.code(), input: props.input, steps: props.steps }),
    ({ code, input, steps }) => {
      if (input === undefined) return;
      const timer = setTimeout(() => {
        const run = ++runs;
        runTransform(code, input, steps).then(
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
