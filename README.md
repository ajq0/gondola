# gondola

A local tool for browsing, editing and transforming JSON, and for chaining requests and
transforms into workflows you can run or step through.

```sh
pnpm install
pnpm dev     # http://localhost:5173, serves the UI and the workflow API
pnpm check   # typecheck
```

Solid 2.0. Its API differs from 1.x, so check names against
`node_modules/solid-js/CHEATSHEET.md` before writing components.

## Status

The navigator works. Open, drop or paste a JSON file, browse it with the keyboard, edit or
delete values, download the result. Below it sits a chain of transform and request steps. Workflows save themselves to `workflows/`. Everything else under "Decisions so far"
is decided but not built.

## Request steps

A request step is a function body too. It returns the request to send, and the step's output is
the reply body, parsed as JSON when it is JSON:

```js
return {
  method: "GET",
  url: "https://api.github.com/users/" + input.login,
  headers: { authorization: "Bearer " + secrets.GITHUB_TOKEN },
};
```

An object `body` goes out as JSON. A reply with status 400 or above is an error, and the last
good output stays. Request steps run only when you press Run, and show `stale` when their code
or anything before them changed since. Transforms after a request update live as usual. With no
source loaded, a request gets `input` as `null`, so a workflow can start with one.

Secrets are environment variables. In step code, `secrets.GITHUB_TOKEN` is the placeholder
`{{secrets.GITHUB_TOKEN}}`, and the server replaces it with `$GITHUB_TOKEN` from the
environment `pnpm dev` started in, so values never reach the browser or workflow files. Export a
new secret, then restart `pnpm dev`. A reply that echoes a secret back does carry it, so keep
outputs you download out of git.

## Workflows

The URL hash names the open workflow, e.g. `#github-users`, and no hash means `untitled`.
Opening a name that doesn't exist starts an empty workflow under that name. Every change is
saved 500 ms later to `workflows/<name>/` in the directory `pnpm dev` runs in:

- `workflow.json` holds the steps in order, `{"steps": [{"name": "step1", "kind": "request"}]}`.
- `source.json` holds the document as it was loaded. Edits in the navigator are not saved,
  so reopening a workflow shows the original source.
- `step1.js` and so on hold each step's function body.

The API is middleware in the Vite dev server (`server/api.ts`), so there is one process. It
moves into a standalone Node server when something needs one, like the request step or a
terminal runner.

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
- **One local Node process** serves the UI and runs requests and transforms. For now that is
  the Vite dev server with the workflow API as middleware.
- **Workflows are plain files.** One folder per workflow: `workflow.json` for steps and
  request configs, one `.js` file per transform.
- **Edits are snapshots.** A manual edit produces data that can be saved and used as the
  source of a new workflow. Edits are never replayed.
- **Secrets are environment variables,** referenced as `secrets.NAME` in request code. Replies
  can echo tokens, so keep downloaded outputs out of git.
- **For-each is a flag on any step.** The runner creates a child step per array item, each
  with its own status, so failed or single items can be rerun. The next step waits until
  every child succeeds. Needs a max-parallel setting.
- **Pagination is an option on the request step.** A function maps a response to the next
  request or `null`. The output is all pages concatenated.
- **No retry or rate-limit logic.** Rerun the step.
- **Transforms run live, requests on demand.** A request shows `stale` when its inputs changed
  since it ran. Run from here and run to here come once a workflow has two request steps.
- **Out of scope.** Schedules, triggers, webhooks, server-side runs.
- **Later, when needed.** Virtualized rendering for large files.

## Style pass

- Remove the header's Download button. Every step has its own, and source edits are
  temporary, so it has no job left.
- Inactive steps show their code as plain text, which could be colorized.
- The editor theme follows the system light or dark setting at startup only.
- New workflow uses `prompt()`.
