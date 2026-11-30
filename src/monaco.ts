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

// Transparent, so the editor sits on the panel background. theme.ts picks
// one.
for (const [name, base] of [["gondola-light", "vs"], ["gondola-dark", "vs-dark"]] as const) {
  monaco.editor.defineTheme(name, { base, inherit: true, rules: [], colors: { "editor.background": "#00000000" } });
}

// Presets are files in src/presets/<kind>. Each shows up as a button above
// the editor and in autocomplete under its file name, and inserts the file's
// text. An editor's model lives at /gondola/<kind>/<step>.js, so
// autocomplete offers only the presets for that kind.
const files = import.meta.glob<string>("./presets/*/*.js", { query: "?raw", import: "default", eager: true });
export const presets: Record<string, { name: string; text: string }[]> = {};
for (const [file, text] of Object.entries(files)) {
  const [, , kind, name] = file.slice(0, -".js".length).split("/");
  (presets[kind] ??= []).push({ name, text: text.trimEnd() });
}

monaco.languages.registerCompletionItemProvider("javascript", {
  provideCompletionItems: (model, position) => {
    const word = model.getWordUntilPosition(position);
    const range = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn);
    const kind = model.uri.path.split("/")[2];
    const suggestions = (presets[kind] ?? []).map(({ name, text }) => ({
      label: `preset: ${name}`,
      kind: monaco.languages.CompletionItemKind.Snippet,
      insertText: text,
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
