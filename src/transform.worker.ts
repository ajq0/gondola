// Runs one step's code. It lives in a worker so the page can stop code that
// never returns, which is easy to write by accident while output is live.
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

// `secrets.NAME` is a placeholder the server replaces when it sends a
// request, so secret values never reach the browser.
const secrets = new Proxy({}, { get: (_, name) => (typeof name === "string" ? `{{secrets.${name}}}` : undefined) });

self.onmessage = async (e: MessageEvent<{ code: string; input: unknown; steps: unknown }>) => {
  try {
    const run = new AsyncFunction("input", "steps", "secrets", e.data.code);
    const result = await run(e.data.input, e.data.steps, secrets);
    if (result === undefined) throw new Error("The transform returned undefined. Add a return statement.");
    self.postMessage({ value: JSON.parse(JSON.stringify(result)) });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
