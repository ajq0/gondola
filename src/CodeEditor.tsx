import BookOpenText from "@lucide/solid/icons/book-open-text";
import { createSignal, For, onSettled, Show } from "solid-js";
import { ApiPicker } from "./ApiPicker";
import { monaco, presets } from "./monaco";

type Props = {
  // `value` only seeds the editor; after that the editor owns the text.
  value: string;
  onChange: (value: string) => void;
  kind: string;
  name: string;
};

// The editor with a button per preset for the step's kind. A button inserts
// the preset on the line after the cursor. A request step also gets a button
// that inserts a request for an operation from an OpenAPI spec.
export function CodeEditor(props: Props) {
  let host!: HTMLDivElement;
  let editor: monaco.editor.IStandaloneCodeEditor | undefined;
  const [picking, setPicking] = createSignal(false);

  const insert = (text: string) => {
    const model = editor?.getModel();
    if (!editor || !model) return;
    const line = editor.getPosition()?.lineNumber ?? model.getLineCount();
    const end = model.getLineMaxColumn(line);
    editor.executeEdits("preset", [{ range: new monaco.Range(line, end, line, end), text: "\n" + text }]);
    editor.setPosition({ lineNumber: line + 1, column: 1 });
    editor.focus();
  };

  onSettled(() => {
    const uri = monaco.Uri.parse(`file:///gondola/${props.kind}/${props.name}.js`);
    const created = monaco.editor.create(host, {
      model: monaco.editor.createModel(props.value, "javascript", uri),
      minimap: { enabled: false },
      lineNumbers: "off",
      glyphMargin: false,
      folding: false,
      overviewRulerLanes: 0,
      overviewRulerBorder: false,
      hideCursorInOverviewRuler: true,
      automaticLayout: true,
      fontSize: 13,
      padding: { top: 8, bottom: 8 },
      tabSize: 2,
      scrollBeyondLastLine: false,
    });
    editor = created;
    created.onDidChangeModelContent(() => props.onChange(created.getValue()));
    // Not from a new request's name being typed in the sidebar.
    if (!document.activeElement?.matches(".tree-rename")) created.focus();
    return () => {
      created.getModel()?.dispose();
      created.dispose();
      editor = undefined;
    };
  });

  return (
    <div class="code">
      <div class="presets">
        <Show when={props.kind === "request"}>
          <button title="Insert a request for an operation from an OpenAPI spec under Specs" onClick={() => setPicking(true)}>
            <BookOpenText size={12} />
            API
          </button>
        </Show>
        <For each={presets[props.kind] ?? []}>
          {(preset) => (
            <button title={preset.text} onClick={() => insert(preset.text)}>
              {preset.name}
            </button>
          )}
        </For>
      </div>
      <div class="editor-host" ref={host} />
      <Show when={picking()}>
        <ApiPicker onPick={insert} onClose={() => setPicking(false)} />
      </Show>
    </div>
  );
}
