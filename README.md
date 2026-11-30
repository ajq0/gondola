# gondola

A local tool for browsing, editing and transforming JSON, and for chaining requests and
transforms into workflows you can run or step through.

```sh
pnpm install
pnpm start   # builds, then serves the UI and the API on http://localhost:5173
pnpm dev     # the same with Vite, reloading as you change the code
pnpm check   # typecheck
```

Both keep `workflows/` and `specs/` in the directory they start in, or in `$GONDOLA_DATA`,
e.g. `GONDOLA_DATA=~/gondola pnpm start`. `PORT` picks another port. Only this machine can
reach it. `pnpm start` needs Node 22.18 or later, which runs the server's TypeScript directly.

Solid 2.0. Its API differs from 1.x, so check names against
`node_modules/solid-js/CHEATSHEET.md` before writing components.

## Status

The navigator works. Open, drop or paste a JSON or YAML file, browse it with the keyboard, edit or
delete values, download the result. The sidebar lists the workflows in their folders, and under the
open one its chain of JSON, transform and request steps. The panel on the right shows the
selected step. Run all, run one step, run up to a step or from a step on. Workflows save
themselves to `workflows/`, and a reload keeps edits and request results. Everything else under
"Decisions so far" is decided but not built.

## Request steps

A request step is a function body too. It returns the request to send, and the step's output is
the reply body. Its content type decides how it's read: YAML and JSON are parsed, other text
stays a string, and anything binary, like an image, becomes `{ type, size, base64 }`. Download
saves a binary output as its original bytes, e.g. `step2.png`:

```js
return /** @satisfies {HttpRequest} */ ({
  method: "GET",
  url: "https://api.github.com/users/" + input.login,
  headers: { authorization: "Bearer " + secrets.GITHUB_TOKEN },
});
```

The `@satisfies` comment lets the editor complete and check the request's fields. New request
steps start with it.

`query` is appended to the url, encoded: `query: { q: input.term, limit: 50, tag: ["a", "b"] }`
gives `?q=...&limit=50&tag=a&tag=b`. An undefined or null value leaves its parameter out, so
optional ones can stay in the code, and values can use `secrets.NAME`. It works for `ws://` too.

An object `body` goes out as JSON. A reply with status 400 or above is an error, and the last
good output stays. The step below a request gets the reply's `status` and `headers` next to
`input`, e.g. `headers["x-next-page"]`, and any later step gets them as
`steps.name.status` and `steps.name.headers`. The output bar shows the status and how long the
reply took.

Request steps send only when you press Run. Their code reruns live like a transform's, without
sending, and the step shows `stale` when it now builds a different request than the one it
sent. A changed header above only makes it stale if the code uses it. Transforms after a
request update live as usual.

### Streams

A reply with content type `text/event-stream` is a stream. The step's output is an array of its
messages, `{ event, id, data }`, with `data` parsed as JSON when it is JSON.

A `ws://` or `wss://` url opens a WebSocket instead, with `headers` on the upgrade request. It
sends the messages in `send` once it's open, strings as they are and anything else as JSON, and
is a stream of the messages it receives, `{ data }`, until either side closes it. Its status is
101, and the output bar shows the close code and reason once it's closed. A server that answers the
upgrade with another status, like a 401, fails the step like an HTTP error, with its body.

A stream's output grows while it is open:

- The output bar shows `streaming` and the message count, and Run turns into Stop. Stop ends the
  stream and keeps what arrived, the same as the server closing it.
- Transforms below rerun on new messages, also during Run all. The run itself moves on only
  once the stream completes. Requests below don't send on their own.
- The result lists the newest message first. The arrow button switches the order of the view;
  the output stays in arrival order, so `input[0]` is the first message.
- The run cache keeps the messages from when the stream completed.

### gRPC

A `grpc://host:port` url, or `grpcs://` for TLS, makes a gRPC call:

```js
return /** @satisfies {GrpcRequest} */ ({
  url: "grpc://localhost:50051",
  method: "demo.Greeter/Hello",
  message: { name: "ann" },
  metadata: { authorization: "Bearer " + secrets.TOKEN },
});
```

The step looks the service up in the `.proto` files under Specs, and when none defines it,
asks the server through reflection (v1alpha). Messages are JSON with field names as in the
`.proto`, 64-bit numbers and enums as strings, bytes as base64 and unset fields filled in. A
unary call outputs its response with status 200 and the response metadata as `headers`. A
server-streaming call is a stream of `{ data }` like a WebSocket. Calls that stream requests
aren't supported yet. An error status fails the step, e.g. `gRPC NOT_FOUND: no such user`.

The editor knows the methods and their request messages. `GrpcRequest` is one call type per
method, from the `.proto` files under Specs and, when the code names a `grpc://` server, from
that server's reflection. So `method` completes the method names and `message` completes and
checks that method's fields. The types are fetched again when you switch steps, change the
server url or close Specs. In JavaScript, TypeScript doesn't flag extra properties on object
literals, so a misspelled field name gets no error, but its value type and the method do.

### Pages

Pages in a request's output bar makes its code run once per page. `page` is the previous page's
reply, `{ body, status, headers }`, and `undefined` on the first run; returning `null` ends it.
The output is the pages' bodies, joined into one array when each body is an array, and the
output bar counts the pages. Building the same request twice is an error, so a missing `null`
can't loop forever. Stop keeps the pages so far. The `pages` preset tries it on a demo
endpoint, `/api/demo/pages?page=1`, which serves 45 items 10 at a time as `{ items, next }`.

### Picking a request from OpenAPI

The API button above a request's editor lists the OpenAPI 3 specs under Specs. Picking one lists
its operations, with a filter. Picking an operation inserts its request after the cursor. The url
is the first server url plus the path. Server variables such as `{hostname}` take their default
from the spec. Path parameters go into a `path` object above the request, with the spec's
default or example, and the url reads them, e.g. `` `http://localhost:8001/${path.workspace}/acls` ``.
The request has every query parameter in `query` (a required one empty, an
optional one `undefined`, which leaves it out until it gets a value), required headers empty,
and a JSON body from the spec's example or else built
from its schema. Specs that don't parse are listed above the operations.

### Specs

Specs in the header opens the shared `specs/` folder, next to `workflows/` and also kept out of
git. Every workflow uses its files. Clicking a file shows it, YAML and JSON in the navigator, so
search and folding work, and other files as text. The pencil renames a file within its folder
and keeps its extension. Renaming a `.proto` that others import breaks those imports. Upload files puts them at the top; Upload folder keeps the
paths inside the folder, so imports between `.proto` files resolve. Add from URL saves a copy of
the OpenAPI 3 spec at that url under the name you give, or else one after the url, e.g.
`api.x.dev-v1-openapi.json`; adding it again under the same name refreshes the copy. Relative server urls in it become absolute against where it came
from, and a spec without servers gets that origin. The same dialog asks a
gRPC server what it serves through reflection, to check whether it offers reflection at all.

Secrets are environment variables. In step code, `secrets.GITHUB_TOKEN` is the placeholder
`{{secrets.GITHUB_TOKEN}}`, and the server replaces it with `$GITHUB_TOKEN` from the
environment gondola started in, so values never reach the browser or workflow files. Export a
new secret, then restart gondola. The API only answers gondola's own page on localhost: calls
from another site, another localhost port or a non-local host name get a 403, so a page open in
your browser can't send requests with your secrets filled in. A reply that echoes a secret back does carry it, so keep
outputs you download out of git.

## Workflows

Every workflow and folder has an id that the UI never shows, and a name that may repeat. The
URL hash holds the shown workflow's id and step, e.g. `#3f9a1c2e/step2`, so a reload shows
it again. No hash shows nothing until you click a step. An id typed into the hash that the tree
doesn't know joins the tree under its id.

Folders only organise: they hold workflows and other folders, nested as deep as you like, and
workflows in a folder don't read each other's steps. A chevron expands a folder, or a workflow
to list its steps, and any number of each can be expanded. Expanding selects nothing; clicking
a step shows its panel, and that workflow's row turns bold. Folder names are a lighter
colour than workflow names, and neither has an icon.

- Right-clicking opens a menu for what's under the pointer. On empty space it adds a workflow,
  request or folder at the top level. On a folder it adds one inside it, renames or deletes
  it. On a workflow it runs every step, on a request it sends, and both rename and delete. On
  a step it runs, duplicates or removes it. Delete asks first, in the menu. A new one is called `New workflow 1`,
  `New request 1` or `New folder 1`, with the next free number among its neighbours. Its name
  is ready to type over: Enter or clicking away keeps the name, Esc keeps the old one. A new
  workflow has no steps and starts expanded.
- A request is a workflow with a single request step, for a call that needs no other steps.
  It's one row with a globe where a workflow has its chevron, and clicking it shows its
  request panel. Next to the globe, here and on request steps, a small tag shows the scheme of
  the first url in its code: `http`, `https`, `grpc`, `grpcs`, `ws` or `wss`. A request row
  shows it once the request is loaded. A paste or drop doesn't add a JSON step to it. The panel
  shows the request's name, and renaming it there renames the request in the tree. Its one step
  stays `request` underneath, and Download names the file after the request.
- The + below a workflow's steps opens a menu of the step kinds. The picked kind joins the end
  and shows. Duplicate step puts a copy of a step, with its code, document and last output,
  right after it: `users` becomes `users2`, and `step2` the next number after the highest.
- Hovering a workflow or request shows its play, which runs every step or sends it, and
  hovering a transform or request step shows a play that runs only that step. Everything else
  is in the right-click menu.
- Drag a folder or workflow onto the top or bottom half of a workflow to put it before or after
  that one. Onto a folder puts it inside at the end, except the folder's top quarter, which
  puts it before the folder. Onto the empty part of the sidebar puts it last at the top. A line
  or dashed outline shows where it goes, and a folder can't go into itself.
- Steps don't drag, and dropping on them does nothing. Their order is what `input` follows.
- Export, in the right-click menu of a folder, workflow or request, downloads it and everything
  under it as one `<name>.gondola.json`: the tree, each step's code and each JSON step's
  document as edited. Outputs stay out, since replies can echo tokens. Import, in the menu of
  empty space or a folder, adds such a file there under new ids, so importing twice gives two
  copies. Code keeps `secrets.NAME`, so whoever imports it needs the same variables. Specs
  aren't part of it.
- Which folders and workflows are expanded is kept in this browser and survives a reload, and
  so are the sidebar's width, the code editor's height and the light or dark choice. The
  sun or moon at the right of the header picks one; until then it follows the system.
  Showing a step from the URL expands the folders around it.

Moving and renaming only change the tree, never a workflow's files, so a loaded workflow
carries on as it was.

A workflow loads when it's expanded or shown, and then stays loaded, so its runs and streams
go on while you look at another. A spinner shows next to its name while a step runs.

Every change is saved 500 ms later in the data directory, see the top. `workflows/tree.json`
holds the tree, `[{ "id", "name", "kind"?, "children"? }]`, where a folder has `children`, a
request has `"kind": "request"`, and a workflow has neither. A workflow folder that the tree doesn't name, e.g. one copied in by hand, shows at the
top under its id. Each workflow's files are in `workflows/<id>/`:

- `workflow.json` holds the steps in order, `{"steps": [{"name": "step1", "kind": "json"}]}`.
- `step1.json` holds a JSON step's document as it was loaded, or `step1.yaml` when it was
  loaded from YAML. Comments and anchors in the YAML are gone after loading.
- `step2.js` holds a transform's or request's function body.
- `cache/` holds what a reload restores: `cache/step1.json` is a JSON step's document with its
  edits, and `cache/step3.json` a request's last good run. Transforms rerun from those, so they
  have no cache. Reply bodies land here as plain files, so keep `cache/` out of git.

Saving removes `.js`, `.json` and `.yaml` files of steps that no longer exist and leaves other files
alone.

The API is middleware in the Vite dev server (`server/api.ts`), so there is one process. It
moves into a standalone Node server when something needs one, like the request step or a
terminal runner.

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
- A **request** is described under "Request steps".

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
- **The content type picks how a reply is read.** JSON and YAML are parsed, other text stays
  a string, and binary becomes `{ type, size, base64 }`. Later maybe CSV and XML.
- **Pagination is a toggle in the request's output bar.** The same code runs once per page with the
  previous reply as `page` and returns the next request or `null`.
- **No retry or rate-limit logic.** Rerun the step.
- **Transforms run live, requests send on demand.** A request shows `stale` when its code
  now builds a different request than the one it sent.
- **Out of scope.** Schedules, triggers, webhooks, server-side runs.
- **Later, when needed.** Virtualized rendering for large files.

