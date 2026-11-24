import * as monaco from "monaco-editor/editor";
import "monaco-editor/features/register.all";
import "monaco-editor/languages/definitions/javascript/register";
import { javascriptDefaults } from "monaco-editor/languages/features/typescript/register";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";
import TsWorker from "monaco-editor/languages/features/typescript/ts.worker?worker";

self.MonacoEnvironment = {
  getWorker: (_id, label) => (label === "typescript" || label === "javascript" ? new TsWorker() : new EditorWorker()),
};

javascriptDefaults.setCompilerOptions({
  allowJs: true,
  allowNonTsExtensions: true,
  checkJs: true,
  target: 99, // ESNext
});
// A transform is a function body, so a top-level `return` is fine (TS1108).
javascriptDefaults.setDiagnosticsOptions({ diagnosticCodesToIgnore: [1108] });

// Presets are files in src/presets. Each shows up in autocomplete under its
// file name and inserts the file's text.
const presets = import.meta.glob<string>("./presets/*.js", { query: "?raw", import: "default", eager: true });

monaco.languages.registerCompletionItemProvider("javascript", {
  provideCompletionItems: (model, position) => {
    const word = model.getWordUntilPosition(position);
    const range = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn);
    const suggestions = Object.entries(presets).map(([file, text]) => ({
      label: `preset: ${file.slice("./presets/".length, -".js".length)}`,
      kind: monaco.languages.CompletionItemKind.Snippet,
      insertText: text.trimEnd(),
      documentation: { value: "```js\n" + text + "\n```" },
      range,
    }));
    return { suggestions };
  },
});

// Declarations for `input` and `steps`, visible to every editor.
export function setTypes(declarations: string) {
  javascriptDefaults.setExtraLibs([{ content: declarations, filePath: "file:///gondola/steps.d.ts" }]);
}

export { monaco };
