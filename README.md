# gondola

A local tool for browsing, editing and transforming JSON, and for chaining requests and
transforms into workflows you can run or step through.

```sh
pnpm install
pnpm dev     # http://localhost:5173
pnpm check   # typecheck
```

Solid 2.0. Its API differs from 1.x, so check names against
`node_modules/solid-js/CHEATSHEET.md` before writing components.

## Status

The navigator works. Open, drop or paste a JSON file, browse it with the keyboard, edit or
delete values, download the result. Below it sits a chain of transform steps with live
output. Everything else under "Decisions so far" is decided but not built.

## Navigator model

One row is the cursor, and any number of rows are selected. Commands act on the selection.

- Arrows move the cursor and select only that row. Tab and Shift+Tab jump to the next or
  previous sibling and wrap around. Shift+↑↓ selects a range of siblings and stops at the first and last.
  Ctrl+click adds or removes any row.
- → opens a closed container. On an open one it opens the next closed level everywhere
  below it, so repeated presses unfold the whole subtree. ← closes.
- f filters to the selection by depth. Every container at a selected key's parent depth
  keeps only the keys selected at that depth, whether it's an array item or a map entry, so
  selecting `users[0].name` shows only `name` in every user. Each depth filters on its own.
  To see `address.city` next to `name`, select `address` too. Nodes above the deepest
  filtered depth stay only if they lead to a kept key, so differently shaped siblings and
  the parents they empty are hidden. Esc clears the filter.
- Del deletes every selected row. Ctrl+C copies the selected value, or an array of values.

## Steps

The loaded document is `source`. Below it are transform steps named `step1`, `step2` and so
on. Names come from a counter and are never reused, so removing a step doesn't rename the
others. Each step holds an async function body that receives `input`, the previous step's
output, and `steps`, every earlier output by name, and returns its output, e.g.
`return input.users.map((u) => u.name)`.

A step reruns 300 ms after its code or any earlier output changes, so an edit flows down the
chain. Each run gets a fresh Web Worker and copies of its inputs, so code can't change them,
and a run that takes longer than 5 s is stopped. The output goes through JSON, and the last
good output stays on screen while the step has an error.

Only the active step has an editor. Monaco's TypeScript service shares declarations across
editors, so one editor is the only way `input` and `steps` can be typed for the step being
edited. Click another step's code to edit it. `src/jsonType.ts` generates the types from the
data, so `input.users[0].` suggests real keys and a typo gets a red underline. Presets are
files in `src/presets` and show up in autocomplete as `preset: <file name>`.

## Decisions so far

- **The navigator is the core.** Every step's output opens in it.
- **Steps are a list, not a graph.** Data always flows one way. A step reads the previous
  output as its input and can refer to earlier steps by name, e.g. `steps.users`.
- **Transforms are JS function bodies** that read `input`, and later `steps`, and return the
  output. Monaco edits them, with autocomplete typed from the actual input data. Presets are
  snippet files.
- **One local Node process** serves the UI and runs requests and transforms. It gets added
  with the request step, the first thing that needs it.
- **Workflows are plain files.** One folder per workflow: `workflow.json` for steps and
  request configs, one `.js` file per transform.
- **Edits are snapshots.** A manual edit produces data that can be saved and used as the
  source of a new workflow. Edits are never replayed.
- **Secrets live in a local vault file** outside workflow folders, referenced as
  `{{secrets.NAME}}`. Snapshots and cached outputs can echo tokens, so keep them out of git.
- **For-each is a flag on any step.** The runner creates a child step per array item, each
  with its own status, so failed or single items can be rerun. The next step waits until
  every child succeeds. Needs a max-parallel setting.
- **Pagination is an option on the request step.** A function maps a response to the next
  request or `null`. The output is all pages concatenated.
- **No retry or rate-limit logic.** Rerun the step.
- **Three rerun controls.** Run this, run from here, run to here. A step is stale when an earlier
  step ran after it. They come with the request step. Until then every step is a transform,
  which is cheap, so changes flow down the chain live.
- **Out of scope.** Schedules, triggers, webhooks, server-side runs.
- **Later, when needed.** Virtualized rendering for large files.
