// Runs one step's code. It lives in a worker so the page can stop code that
// never returns, which is easy to write by accident while output is live.
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

// `secrets.NAME` is a placeholder the server replaces when it sends a
// request, so secret values never reach the browser.
const secrets = new Proxy({}, { get: (_, name) => (typeof name === "string" ? `{{secrets.${name}}}` : undefined) });

// Step code gets no network. It's the same origin as the page, so it could
// otherwise call /api/request and have secrets filled in, and code from an
// import runs as soon as it's shown. A request step returns its request
// instead, which the page sends.
const network = ["fetch", "XMLHttpRequest", "WebSocket", "EventSource", "WebTransport", "Worker", "SharedWorker"];
for (let scope = self; scope; scope = Object.getPrototypeOf(scope)) {
  for (const name of [...network, "importScripts"]) delete (scope as any)[name];
}

// `body` is another name for `input`. `status` and `headers` are set when the
// step above is a request.
// `page` is the previous page's reply when a request with pages on runs again.
type Message = {
  code: string;
  input: { body: unknown; status?: number; headers?: unknown };
  steps: unknown;
  page?: unknown;
};

self.onmessage = async (e: MessageEvent<Message>) => {
  try {
    const { code, input, steps, page } = e.data;
    const run = new AsyncFunction("input", "body", "status", "headers", "steps", "page", "secrets", code);
    const result = await run(input.body, input.body, input.status, input.headers, steps, page, secrets);
    if (result === undefined) throw new Error("The transform returned undefined. Add a return statement.");
    self.postMessage({ value: JSON.parse(JSON.stringify(result)) });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
