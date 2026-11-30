import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { type Doc, operationsOf } from "./operations.ts";
import { listSpecs, specName, specsRoot } from "./specs.ts";

// Saves a copy of the OpenAPI 3 spec at `source` in specs/ and returns its
// file name: `name`, or else one after the url, e.g.
// https://api.x.dev/v1/openapi.json becomes api.x.dev-v1-openapi.json. Adding it again replaces
// the copy. Server urls are relative to where the spec is served, so they're
// made absolute; a spec without servers gets the one it came from.
export async function downloadSpec(source: string, name?: string) {
  const url = new URL(source);
  if (!/^https?:$/.test(url.protocol)) throw new Error("A spec url starts with http:// or https://");
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`${source} replied ${res.status} ${res.statusText}`);
  const text = await res.text();
  const json = /^\s*\{/.test(text);
  // YAML is a superset of JSON, so this reads both.
  const doc: Doc = parseYaml(text);
  if (typeof doc?.openapi !== "string") throw new Error(`${source} isn't an OpenAPI 3 spec`);
  const servers: Doc[] = doc.servers?.length ? doc.servers : [{ url: "/" }];
  doc.servers = servers.map((server) => {
    if (/^\w+:\/\/|^\{/.test(server.url)) return server;
    return { ...server, url: new URL(server.url, url).href };
  });
  const file = specName(name?.trim() || `${url.host}${url.pathname}`);
  if (!file) throw new Error(`${name} has no letters or digits to name a file after`);
  const path = `${file}.${json ? "json" : "yaml"}`;
  await mkdir(specsRoot, { recursive: true });
  await writeFile(join(specsRoot, path), json ? JSON.stringify(doc, null, 2) : stringifyYaml(doc));
  return path;
}

// Every operation of every OpenAPI 3 spec in specs/, see operationsOf.
export async function listOperations() {
  const files: { path: string; text: string }[] = [];
  for (const spec of await listSpecs()) {
    if (/\.(ya?ml|json)$/i.test(spec)) files.push({ path: spec, text: await readFile(join(specsRoot, spec), "utf8") });
  }
  return operationsOf(files);
}
