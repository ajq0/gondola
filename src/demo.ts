import { parse as parseYaml } from "yaml";
import { operationsOf } from "../server/operations";
import { applyTheme } from "./theme";

// gondola's API, answered in the browser for the demo on the landing page.
// `pnpm build:site` builds the UI with --mode demo, and main.tsx loads this
// before the app, which then talks to it through fetch as it would to
// server/api.ts. The workspace lives in memory, so a reload starts over from
// the one below. Requests go out from the browser: only APIs that allow
// cross-origin calls answer, and secrets, WebSockets and gRPC need the
// installed gondola.

type TreeNode = { id: string; name: string; kind?: "request"; children?: TreeNode[] };
type Step = { name: string; kind: string; paginate?: boolean; code?: string; original?: unknown; format?: string };
type Workflow = { steps: Step[]; cache: Record<string, unknown> };

const users = [
  { name: "Ada", age: 36, city: "London", tags: ["math", "engines"] },
  { name: "Grace", age: 45, city: "New York", tags: ["compilers"] },
  { name: "Linus", age: 28, city: "Helsinki", tags: ["kernels", "git"] },
  { name: "Margaret", age: 33, city: "Boston", tags: ["apollo"] },
  { name: "Alan", age: 41, city: "London", tags: ["math", "machines"] },
  { name: "Barbara", age: 29, city: "Boston", tags: ["languages"] },
  { name: "Ken", age: 52, city: "New York", tags: ["unix", "go"] },
];

let tree: TreeNode[] = [
  { id: "users", name: "Count users by city" },
  { id: "github", name: "GitHub repos by stars" },
  { id: "pages", name: "Read every page" },
  { id: "requests", name: "Requests", children: [{ id: "post", name: "Get a post", kind: "request" }] },
];

const workflows = new Map<string, Workflow>([
  [
    "users",
    {
      steps: [
        { name: "users", kind: "json", original: users, format: "json" },
        {
          name: "byCity",
          kind: "transform",
          code: `const counts = {};
for (const user of input) {
  counts[user.city] = (counts[user.city] ?? 0) + 1;
}
return counts;
`,
        },
        {
          name: "over30",
          kind: "transform",
          code: `// steps reaches every earlier step by name.
return steps.users.body.filter((user) => user.age > 30).map((user) => user.name);
`,
        },
      ],
      cache: {},
    },
  ],
  [
    "github",
    {
      steps: [
        {
          name: "repos",
          kind: "request",
          code: `return /** @satisfies {HttpRequest} */ ({
  url: "https://api.github.com/users/octocat/repos",
  query: { per_page: 100 },
});
`,
        },
        {
          name: "stars",
          kind: "transform",
          code: `return input
  .map((repo) => ({ name: repo.name, stars: repo.stargazers_count }))
  .sort((a, b) => b.stars - a.stars);
`,
        },
      ],
      cache: {},
    },
  ],
  [
    "pages",
    {
      steps: [
        {
          name: "pages",
          kind: "request",
          paginate: true,
          code: `// Pages is on: this runs once per page, with the previous reply as page,
// until it returns null.
if (page && page.body.next === null) return null;
return /** @satisfies {HttpRequest} */ ({
  url: "http://localhost:4663/api/demo/pages?page=" + (page ? page.body.next : 1),
});
`,
        },
        { name: "items", kind: "transform", code: "return input.flatMap((page) => page.items);\n" },
      ],
      cache: {},
    },
  ],
  [
    "post",
    {
      steps: [
        {
          name: "request",
          kind: "request",
          code: `// get-post: Get a post
const path = {
  id: 1,
};
return /** @satisfies {HttpRequest} */ ({
  method: "GET",
  url: \`https://jsonplaceholder.typicode.com/posts/\${path.id}\`,
  headers: {},
});
`,
        },
      ],
      cache: {},
    },
  ],
]);

const specs = new Map<string, string>([
  [
    "jsonplaceholder.yaml",
    `openapi: 3.0.3
info:
  title: JSONPlaceholder
  version: "1.0"
servers:
  - url: https://jsonplaceholder.typicode.com
paths:
  /posts:
    get:
      operationId: list-posts
      summary: List posts
      parameters:
        - { name: userId, in: query, schema: { type: integer } }
    post:
      operationId: create-post
      summary: Create a post
      requestBody:
        content:
          application/json:
            schema:
              type: object
              properties:
                userId: { type: integer, example: 1 }
                title: { type: string, example: Hello }
                body: { type: string, example: From gondola }
  /posts/{id}:
    parameters:
      - { name: id, in: path, required: true, schema: { type: integer, example: 1 } }
    get:
      operationId: get-post
      summary: Get a post
    delete:
      operationId: delete-post
      summary: Delete a post
  /users/{userId}/posts:
    get:
      operationId: list-user-posts
      summary: List a user's posts
      parameters:
        - { name: userId, in: path, required: true, schema: { type: integer, example: 1 } }
`,
  ],
]);

const json = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const installOnly = (what: string) => json(502, { error: `The demo can't ${what}. Install gondola for that.` });

async function answer(request: Request) {
  const { pathname, searchParams } = new URL(request.url);
  const [, , collection, encoded, sub, entry] = pathname.split("/");
  const name = decodeURIComponent(encoded ?? "");
  if (collection === "tree" && request.method === "GET") return json(200, tree);
  if (collection === "tree" && request.method === "PUT") {
    tree = await request.json();
    return json(204);
  }
  if (collection === "workflows") {
    const workflow = workflows.get(name);
    if (sub === "cache") {
      if (workflow) workflow.cache[entry] = await request.json();
      return json(204);
    }
    if (request.method === "GET") {
      if (!workflow) return json(404);
      return json(200, { steps: workflow.steps.map((step) => ({ ...step, cached: workflow.cache[step.name] })) });
    }
    if (request.method === "PUT") {
      const steps: Step[] = (await request.json()).steps;
      const cache = Object.fromEntries(steps.map((step) => [step.name, workflow?.cache[step.name]]));
      workflows.set(name, { steps, cache });
      return json(204);
    }
    if (request.method === "DELETE") {
      workflows.delete(name);
      return json(204);
    }
  }
  if (collection === "specs") {
    const path = decodeURIComponent(pathname.slice("/api/specs/".length));
    if (!path) return json(200, [...specs.keys()].sort());
    if (request.method === "GET") {
      const text = specs.get(path);
      if (text === undefined) return json(404);
      return new Response(text, { headers: { "content-type": "text/plain; charset=utf-8" } });
    }
    if (request.method === "PUT") {
      specs.set(path, await request.text());
      return json(204);
    }
    if (request.method === "DELETE") {
      specs.delete(path);
      return json(204);
    }
    return installOnly("rename specs");
  }
  if (collection === "operations") return json(200, operationsOf([...specs].map(([path, text]) => ({ path, text }))));
  if (collection === "grpc-types") return json(200, { declarations: "" });
  if (collection === "demo" && name === "pages") return json(200, demoPage(Number(searchParams.get("page") ?? 1)));
  if (collection === "spec-url") return installOnly("download specs");
  if (collection === "reflection") return installOnly("call gRPC servers");
  if (collection === "request") return requestReply(await request.json(), request.signal);
  return json(404);
}

// The NDJSON reply server/api.ts gives for a request step: a {head} line,
// then a {body} line, or one {error} line.
async function requestReply(request: OutgoingRequest, signal: AbortSignal) {
  const lines = await send(request, signal).catch((error: Error) => [{ error: error.message }]);
  return new Response(lines.map((line) => JSON.stringify(line) + "\n").join(""), {
    headers: { "content-type": "application/x-ndjson" },
  });
}

type OutgoingRequest = {
  method?: string;
  url: string;
  query?: Record<string, unknown>;
  headers?: Record<string, string>;
  body?: unknown;
};

async function send(request: OutgoingRequest, signal: AbortSignal) {
  if (typeof request.url !== "string") throw new Error("The request needs a url.");
  if (/\{\{secrets\.\w+\}\}/.test(JSON.stringify(request))) {
    throw new Error("The demo has no secrets. The installed gondola fills them in from your environment.");
  }
  if (!/^https?:/i.test(request.url)) throw new Error("The demo sends http and https requests. Install gondola for WebSockets and gRPC.");
  const url = new URL(withQuery(request.url, request.query));
  // The pages preset's demo endpoint, which the installed gondola serves.
  if (url.hostname === "localhost" && url.pathname === "/api/demo/pages") {
    const head = { status: 200, headers: { "content-type": "application/json" }, format: "json", stream: false };
    return [{ head }, { body: demoPage(Number(url.searchParams.get("page") ?? 1)) }];
  }
  const headers = { ...request.headers };
  let body: string | undefined;
  if (typeof request.body === "string") body = request.body;
  else if (request.body !== undefined) {
    body = JSON.stringify(request.body);
    headers["content-type"] ??= "application/json";
  }
  let res: Response;
  try {
    res = await realFetch(url, { method: request.method ?? "GET", headers, body, signal });
  } catch {
    throw new Error(`${url.origin} didn't answer. The demo sends requests from your browser, so only APIs that allow cross-origin calls answer.`);
  }
  const type = res.headers.get("content-type") ?? "";
  let format = "json";
  if (/yaml/i.test(type)) format = "yaml";
  else if (!isText(type)) format = "binary";
  const head = { status: res.status, headers: Object.fromEntries(res.headers), format, stream: false };
  if (format === "binary") {
    const bytes = new Uint8Array(await res.arrayBuffer());
    return [{ head }, { body: { type, size: bytes.length, base64: bytes.toBase64() } }];
  }
  const text = await res.text();
  let parsed: unknown = text;
  try {
    parsed = format === "yaml" ? parseYaml(text) : JSON.parse(text);
  } catch {}
  return [{ head }, { body: parsed }];
}

// The same as in server/api.ts.
const isText = (type: string) => !type || /^text\/|json|yaml|xml|javascript|form-urlencoded|charset=/i.test(type);

function withQuery(url: string, query: Record<string, unknown> | undefined) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item === undefined || item === null) continue;
      params.append(key, typeof item === "object" ? JSON.stringify(item) : String(item));
    }
  }
  if (!params.size) return url;
  return `${url}${url.includes("?") ? "&" : "?"}${params}`;
}

function demoPage(page: number) {
  const first = (page - 1) * 10;
  const items = Array.from({ length: Math.max(0, Math.min(10, 45 - first)) }, (_, i) => ({ id: first + i + 1, name: `item ${first + i + 1}` }));
  return { items, next: first + 10 < 45 ? page + 1 : null };
}

const realFetch = window.fetch.bind(window);

window.fetch = (input, init) => {
  const request = new Request(input, init);
  const { origin, pathname } = new URL(request.url);
  if (origin !== location.origin || !pathname.startsWith("/api/")) return realFetch(input, init);
  return answer(request);
};

// The landing page sends its theme, so the demo follows its toggle.
window.addEventListener("message", (e) => {
  if (e.origin === location.origin && typeof e.data?.dark === "boolean") applyTheme(e.data.dark);
});
