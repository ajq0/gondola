import CircleExclamationPoint from "@lucide/solid/icons/circle-exclamation-point";
import Code from "@lucide/solid/icons/code";
import FileBraces from "@lucide/solid/icons/file-braces";
import Globe from "@lucide/solid/icons/globe";
import LoaderCircle from "@lucide/solid/icons/loader-circle";
import Play from "@lucide/solid/icons/play";
import Plus from "@lucide/solid/icons/plus";
import { Dynamic } from "@solidjs/web";
import { type Accessor, createEffect, createMemo, createSignal, flush, For, onSettled, type Setter, Show } from "solid-js";
import { type Json, preview } from "./json";
import { type Format, fileFormat } from "./format";
import { jsonType } from "./jsonType";
import { laneMark, lanesOf, readsOf } from "./lanes";
import { setTypes } from "./monaco";
import { storedNumber } from "./stored";
import { Popover } from "./Popover";
import {
  createStepState,
  type Outputs,
  type Output,
  type Result,
  type RunScope,
  type SavedStep,
  Step,
  type StepKind,
  type StepState,
  starterCode,
} from "./Step";

const typeOf = (value: Json | undefined) => (value === undefined ? "undefined" : jsonType(value));
const summary = (value: Json | undefined) => (value === undefined ? "" : preview(value));

// A request step's starter code marks what it returns as HttpRequest, so
// the editor completes and checks its fields.
const requestDeclarations = `declare const secrets: Record<string, string>;
/** With Pages on: the previous page's reply, or undefined before the first page. Return null after the last page. */
declare const page: { body: any; status: number; headers: Record<string, string> } | undefined;
/** What a request step returns. */
interface HttpRequest {
  /** Defaults to GET. */
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS";
  /** http(s):// or ws(s)://. secrets.NAME works here, in query, headers, the body and send. */
  url: string;
  /** Appended to the url, encoded. undefined or null leaves a parameter out, and an array repeats it, e.g. { tag: ["a", "b"] } is ?tag=a&tag=b. */
  query?: Record<string, string | number | boolean | null | undefined | (string | number | boolean)[]>;
  headers?: Record<string, string>;
  /** A string goes out as is. Anything else goes out as JSON with content-type application/json. */
  body?: unknown;
  /** For ws(s):// urls, the messages to send once connected. Strings go as they are, anything else as JSON. */
  send?: unknown[];
}
/** A gRPC call. GrpcRequest is one per method the .proto files under Specs or the server's reflection know. */
interface GrpcCall<Method extends string, Message> {
  /** grpc://host:port, or grpcs://host:port for TLS. */
  url: \`grpc://\${string}\` | \`grpcs://\${string}\`;
  /** "package.Service/Method". Unary and server-streaming methods work. */
  method: Method;
  /** The request message as JSON, with field names as in the .proto. */
  message?: Message;
  /** secrets.NAME works here. */
  metadata?: Record<string, string>;
}
`;

const kindIcons: Record<StepKind, typeof Code> = { json: FileBraces, transform: Code, request: Globe };

// What a request step talks to, from the first url in its code: http,
// https, grpc, grpcs, ws or wss. Undefined until the code names one.
export const schemeOf = (step: StepState) =>
  step.kind === "request" ? /\b(grpcs?|wss?|https?):\/\//.exec(step.code())?.[1] : undefined;
const stepKinds: [StepKind, string][] = [
  ["json", "JSON"],
  ["transform", "Transform"],
  ["request", "Request"],
];

// A loaded workflow: its steps, the picked one and whether a run is going.
// Each step reads the previous output as `input` and every earlier output by
// name. The first step's `input` is null.
export type WorkflowState = {
  // Names its folder under workflows/.
  id: string;
  steps: Accessor<StepState[]>;
  setSteps: Setter<StepState[]>;
  // The step whose panel shows when this workflow is shown. None at first.
  picked: Accessor<string | undefined>;
  pick: (name: string | undefined) => void;
  busy: Accessor<boolean>;
  running: () => boolean;
  inputOf: (i: number) => Output;
  outputsBefore: (i: number) => Outputs;
  runRange: (from: number, to: number) => Promise<void>;
  // Returns what's wrong with the name, or "" once it's renamed.
  rename: (step: StepState, name: string) => string;
  add: (kind: StepKind) => StepState;
  // Copies a step, code, document and last output, to right after it.
  duplicate: (step: StepState) => StepState;
  remove: (step: StepState) => void;
  // Loads JSON or YAML into the picked step when it's a JSON step, or else
  // into a new JSON step.
  load: (text: string, format?: Format) => void;
  // Called with a JSON step's edited document or a request's last good run.
  cache: (step: StepState, result: Result) => void;
};

// A request's workflow is `single`: it keeps its one step, so a paste or
// drop doesn't add a JSON step to it.
export function createWorkflowState(
  id: string,
  saved: SavedStep[],
  single: boolean,
  cache: (step: StepState, result: Result) => void,
): WorkflowState {
  const [steps, setSteps] = createSignal(saved.map(createStepState));
  const [picked, pick] = createSignal<string>();
  const [busy, setBusy] = createSignal(false);

  const outputOf = (step: StepState): Output => {
    const { value, status, headers } = step.result();
    return { body: value, status, headers };
  };
  const inputOf = (i: number) => (i === 0 ? { body: null } : outputOf(steps()[i - 1]));
  const outputsBefore = (i: number) => {
    const outputs: Outputs = {};
    for (const step of steps().slice(0, i)) outputs[step.name] = outputOf(step);
    return outputs;
  };

  // Runs steps `from` to `to` in order, each on the output of the one before.
  // JSON steps have nothing to run. A failed step stops the run and is picked.
  const runRange = async (from: number, to: number) => {
    if (busy()) return;
    setBusy(true);
    try {
      for (let i = from; i <= to; i++) {
        const step = steps()[i];
        if (step.kind === "json") continue;
        flush();
        const result = await step.run(inputOf(i), outputsBefore(i));
        if (!result) {
          pick(step.name);
          return;
        }
        if (step.kind === "request") cache(step, result);
      }
    } finally {
      setBusy(false);
    }
  };

  // Renames a step and the `steps.oldName` references to it in other steps'
  // code. The renamed step is a new state, so its panel starts fresh with a
  // new editor.
  const rename = (step: StepState, name: string) => {
    if (name === step.name) return "";
    if (!/^[A-Za-z_]\w*$/.test(name)) return "Use letters, digits and _, starting with a letter or _, so code can say steps.name.";
    if (steps().some((other) => other.name === name)) return `There is already a step named ${name}.`;
    const renamed = createStepState({
      name,
      kind: step.kind,
      code: step.code(),
      paginate: step.paginate(),
      original: step.original(),
      format: step.format(),
      cached: step.result(),
    });
    const reference = new RegExp(`\\bsteps\\.${step.name}\\b`, "g");
    for (const other of steps()) other.setCode(other.code().replace(reference, `steps.${name}`));
    setSteps(steps().map((other) => (other === step ? renamed : other)));
    if (picked() === step.name) pick(name);
    // The cache goes by name. A JSON step caches itself when its panel
    // mounts; a request's last run has to be cached again.
    if (step.kind === "request") cache(renamed, renamed.result());
    return "";
  };

  // Numbers continue after the highest one in use, so a later step's
  // `steps.stepN` never points at a different step.
  const add = (kind: StepKind) => {
    const numbers = steps().map((step) => Number(step.name.replace(/^step/, "")) || 0);
    const step = createStepState({ name: `step${Math.max(0, ...numbers) + 1}`, kind, code: starterCode[kind] });
    setSteps([...steps(), step]);
    pick(step.name);
    return step;
  };

  // The copy of `users` is `users2`, of `step2` the next number after the
  // highest `stepN`, like a new step's.
  const duplicate = (step: StepState) => {
    const base = step.name.replace(/\d+$/, "");
    let highest = 1;
    for (const other of steps()) {
      const number = other.name.startsWith(base) && /^\d+$/.exec(other.name.slice(base.length));
      if (number) highest = Math.max(highest, Number(number[0]));
    }
    const name = `${base}${highest + 1}`;
    const copy = createStepState({
      name,
      kind: step.kind,
      code: step.code(),
      paginate: step.paginate(),
      original: step.original(),
      format: step.format(),
      cached: step.result(),
    });
    const at = steps().indexOf(step);
    setSteps(steps().toSpliced(at + 1, 0, copy));
    return copy;
  };

  const load = (text: string, format?: Format) => {
    if (single) return;
    const current = steps().find((step) => step.name === picked());
    const target = current?.kind === "json" ? current : add("json");
    target.load(text, format);
  };

  return {
    id,
    steps,
    setSteps,
    picked,
    pick,
    busy,
    running: () => steps().some((step) => step.running()),
    inputOf,
    outputsBefore,
    runRange,
    rename,
    add,
    remove: (step) => setSteps(steps().filter((other) => other !== step)),
    duplicate,
    load,
    cache,
  };
}

// A workflow's steps in the sidebar, with the lanes of which step reads
// which, and a + that adds a step of the kind picked. Clicking a step shows
// its panel.
export function StepList(props: { workflow: WorkflowState; shown: boolean; onPick: (name: string) => void }) {
  const steps = () => props.workflow.steps();
  const active = () => (props.shown ? props.workflow.picked() : undefined);
  const lanes = createMemo(() =>
    lanesOf(readsOf(steps().map((step) => ({ name: step.name, kind: step.kind, code: step.code() })))),
  );
  const activeIndex = () => steps().findIndex((step) => step.name === active());
  const add = (kind: StepKind) => props.onPick(props.workflow.add(kind).name);

  return (
    <>
      <For each={steps()}>
        {(step, i) => (
          <div class={["step-row", { active: active() === step.name }]} data-step={step.name} data-runs={step.kind === "json" ? undefined : ""}>
            <button class="step-pick" onClick={() => props.onPick(step.name)}>
              <Show when={lanes().length}>
                <span class="lanes">
                  <For each={lanes()}>
                    {(lane) => (
                      <span
                        class={[
                          "lane",
                          laneMark(lane, i()),
                          { related: lane.from === activeIndex() || lane.readers.has(activeIndex()) },
                        ]}
                      />
                    )}
                  </For>
                </span>
              </Show>
              <Show
                when={step.running() && (props.workflow.busy() || step.kind === "request")}
                fallback={<Dynamic component={kindIcons[step.kind]} size={14} />}
              >
                <LoaderCircle size={14} class="spin" />
              </Show>
              <Show when={schemeOf(step)}>{(scheme) => <span class="scheme">{scheme()}</span>}</Show>
              <span class="name">{step.name}</span>
              <span class="spacer" />
              <Show when={step.stale()}>
                <span class="stale">stale</span>
              </Show>
              <Show when={step.result().error}>
                <span class="error" title={step.result().error}>
                  <CircleExclamationPoint size={14} />
                </span>
              </Show>
              <span class="summary">{summary(step.result().value)}</span>
            </button>
            <Show when={step.kind !== "json"}>
              <button
                class="row-action"
                title={`Run ${step.name}`}
                disabled={props.workflow.busy()}
                onClick={() => props.workflow.runRange(i(), i())}
              >
                <Play size={14} />
              </button>
            </Show>
          </div>
        )}
      </For>
      <Popover class="add-step" title="Add a step" label={<Plus size={14} />}>
        {(close) => (
          <div class="popover-menu">
            <For each={stepKinds}>
              {([kind, label]) => (
                <button
                  onClick={() => {
                    close();
                    add(kind);
                  }}
                >
                  <Dynamic component={kindIcons[kind]} size={14} />
                  {label}
                </button>
              )}
            </For>
          </div>
        )}
      </Popover>
    </>
  );
}

type Props = {
  workflow: WorkflowState;
  // Every loaded workflow stays mounted, so its runs and streams go on, but
  // only the shown one takes pastes and drops and sets the editor's types.
  shown: boolean;
  onSave: (steps: SavedStep[]) => void;
  // Changes when the files under Specs may have changed.
  specsVersion: number;
  // A request's name in the tree, which its one step's panel shows and
  // renames in place of the step's own name.
  requestName?: string;
  onRenameRequest?: (name: string) => void;
};

// Set by dragging the handle, and the same in every workflow, so every
// step's editor has the same size.
const [codeHeight, setCodeHeight] = storedNumber("gondola.codeHeight", 320);
export { codeHeight };

// A workflow's step panels, of which the picked one shows while the workflow
// is shown. Saves the workflow when it changes.
export function Workflow(props: Props) {
  const steps = () => props.workflow.steps();
  const active = () => props.workflow.picked();
  const streaming = () => steps().some((step) => step.running() && step.result().stream);

  // Saved 500 ms after the last change.
  createEffect(
    () =>
      steps().map((step): SavedStep => {
        if (step.kind === "json") return { name: step.name, kind: step.kind, original: step.original(), format: step.format() };
        if (step.kind === "request" && step.paginate()) return { name: step.name, kind: step.kind, code: step.code(), paginate: true };
        return { name: step.name, kind: step.kind, code: step.code() };
      }),
    (steps) => {
      const timer = setTimeout(() => props.onSave(steps), 500);
      return () => clearTimeout(timer);
    },
  );

  // The message types of gRPC requests, from the files under Specs and, when
  // the shown request's code names a gRPC server, from that server. Fetched
  // again when the step, that server or the files change.
  const [grpcTypes, setGrpcTypes] = createSignal("type GrpcRequest = GrpcCall<string, unknown>;\n");
  const grpcSource = createMemo(() => {
    const step = steps().find((step) => step.name === active());
    if (!props.shown || step?.kind !== "request") return "";
    const url = /grpcs?:\/\/[\w.-]+(?::\d+)?/.exec(step.code())?.[0] ?? "";
    return JSON.stringify({ step: step.name, url, specs: props.specsVersion });
  });
  createEffect(grpcSource, (source) => {
    if (!source) return;
    let current = true;
    fetch(`/api/grpc-types?url=${encodeURIComponent(JSON.parse(source).url)}`)
      .then((res) => res.json())
      .then((reply) => current && setGrpcTypes(reply.declarations));
    return () => {
      current = false;
    };
  });

  // Only the active step has an editor, so the editor's types describe it.
  createEffect(
    () => {
      if (!props.shown) return;
      const i = steps().findIndex((step) => step.name === active());
      if (i < 0 || steps()[i].kind === "json") return "";
      const fields = Object.entries(props.workflow.outputsBefore(i)).map(
        ([name, output]) =>
          `  ${name}: { body: ${typeOf(output.body)}; status: ${typeOf(output.status)}; headers: ${typeOf(output.headers)} };\n`,
      );
      const input = props.workflow.inputOf(i);
      let declarations = `declare const input: ${typeOf(input.body)};\ndeclare const body: typeof input;\n`;
      declarations += `declare const status: ${typeOf(input.status)};\ndeclare const headers: ${typeOf(input.headers)};\n`;
      declarations += `declare const steps: {\n${fields.join("")}};\n`;
      if (steps()[i].kind === "request") declarations += requestDeclarations + grpcTypes();
      return declarations;
    },
    (declarations) => {
      if (declarations !== undefined) setTypes(declarations);
    },
  );

  const run = (i: number, scope: RunScope) => {
    if (scope === "step") props.workflow.runRange(i, i);
    else if (scope === "to") props.workflow.runRange(0, i);
    else props.workflow.runRange(i, steps().length - 1);
  };

  onSettled(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (!props.shown) return;
      if (e.target instanceof Element && e.target.closest("input, textarea, .monaco-editor")) return;
      const text = e.clipboardData?.getData("text");
      if (text) props.workflow.load(text);
    };
    const onDragOver = (e: DragEvent) => e.preventDefault();
    const onDrop = async (e: DragEvent) => {
      if (!props.shown) return;
      e.preventDefault();
      const file = e.dataTransfer?.files[0];
      if (file) props.workflow.load(await file.text(), fileFormat(file.name));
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
    <For each={steps()}>
      {(step, i) => (
        <Step
          step={step}
          input={props.workflow.inputOf(i())}
          steps={props.workflow.outputsBefore(i())}
          active={props.shown && active() === step.name}
          busy={props.workflow.busy()}
          live={!props.workflow.busy() || streaming()}
          codeHeight={codeHeight()}
          onCodeHeight={(height) => setCodeHeight(Math.max(height, 80))}
          onRun={(scope) => run(i(), scope)}
          name={props.requestName}
          onRename={(name) => {
            if (props.requestName === undefined) return props.workflow.rename(step, name);
            if (!name) return "A request needs a name.";
            props.onRenameRequest?.(name);
            return "";
          }}
          onCache={(result) => props.workflow.cache(step, result)}
        />
      )}
    </For>
  );
}
