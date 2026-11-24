import Plus from "@lucide/solid/icons/plus";
import { createEffect, createMemo, createSignal, For } from "solid-js";
import type { Json } from "./json";
import { jsonType } from "./jsonType";
import { setTypes } from "./monaco";
import { type Outputs, type Result, Step, type StepState } from "./Step";

let nextId = 1;

function newStep(): StepState {
  const id = nextId++;
  const [code, setCode] = createSignal("return input;\n");
  const [result, setResult] = createSignal<Result>({ error: "" });
  return { id, name: `step${id}`, code, setCode, result, setResult };
}

const typeOf = (value: Json | undefined) => (value === undefined ? "undefined" : jsonType(value));

// The chain of steps after the source. Each step reads the previous output as
// `input` and every earlier output by name, the source as `steps.source`.
export function Workflow(props: { source: Json }) {
  // A plain copy that changes whenever any part of the source does.
  const source = createMemo(() => JSON.parse(JSON.stringify(props.source)) as Json);
  const first = newStep();
  const [steps, setSteps] = createSignal([first]);
  const [active, setActive] = createSignal(first.id);

  const inputOf = (i: number) => (i === 0 ? source() : steps()[i - 1].result().value);
  const outputsBefore = (i: number) => {
    const outputs: Outputs = { source: source() };
    for (const step of steps().slice(0, i)) outputs[step.name] = step.result().value;
    return outputs;
  };

  // Only the active step has an editor, so the editor's types describe it.
  createEffect(
    () => {
      const i = steps().findIndex((step) => step.id === active());
      if (i < 0) return "";
      const fields = Object.entries(outputsBefore(i)).map(([name, value]) => `  ${name}: ${typeOf(value)};\n`);
      return `declare const input: ${typeOf(inputOf(i))};\ndeclare const steps: {\n${fields.join("")}};\n`;
    },
    (declarations) => setTypes(declarations),
  );

  const add = () => {
    const step = newStep();
    setSteps([...steps(), step]);
    setActive(step.id);
  };

  return (
    <>
      <For each={steps()}>
        {(step, i) => (
          <Step
            step={step}
            input={inputOf(i())}
            steps={outputsBefore(i())}
            active={active() === step.id}
            onActivate={() => setActive(step.id)}
            onRemove={() => setSteps(steps().filter((other) => other !== step))}
          />
        )}
      </For>
      <button class="add-step" onClick={add}>
        <Plus size={14} />
        Add step
      </button>
    </>
  );
}
