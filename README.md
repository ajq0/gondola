# gondola

A local tool for browsing, editing and transforming JSON, and for chaining requests and
transforms into workflows you can run or step through.

```sh
npm install -g @ajq0/gondola   # needs Node 22 or later
gondola                        # serves the UI and the API on http://localhost:4663 and opens it
```

The first start writes `config.json` with the defaults, and every start prints where it is:

| Platform | Config file                                                                |
| -------- | -------------------------------------------------------------------------- |
| Linux    | `$XDG_CONFIG_HOME/gondola/config.json`, or `~/.config/gondola/config.json` |
| macOS    | `~/Library/Application Support/gondola/config.json`                        |
| Windows  | `%APPDATA%\gondola\config.json`                                            |

```json
{ "workspace": "/home/you/gondola", "port": 4663 }
```

`workspace` is the folder that holds `workflows/` and `specs/`, `~/gondola` by default. Only
this machine can reach the port.

To work on gondola itself:

```sh
pnpm install
pnpm start   # builds into dist/, then runs dist/server/start.js as the gondola command does
pnpm dev     # the same with Vite, reloading as you change the code
pnpm check   # typecheck
pnpm pack    # builds and packs what npm publish would upload
pnpm build:site   # builds the landing page and its demo into public/, as GitHub Pages does
```

Both use the same config as the `gondola` command, so they work on the same workspace and port.
`pnpm dev` needs Node 22.18 or later, which runs the server's TypeScript directly. The build
compiles it to JavaScript, because Node doesn't run TypeScript from `node_modules`.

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

Every change is saved 500 ms later in the workspace, see the top. `workflows/tree.json`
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

## Credits

<a href="https://www.flaticon.com/free-icons/gondolier" title="gondolier icons">Gondolier icons created by Magnific - Flaticon</a>

The build writes the licenses of the code it bundles into the UI to `dist/ui/licenses.txt`, which
the npm package includes. The server's dependencies install with their own license files.
