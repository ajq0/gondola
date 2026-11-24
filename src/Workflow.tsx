import Plus from "@lucide/solid/icons/plus";
import { createEffect, createMemo, createSignal, For } from "solid-js";
import type { Json } from "./json";
import { jsonType } from "./jsonType";
import { setTypes } from "./monaco";
import { createStepState, type Outputs, Step, type StepKind, type StepState, starterCode } from "./Step";

const typeOf = (value: Json | undefined) => (value === undefined ? "undefined" : jsonType(value));

type Props = {
  source: Json | undefined;
  steps: StepState[];
  onStepsChange: (steps: StepState[]) => void;
};

// The chain of steps after the source. Each step reads the previous output as
// `input` and every earlier output by name, the source as `steps.source`.
export function Workflow(props: Props) {
  // A plain copy that changes whenever any part of the source does.
  const source = createMemo(() => (props.source === undefined ? undefined : (JSON.parse(JSON.stringify(props.source)) as Json)));
  const [active, setActive] = createSignal<string>();

  const inputOf = (i: number) => (i === 0 ? source() : props.steps[i - 1].result().value);
  const outputsBefore = (i: number) => {
    const outputs: Outputs = { source: source() };
    for (const step of props.steps.slice(0, i)) outputs[step.name] = step.result().value;
    return outputs;
  };

  // Only the active step has an editor, so the editor's types describe it.
  createEffect(
    () => {
      const i = props.steps.findIndex((step) => step.name === active());
      if (i < 0) return "";
      const fields = Object.entries(outputsBefore(i)).map(([name, value]) => `  ${name}: ${typeOf(value)};\n`);
      let declarations = `declare const input: ${typeOf(inputOf(i))};\ndeclare const steps: {\n${fields.join("")}};\n`;
      if (props.steps[i].kind === "request") declarations += "declare const secrets: Record<string, string>;\n";
      return declarations;
    },
    (declarations) => setTypes(declarations),
  );

  // Numbers continue after the highest one in use, so a later step's
  // `steps.stepN` never points at a different step.
  const add = (kind: StepKind) => {
    const numbers = props.steps.map((step) => Number(step.name.replace(/^step/, "")) || 0);
    const step = createStepState(`step${Math.max(0, ...numbers) + 1}`, kind, starterCode[kind]);
    props.onStepsChange([...props.steps, step]);
    setActive(step.name);
  };

  return (
    <>
      <For each={props.steps}>
        {(step, i) => (
          <Step
            step={step}
            input={inputOf(i())}
            steps={outputsBefore(i())}
            active={active() === step.name}
            onActivate={() => setActive(step.name)}
            onRemove={() => props.onStepsChange(props.steps.filter((other) => other !== step))}
          />
        )}
      </For>
      <div class="add-step">
        <button onClick={() => add("transform")}>
          <Plus size={14} />
          Add transform
        </button>
        <button onClick={() => add("request")}>
          <Plus size={14} />
          Add request
        </button>
      </div>
    </>
  );
}
