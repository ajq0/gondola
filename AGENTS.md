# gondola for agents

README.md describes using gondola: install, config, request steps, specs and workflows. This
file holds what you need to change it. Do not change the README.md unless asked to do so explicitly.

Solid 2.0. Its API differs from 1.x, so check names against
`node_modules/solid-js/CHEATSHEET.md` before writing components.

There is one Node process. `pnpm dev` runs the API (`server/api.ts`) as middleware in the Vite
dev server. The `gondola` command and `pnpm start` run `server/start.ts`, which serves the built
UI from `dist/ui` and the same API, compiled to `dist/server`. `server/config.ts` reads the
workspace and port for both.

The landing page in `site/` is a small Solid page with its own Vite config. It frames a demo: the same UI built with `--mode demo`, in which
`src/demo.ts` answers `/api` in the browser from an in-memory workspace. When an endpoint in
`server/api.ts` changes, change it there too. `server/operations.ts` reads no files, so both
use it. The page posts its theme to the demo, which applies it with `applyTheme` from `src/theme.ts`.
`.github/workflows/pages.yml` publishes the page with GitHub Pages.

## Status

The navigator works. Open, drop or paste a JSON or YAML file, browse it with the keyboard, edit or
delete values, download the result. The sidebar lists the workflows in their folders, and under the
open one its chain of JSON, transform and request steps. The panel on the right shows the
selected step. Run all, run one step, run up to a step or from a step on. Workflows save
themselves to `workflows/`, and a reload keeps edits and request results. Everything else under
"Decisions so far" is decided but not built.

## Navigator model

One row is the cursor, and any number of rows are selected. Commands act on the selection.
Only the rows in view, and a few around them, are rendered, so moving stays fast with
thousands of rows open. Rows are 22px high for that, set in both style.css and Navigator.tsx.

- Arrows move the cursor and select only that row. Tab and Shift+Tab jump to the next or
  previous sibling and wrap around. Shift+↑↓ selects a range of siblings and stops at the first and last.
  Ctrl+click adds or removes any row.
- → opens a closed container. On an open one it opens the next closed level everywhere
  below it, so repeated presses unfold the whole subtree. ← is the reverse: it closes the
  deepest open level below the row, and the row itself once nothing below it is open. Neither
  moves the cursor.
- f filters to the selection by depth. Every container at a selected key's parent depth
  keeps only the keys selected at that depth, whether it's an array item or a map entry, so
  selecting `users[0].name` shows only `name` in every user. Each depth filters on its own.
  To see `address.city` next to `name`, select `address` too. Nodes above the deepest
  filtered depth stay only if they lead to a kept key, so differently shaped siblings and
  the parents they empty are hidden. Esc clears the filter.
- Del deletes every selected row. Ctrl+C copies the selected value, or an array of values.
- / or Ctrl+F opens a search above the rows. It finds keys and plain values that contain the
  text, ignoring case; array indexes don't count, so `0` doesn't find every first item. Typing
  moves to the first match unless the cursor is on one, and the found text is marked. Enter and
  Shift+Enter, or n and N in the tree, go to the next and previous match and open the
  containers around it. The count shows which match the cursor is on. It searches what an `f`
  filter leaves, in the order the rows show. Esc closes it and keeps the cursor where it is.

## Steps

New steps are named `step1`, `step2` and so on. A new step's number comes after the highest in
use, so removing a step doesn't rename the others. The trash icon on a step's row removes it.
Click the name in the panel's top bar to rename a step.

A code step's panel has two bars. The one above the code is about the step: its name, Run or
Stop, and run up to or from it. The output bar is about what came back: the status, `stale`,
the stream order, Pages and Download. An error shows between the output bar and the last good
output. A JSON step has no code, so its one bar holds the name, Open, Reset and Download. A name is letters, digits and `_` so code can say `steps.name`, and renaming rewrites
`steps.oldName` in the other steps' code.

The list shows which steps read which. A step that a later one reads gets its own column on
the left, with a bar from it down to the last step that reads it. The bar is solid at that step
and at each reader, and a thin line in the rows it passes. A higher step's column is further
left, columns never cross, and the selected step's bars are highlighted. Reading the step right
above isn't drawn, the order already shows it. The check matches text, so a name in a comment
counts too.

New transforms and requests start with the lines `steps;` and `input;`. They do nothing; they
put both names in front of you to start typing from. There are three kinds:

- A **JSON step** outputs a document you open, paste or drop, with your edits. Reset drops the
  edits. Pasting or dropping goes into the shown step when it is a JSON step, and into a new
  JSON step otherwise. A JSON step ignores its input, so one in the middle of a chain starts
  fresh data, and a later transform can combine it with earlier outputs through `steps`.
  It reads JSON and YAML. A file goes by its extension. A paste is tried as JSON first and
  taken as YAML only when that gives an object or array and the text doesn't start with `{`
  or `[`, so a stray sentence or broken JSON shows an error instead of replacing the document.
  Files with several YAML documents aren't supported yet.
- Download saves a step's output in the format it came in: what a JSON step loaded, what a
  request's reply was. Transforms output JSON.
- A **transform** holds an async function body that receives `input`, the previous step's
  output, and `steps`, every earlier step by name, and returns its output, e.g.
  `return input.users.map((u) => u.name)`. As the first step it gets `input` as `null`, so it
  can generate data. It runs in a worker with no network: `fetch`, `XMLHttpRequest`,
  `WebSocket` and the like are gone, so imported code that runs as soon as it's shown can't
  send your secrets anywhere. Requests go through request steps. `body` is another name for `input`. When the step above is a request,
  `status` and `headers` are its reply's; otherwise they are `undefined`. Each of `steps` is
  the same set, `{ body, status, headers }`, so an earlier step's output is
  `steps.name.body`. Requests get the same names.
- A **request** is described under "Request steps" in README.md.

A transform reruns 300 ms after its code or any earlier output changes, so an edit flows down
the chain. With changes coming faster than that, as from a stream, it reruns at least once a
second. Each run gets a fresh Web Worker and copies of its inputs, so code can't change them,
and a run that takes longer than 5 s is stopped. The output goes through JSON, and the last
good output stays on screen while the step has an error.

Only the active step has an editor. Monaco's TypeScript service shares declarations across
editors, so one editor is the only way `input` and `steps` can be typed for the step being
edited. `src/jsonType.ts` generates the types from the
data, so `input.users[0].` suggests real keys and a typo gets a red underline. Presets are
files in `src/presets/<kind>`. Each shows as a button above the editor that inserts it on the
line after the cursor, and in autocomplete as `preset: <file name>`.

Run all runs every step in order, each on the output of the one before, and stops at the first
step that fails. Each panel also has Run for that step alone, run up to here and run from here
on. Transforms don't rerun on their own while a run is going.

## Decisions so far

- **The navigator is the core.** Every step's output opens in it.
- **Steps are a list, not a graph.** Data always flows one way. A step reads the previous
  output as its input and can refer to earlier steps by name, e.g. `steps.users.body`.
- **Transforms are JS function bodies** that read `input`, and later `steps`, and return the
  output. Monaco edits them, with autocomplete typed from the actual input data. Presets are
  snippet files.
- **One local Node process** serves the UI and runs requests and transforms.
- **Workflows are plain files.** One folder per workflow: `workflow.json` for steps and
  request configs, one `.js` file per transform.
- **Edits are snapshots.** A manual edit produces data that can be saved and used as the
  source of a new workflow. Edits are never replayed.
- **Secrets are environment variables,** referenced as `secrets.NAME` in request code. Replies
  can echo tokens, so keep downloaded outputs out of git.
- **For-each is a flag on any step.** The runner creates a child step per array item, each
  with its own status, so failed or single items can be rerun. The next step waits until
  every child succeeds. Needs a max-parallel setting.
- **The content type picks how a reply is read.** JSON and YAML are parsed, other text stays
  a string, and binary becomes `{ type, size, base64 }`. Later maybe CSV and XML.
- **Pagination is a toggle in the request's output bar.** The same code runs once per page with the
  previous reply as `page` and returns the next request or `null`.
- **No retry or rate-limit logic.** Rerun the step.
- **Transforms run live, requests send on demand.** A request shows `stale` when its code
  now builds a different request than the one it sent.
- **Out of scope.** Schedules, triggers, webhooks, server-side runs.
- **Later, when needed.** Virtualized rendering for large files.
