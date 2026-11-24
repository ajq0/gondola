import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join, resolve } from "node:path";

// Workflows live in ./workflows, one folder each:
//   workflow.json   {"steps": [{"name": "step1", "kind": "request"}, ...]}, in order
//   source.json     the document as it was loaded, absent until one is
//   step1.js        each step's function body
const root = resolve("workflows");
const validName = /^[\w-]+$/;
const kinds = ["transform", "request"];

type StepEntry = { name: string; kind: string };
type Workflow = { source?: unknown; steps: (StepEntry & { code: string })[] };

async function readWorkflow(dir: string): Promise<Workflow> {
  const { steps } = JSON.parse(await readFile(join(dir, "workflow.json"), "utf8")) as { steps: StepEntry[] };
  const source = await readFile(join(dir, "source.json"), "utf8").then(JSON.parse, () => undefined);
  const codes = await Promise.all(steps.map((step) => readFile(join(dir, `${step.name}.js`), "utf8")));
  return { source, steps: steps.map((step, i) => ({ name: step.name, kind: step.kind, code: codes[i] })) };
}

async function writeWorkflow(dir: string, workflow: Workflow) {
  const names = workflow.steps.map((step) => step.name);
  if (!names.every((name) => validName.test(name))) throw new Error("Invalid step name");
  if (!workflow.steps.every((step) => kinds.includes(step.kind))) throw new Error("Invalid step kind");
  const entries = workflow.steps.map((step) => ({ name: step.name, kind: step.kind }));
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "workflow.json"), JSON.stringify({ steps: entries }, null, 2) + "\n");
  if (workflow.source === undefined) await rm(join(dir, "source.json"), { force: true });
  else await writeFile(join(dir, "source.json"), JSON.stringify(workflow.source, null, 2) + "\n");
  for (const step of workflow.steps) await writeFile(join(dir, `${step.name}.js`), step.code);
  for (const file of await readdir(dir)) {
    if (file.endsWith(".js") && !names.includes(file.slice(0, -3))) await rm(join(dir, file));
  }
}

type OutgoingRequest = { method?: string; url: string; headers?: Record<string, string>; body?: unknown };

// Replaces {{secrets.NAME}} with the environment variable NAME and records
// each value it used in `used`. Secrets are read from the environment
// `pnpm dev` started in, so values stay out of workflow files and the browser.
function fillSecrets(text: string, used: Map<string, string>): string {
  return text.replace(/\{\{secrets\.(\w+)\}\}/g, (placeholder, name: string) => {
    const value = process.env[name];
    if (value === undefined) throw new Error(`Secret ${name} is not set. Export it, then restart pnpm dev.`);
    used.set(placeholder, value);
    return value;
  });
}

// Sends the request a step's code returned. An object body goes out as JSON.
// The reply body is parsed as JSON when it is JSON, and is text otherwise.
async function sendRequest(request: OutgoingRequest) {
  if (typeof request.url !== "string") throw new Error("The request needs a url.");
  const used = new Map<string, string>();
  const fill = (text: string) => fillSecrets(text, used);
  const headers = Object.fromEntries(Object.entries(request.headers ?? {}).map(([k, v]) => [k, fill(String(v))]));
  let body: string | undefined;
  if (typeof request.body === "string") body = fill(request.body);
  else if (request.body !== undefined) {
    body = fill(JSON.stringify(request.body));
    headers["content-type"] ??= "application/json";
  }
  let res: Response;
  try {
    res = await fetch(fill(request.url), { method: request.method ?? "GET", headers, body });
  } catch (error) {
    // fetch quotes bad header values in its message, so put placeholders back.
    let message = String((error as Error).cause ?? error);
    for (const [placeholder, value] of used) message = message.replaceAll(value, placeholder);
    throw new Error(message);
  }
  const text = await res.text();
  let parsed: unknown = text;
  try {
    parsed = JSON.parse(text);
  } catch {}
  return { status: res.status, body: parsed };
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

// Connect-style handler for requests under /api, with the prefix stripped.
//   GET /workflows          names of saved workflows
//   GET /workflows/:name    {source, steps}, 404 if it doesn't exist
//   PUT /workflows/:name    saves {source, steps}
//   POST /request           sends {method, url, headers, body}, returns {status, body}
export async function api(req: IncomingMessage, res: ServerResponse) {
  const [, collection, name] = new URL(req.url ?? "/", "http://local").pathname.split("/");
  try {
    if (collection === "request" && req.method === "POST") {
      const reply = await sendRequest(JSON.parse(await readBody(req))).catch((error: Error) => ({ error: error.message }));
      return send(res, "error" in reply ? 502 : 200, reply);
    }
    if (collection !== "workflows") return send(res, 404);
    if (!name && req.method === "GET") {
      const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
      return send(res, 200, entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort());
    }
    if (!validName.test(name)) return send(res, 400, { error: "Invalid workflow name" });
    const dir = join(root, name);
    if (req.method === "GET") {
      const workflow = await readWorkflow(dir).catch(() => undefined);
      return workflow ? send(res, 200, workflow) : send(res, 404);
    }
    if (req.method === "PUT") {
      await writeWorkflow(dir, JSON.parse(await readBody(req)));
      return send(res, 204);
    }
    send(res, 405);
  } catch (error) {
    send(res, 500, { error: String(error) });
  }
}
