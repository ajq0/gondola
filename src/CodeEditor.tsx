import { onSettled } from "solid-js";
import { monaco } from "./monaco";

// `value` only seeds the editor; after that the editor owns the text.
export function CodeEditor(props: { value: string; onChange: (value: string) => void }) {
  let host!: HTMLDivElement;
  onSettled(() => {
    const editor = monaco.editor.create(host, {
      value: props.value,
      language: "javascript",
      theme: matchMedia("(prefers-color-scheme: dark)").matches ? "vs-dark" : "vs",
      minimap: { enabled: false },
      automaticLayout: true,
      fontSize: 13,
      tabSize: 2,
      scrollBeyondLastLine: false,
    });
    editor.onDidChangeModelContent(() => props.onChange(editor.getValue()));
    editor.focus();
    return () => {
      editor.getModel()?.dispose();
      editor.dispose();
    };
  });
  return <div class="editor-host" ref={host} />;
}
