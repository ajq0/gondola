// Runs one transform. It lives in a worker so the page can stop code that
// never returns, which is easy to write by accident while output is live.
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

self.onmessage = async (e: MessageEvent<{ code: string; input: unknown; steps: unknown }>) => {
  try {
    const result = await new AsyncFunction("input", "steps", e.data.code)(e.data.input, e.data.steps);
    if (result === undefined) throw new Error("The transform returned undefined. Add a return statement.");
    self.postMessage({ value: JSON.parse(JSON.stringify(result)) });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
