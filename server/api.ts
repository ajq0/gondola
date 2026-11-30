import { access, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from "node:http";
import { dirname, extname, join } from "node:path";
import WebSocket from "ws";
import { callGrpc, type GrpcRequest, grpcDeclarations, reflect } from "./grpc.ts";
import { downloadSpec, listOperations } from "./openapi.ts";
import { workspace } from "./config.ts";
import { listSpecs, specName, specsRoot } from "./specs.ts";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";

// Workflows live in workflows/ in the workspace, see config.ts, one folder
// each, named by the workflow's id. tree.json holds the sidebar's tree of
// folders and workflows with their names, see TreeNode. Each workflow's folder
// holds:
//   workflow.json   {"steps": [{"name": "step1", "kind": "json"}, ...]}, in order
//   step1.json      a JSON step's document as it was loaded, or step1.yaml
//                   when it was loaded from YAML
//   step2.js        a transform's or request's function body
//   cache/          what a reload restores: step1.json a JSON step's document
//                   with its edits, step3.json a request's last good run
const root = join(workspace, "workflows");
// A step's name or a workflow's or folder's id.
const validName = /^[\w-]+$/;
// Folders and a file name of letters, digits, _, - and dots, not starting
// with a dot, ending in a spec's extension.
const validSpec = /^(?:\w[\w.-]*\/)*\w[\w.-]*\.(?:proto|ya?ml|json)$/;
const kinds = ["json", "transform", "request"];

type StepEntry = { name: string; kind: string; paginate?: boolean };
type SavedStep = StepEntry & { code?: string; original?: unknown; format?: "json" | "yaml" };

const readJson = (file: string) => readFile(file, "utf8").then(JSON.parse, () => undefined);

async function readStep(dir: string, step: StepEntry) {
  const cached = await readJson(join(dir, "cache", `${step.name}.json`));
  if (step.kind !== "json") return { ...step, code: await readFile(join(dir, `${step.name}.js`), "utf8"), cached };
  const original = await readJson(join(dir, `${step.name}.json`));
  if (original !== undefined) return { ...step, original, format: "json", cached };
  const yaml = await readFile(join(dir, `${step.name}.yaml`), "utf8").then(parseYaml, () => undefined);
  if (yaml !== undefined) return { ...step, original: yaml, format: "yaml", cached };
  return { ...step, cached };
}

async function readWorkflow(dir: string) {
  const { steps } = JSON.parse(await readFile(join(dir, "workflow.json"), "utf8")) as { steps: StepEntry[] };
  return { steps: await Promise.all(steps.map((step) => readStep(dir, step))) };
}

const exists = (path: string) => access(path).then(() => true, () => false);
const isWorkflow = (dir: string) => exists(join(dir, "workflow.json"));

// A folder has children, a workflow doesn't. Ids are stable and hidden;
// names are shown and may repeat.
// A request is a workflow with one request step, shown as one row.
type TreeNode = { id: string; name: string; kind?: "request"; children?: TreeNode[] };

const isTree = (nodes: unknown): nodes is TreeNode[] =>
  Array.isArray(nodes) &&
  nodes.every(
    (node) =>
      typeof node?.name === "string" &&
      validName.test(node.id) &&
      (node.kind === undefined || node.kind === "request") &&
      (node.children === undefined || isTree(node.children)),
  );

const idsIn = (nodes: TreeNode[]): string[] => nodes.flatMap((node) => [node.id, ...idsIn(node.children ?? [])]);

// tree.json, with any workflow folder it doesn't name added at the top under
// its id, e.g. one copied in by hand.
async function readTree() {
  const tree: TreeNode[] = (await readJson(join(root, "tree.json"))) ?? [];
  const known = new Set(idsIn(tree));
  for (const entry of await readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory() || known.has(entry.name) || !validName.test(entry.name)) continue;
    if (await isWorkflow(join(root, entry.name))) tree.push({ id: entry.name, name: entry.name });
  }
  return tree;
}

async function writeWorkflow(dir: string, steps: SavedStep[]) {
  const names = steps.map((step) => step.name);
  if (!names.every((name) => validName.test(name) && name !== "workflow")) throw new Error("Invalid step name");
  if (!steps.every((step) => kinds.includes(step.kind))) throw new Error("Invalid step kind");
  await mkdir(dir, { recursive: true });
  const entries = steps.map((step) => ({ name: step.name, kind: step.kind, ...(step.paginate && { paginate: true }) }));
  await writeFile(join(dir, "workflow.json"), JSON.stringify({ steps: entries }, null, 2) + "\n");
  const files = ["workflow.json"];
  for (const step of steps) {
    if (step.kind !== "json") {
      files.push(`${step.name}.js`);
      await writeFile(join(dir, `${step.name}.js`), step.code ?? "");
    } else if (step.original !== undefined && step.format === "yaml") {
      files.push(`${step.name}.yaml`);
      await writeFile(join(dir, `${step.name}.yaml`), stringifyYaml(step.original));
    } else if (step.original !== undefined) {
      files.push(`${step.name}.json`);
      await writeFile(join(dir, `${step.name}.json`), JSON.stringify(step.original, null, 2) + "\n");
    }
  }
  for (const file of await readdir(dir)) {
    if (/\.(js|json|yaml)$/.test(file) && !files.includes(file)) await rm(join(dir, file));
  }
  // A removed step's cache must not come back for a new step with its name.
  for (const file of await readdir(join(dir, "cache")).catch(() => [])) {
    if (!names.includes(file.slice(0, -".json".length))) await rm(join(dir, "cache", file));
  }
}

type OutgoingRequest = {
  method?: string;
  url: string;
  query?: Record<string, unknown>;
  headers?: Record<string, string>;
  body?: unknown;
  send?: unknown[];
};

// The url with `query` appended. undefined and null leave a parameter out,
// an array repeats its key, and an object goes as JSON. Values can hold
// secrets.NAME, so `fill` runs on each before it's encoded.
function withQuery(url: string, query: Record<string, unknown> | undefined, fill: (text: string) => string) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item === undefined || item === null) continue;
      params.append(key, fill(typeof item === "object" ? JSON.stringify(item) : String(item)));
    }
  }
  if (!params.size) return url;
  return `${url}${url.includes("?") ? "&" : "?"}${params}`;
}

// Replaces {{secrets.NAME}} with the environment variable NAME and records
// each value it used in `used`. Secrets are read from the environment
// gondola started in, so values stay out of workflow files and the browser.
function fillSecrets(text: string, used: Map<string, string>): string {
  return text.replace(/\{\{secrets\.(\w+)\}\}/g, (placeholder, name: string) => {
    const value = process.env[name];
    if (value === undefined) throw new Error(`Secret ${name} is not set. Export it, then restart gondola.`);
    used.set(placeholder, value);
    return value;
  });
}

// Sends the request a step's code returned and writes the reply to `out` as
// NDJSON: a {head} line with status, headers, format and whether it's a
// stream, then one {body} line, or a {message} line per event of an event
// stream as it arrives. An object body goes out as JSON. A body is parsed as
// YAML when its content type says YAML, as JSON when it is JSON, and is text
// otherwise. Closing `out` stops the request.
async function sendRequest(request: OutgoingRequest, out: ServerResponse) {
  if (typeof request.url !== "string") throw new Error("The request needs a url.");
  const used = new Map<string, string>();
  const fill = (text: string) => fillSecrets(text, used);
  // Error messages can quote header values or the url, so put placeholders back.
  const scrub = (message: string) => {
    for (const [placeholder, value] of used) message = message.replaceAll(value, placeholder);
    return message;
  };
  const upstream = new AbortController();
  out.on("close", () => upstream.abort());
  if (/^grpcs?:/i.test(request.url)) {
    return callGrpc(request as GrpcRequest, fill, upstream.signal, (line) => writeLine(out, line)).catch((error: Error) => {
      throw new Error(scrub(error.message));
    });
  }
  const headers = Object.fromEntries(Object.entries(request.headers ?? {}).map(([k, v]) => [k, fill(String(v))]));
  if (/^wss?:/i.test(request.url)) {
    const messages = (request.send ?? []).map((message) => fill(typeof message === "string" ? message : JSON.stringify(message)));
    return openSocket(withQuery(fill(request.url), request.query, fill), headers, messages, out).catch((error: Error) => {
      throw new Error(scrub(error.message));
    });
  }
  let body: string | undefined;
  if (typeof request.body === "string") body = fill(request.body);
  else if (request.body !== undefined) {
    body = fill(JSON.stringify(request.body));
    headers["content-type"] ??= "application/json";
  }
  let res: Response;
  try {
    res = await fetch(withQuery(fill(request.url), request.query, fill), { method: request.method ?? "GET", headers, body, signal: upstream.signal });
  } catch (error) {
    throw new Error(scrub(String((error as Error).cause ?? error)));
  }
  const type = res.headers.get("content-type") ?? "";
  const stream = /text\/event-stream/i.test(type);
  let format = "json";
  if (/yaml/i.test(type)) format = "yaml";
  else if (!isText(type)) format = "binary";
  writeLine(out, { head: { status: res.status, headers: Object.fromEntries(res.headers), format, stream } });
  if (stream) {
    for await (const message of events(res.body!)) writeLine(out, { message });
    return;
  }
  if (format === "binary") {
    writeLine(out, { body: binary(type, Buffer.from(await res.arrayBuffer())) });
    return;
  }
  const text = await res.text();
  let parsed: unknown = text;
  try {
    parsed = format === "yaml" ? parseYaml(text) : JSON.parse(text);
  } catch {}
  writeLine(out, { body: parsed });
}

// Whether a content type is text, which is parsed as JSON or YAML when it
// can be and kept as a string otherwise. No content type counts as text.
const isText = (type: string) => !type || /^text\/|json|yaml|xml|javascript|form-urlencoded|charset=/i.test(type);

// A binary body as JSON, so it survives the cache and Download can save the
// bytes again.
const binary = (type: string, bytes: Buffer) => ({
  type: type || "application/octet-stream",
  size: bytes.length,
  base64: bytes.toString("base64"),
});

// Opens a WebSocket, sends `messages` in order once it's open, and writes
// each message it receives as a {message} line until the socket closes or
// `out` does, then a {close} line with the close code and reason. A server
// that answers the upgrade with anything but 101 replies like a plain
// request, so a 401 shows up with its body.
function openSocket(url: string, headers: Record<string, string>, messages: string[], out: ServerResponse) {
  return new Promise<void>((resolve, reject) => {
    const socket = new WebSocket(url, { headers });
    let opened = false;
    out.on("close", () => socket.close());
    socket.on("upgrade", (res) => {
      opened = true;
      writeLine(out, { head: { status: 101, headers: flatHeaders(res.headers), format: "json", stream: true } });
    });
    socket.on("open", () => {
      for (const message of messages) socket.send(message);
    });
    socket.on("message", (data: Buffer, isBinary) => {
      writeLine(out, { message: { data: isBinary ? binary("", data) : parseLoose(String(data)) } });
    });
    socket.on("unexpected-response", async (req, res) => {
      writeLine(out, { head: { status: res.statusCode, headers: flatHeaders(res.headers), format: "json", stream: false } });
      writeLine(out, { body: parseLoose(await readBody(res)) });
      req.destroy();
      resolve();
    });
    // A refused connection to a name with several addresses, like
    // localhost, fails with one error per address and no message of its own.
    socket.on("error", (error) => {
      if (error.message) return reject(error);
      reject(new Error((error as AggregateError).errors.map((each: Error) => each.message).join("; ")));
    });
    socket.on("close", (code, reason) => {
      if (opened) writeLine(out, { close: { code, reason: String(reason) } });
      resolve();
    });
  });
}

const flatHeaders = (headers: IncomingHttpHeaders) =>
  Object.fromEntries(Object.entries(headers).map(([name, value]) => [name, [value].flat().join(", ")]));

const writeLine = (out: ServerResponse, value: unknown) => {
  if (!out.destroyed) out.write(JSON.stringify(value) + "\n");
};

const parseLoose = (text: string) => {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

// The events of a text/event-stream body. An event without an `event:` line
// is a "message". `data` is parsed as JSON when it is JSON.
async function* events(body: ReadableStream<Uint8Array>) {
  const decoder = new TextDecoder();
  let buffer = "";
  let event = "message";
  let id: string | undefined;
  let data: string[] = [];
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop()!;
    for (const raw of lines) {
      const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
      if (line === "") {
        if (data.length) yield { event, id, data: parseLoose(data.join("\n")) };
        event = "message";
        data = [];
        continue;
      }
      if (line.startsWith(":")) continue;
      const colon = line.indexOf(":");
      const field = colon < 0 ? line : line.slice(0, colon);
      let value = colon < 0 ? "" : line.slice(colon + 1);
      if (value.startsWith(" ")) value = value.slice(1);
      if (field === "data") data.push(value);
      else if (field === "event") event = value;
      else if (field === "id") id = value;
    }
  }
}

// 45 demo items, 10 per page: {items, next}, where next is the next page's
// number or null after the last one.
function demoPage(page: number) {
  const first = (page - 1) * 10;
  const items = Array.from({ length: Math.max(0, Math.min(10, 45 - first)) }, (_, i) => ({ id: first + i + 1, name: `item ${first + i + 1}` }));
  return { items, next: first + 10 < 45 ? page + 1 : null };
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

function send(res: ServerResponse, status: number, body?: unknown) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json");
  res.end(body === undefined ? "" : JSON.stringify(body));
}

const localHosts = ["localhost", "127.0.0.1", "[::1]"];

// Why a call to /api doesn't come from gondola's own page, or undefined when
// it does. The API fills secrets into requests and writes files, so a page on
// another site must not reach it:
// - a cross-site POST with a text/plain body needs no CORS preflight, so
//   only the Origin a browser sends tells it apart;
// - Sec-Fetch-Site covers what has no Origin, like a cross-site GET, and
//   other servers on localhost, which are the same site but not origin;
// - a domain that resolves to 127.0.0.1 (DNS rebinding) has a matching
//   Origin and Host, so the Host must be local.
// Calls without these headers, like curl, pass.
function refusal(headers: IncomingHttpHeaders) {
  const host = headers.host ?? "";
  if (!localHosts.includes(host.replace(/:\d+$/, ""))) return `Host ${host} isn't local`;
  if (headers.origin !== undefined && headers.origin !== `http://${host}`) return `Origin ${headers.origin} isn't gondola`;
  const site = headers["sec-fetch-site"];
  if (site !== undefined && site !== "same-origin" && site !== "none") return `A ${site} call isn't gondola`;
}

// Connect-style handler for requests under /api, with the prefix stripped.
//   GET /tree               the sidebar's tree, see readTree
//   PUT /tree               saves the tree
//   GET /workflows/:id      {steps}, 404 if it doesn't exist
//   PUT /workflows/:id      saves {steps}
//   DELETE /workflows/:id   removes a workflow's folder
//   PUT /workflows/:id/cache/:step   caches a step's edited document or run
//   POST /request           sends {method, url, headers, body}, replies NDJSON, see sendRequest
//   GET /specs              paths of the files in specs/
//   GET /specs/:path        a file in specs/, as text
//   PUT /specs/:path        saves a file in specs/, folders included
//   PATCH /specs/:path      renames a file to {name} in its folder, keeping its extension, replies {path}
//   DELETE /specs/:path     removes a file from specs/
//   POST /spec-url          saves a copy of the OpenAPI spec at {url} in specs/ as {name}, replies {path}
//   POST /reflection        lists what the gRPC server at {url} serves
//   GET /operations         {operations, problems} of the OpenAPI specs in specs/
//   GET /grpc-types?url=    {declarations}: TypeScript for gRPC messages, see grpcDeclarations
//   GET /demo/pages?page=2  paged demo data to try pages on, see demoPage
export async function api(req: IncomingMessage, res: ServerResponse) {
  const refused = refusal(req.headers);
  if (refused) return send(res, 403, { error: refused });
  const { pathname, searchParams } = new URL(req.url ?? "/", "http://local");
  const [, collection, encoded, sub, entry] = pathname.split("/");
  const name = decodeURIComponent(encoded ?? "");
  try {
    if (collection === "specs") {
      const path = decodeURIComponent(pathname.slice("/specs/".length));
      if (!path && req.method === "GET") return send(res, 200, await listSpecs());
      if (!validSpec.test(path)) return send(res, 400, { error: `Invalid spec path ${path}` });
      if (req.method === "PUT") {
        await mkdir(dirname(join(specsRoot, path)), { recursive: true });
        await writeFile(join(specsRoot, path), await readBody(req));
        return send(res, 204);
      }
      if (req.method === "GET") {
        res.setHeader("content-type", "text/plain; charset=utf-8");
        return res.end(await readFile(join(specsRoot, path)));
      }
      if (req.method === "PATCH") {
        const name = specName(JSON.parse(await readBody(req)).name ?? "");
        if (!name) return send(res, 400, { error: "A spec needs a name with letters or digits" });
        const to = join(dirname(path), name + extname(path));
        if (to === path) return send(res, 200, { path });
        if (await access(join(specsRoot, to)).then(() => true, () => false)) {
          return send(res, 409, { error: `${to} already exists` });
        }
        await rename(join(specsRoot, path), join(specsRoot, to));
        return send(res, 200, { path: to });
      }
      if (req.method === "DELETE") {
        await rm(join(specsRoot, path));
        return send(res, 204);
      }
      return send(res, 405);
    }
    if (collection === "spec-url" && req.method === "POST") {
      const { url, name } = JSON.parse(await readBody(req));
      const reply = await downloadSpec(url, name).then(
        (path) => ({ path }),
        (error: Error) => ({ error: error.message }),
      );
      return send(res, "error" in reply ? 502 : 200, reply);
    }
    if (collection === "demo" && name === "pages") return send(res, 200, demoPage(Number(searchParams.get("page") ?? 1)));
    if (collection === "grpc-types" && req.method === "GET") {
      return send(res, 200, { declarations: await grpcDeclarations(searchParams.get("url") ?? "") });
    }
    if (collection === "operations" && req.method === "GET") return send(res, 200, await listOperations());
    if (collection === "reflection" && req.method === "POST") {
      const { url } = JSON.parse(await readBody(req));
      const services = await reflect(url).catch((error: Error) => ({ error: error.message }));
      return send(res, "error" in services ? 502 : 200, services);
    }
    if (collection === "request" && req.method === "POST") {
      res.setHeader("content-type", "application/x-ndjson");
      // An {error} line ends the reply at any point.
      await sendRequest(JSON.parse(await readBody(req)), res).catch((error: Error) => writeLine(res, { error: error.message }));
      return res.end();
    }
    if (collection === "tree" && req.method === "GET") return send(res, 200, await readTree());
    if (collection === "tree" && req.method === "PUT") {
      const tree = JSON.parse(await readBody(req));
      if (!isTree(tree)) return send(res, 400, { error: "Invalid tree" });
      await mkdir(root, { recursive: true });
      await writeFile(join(root, "tree.json"), JSON.stringify(tree, null, 2) + "\n");
      return send(res, 204);
    }
    if (collection !== "workflows") return send(res, 404);
    if (!validName.test(name)) return send(res, 400, { error: "Invalid workflow id" });
    const dir = join(root, name);
    if (sub === "cache" && validName.test(entry) && req.method === "PUT") {
      const body = await readBody(req);
      JSON.parse(body);
      await mkdir(join(dir, "cache"), { recursive: true });
      await writeFile(join(dir, "cache", `${entry}.json`), body);
      return send(res, 204);
    }
    if (sub) return send(res, 404);
    if (req.method === "GET") {
      const workflow = await readWorkflow(dir).catch(() => undefined);
      return workflow ? send(res, 200, workflow) : send(res, 404);
    }
    if (req.method === "PUT") {
      await writeWorkflow(dir, JSON.parse(await readBody(req)).steps);
      return send(res, 204);
    }
    if (req.method === "DELETE") {
      if (!(await isWorkflow(dir))) return send(res, 404);
      await rm(dir, { recursive: true });
      return send(res, 204);
    }
    send(res, 405);
  } catch (error) {
    send(res, 500, { error: String(error) });
  }
}
