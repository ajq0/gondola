import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { listSpecs, specName, specsRoot } from "./specs.ts";

// One operation of an OpenAPI 3 spec in specs/, with what a request for it
// needs: its full url, a value per {name} in its path, the names of its query
// and header parameters, and a JSON body built from the spec's example or
// schema.
export type Operation = {
  spec: string;
  method: string;
  path: string;
  id?: string;
  summary?: string;
  url: string;
  pathValues: Record<string, unknown>;
  query: string[];
  optionalQuery: string[];
  headers: string[];
  body?: unknown;
};

type Doc = Record<string, any>;

const methods = ["get", "put", "post", "delete", "options", "head", "patch", "trace"];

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

// Every operation of every OpenAPI 3 spec in specs/, and a problem per spec
// that doesn't parse. Other YAML and JSON files are skipped.
export async function listOperations() {
  const operations: Operation[] = [];
  const problems: string[] = [];
  for (const spec of await listSpecs()) {
    if (!/\.(ya?ml|json)$/i.test(spec)) continue;
    let doc: Doc;
    try {
      // YAML is a superset of JSON, so this reads both.
      doc = parseYaml(await readFile(join(specsRoot, spec), "utf8"));
    } catch (error) {
      problems.push(`${spec}: ${(error as Error).message}`);
      continue;
    }
    if (typeof doc?.openapi !== "string") continue;
    const base = serverUrl(doc.servers?.[0]).replace(/\/$/, "");
    for (const [path, item] of Object.entries<Doc>(doc.paths ?? {})) {
      for (const method of methods) {
        const operation = item[method];
        if (!operation) continue;
        const parameters: Doc[] = [...(item.parameters ?? []), ...(operation.parameters ?? [])].map((p) => follow(doc, p));
        const names = (place: string, required: boolean) =>
          parameters.filter((p) => p.in === place && Boolean(p.required) === required).map((p) => String(p.name));
        operations.push({
          spec,
          method: method.toUpperCase(),
          path,
          id: operation.operationId,
          summary: operation.summary,
          url: base + path,
          pathValues: pathValues(path, parameters),
          query: names("query", true),
          optionalQuery: names("query", false),
          headers: names("header", true),
          body: jsonBody(doc, operation.requestBody),
        });
      }
    }
  }
  return { operations, problems };
}

// A server's url with each {variable} replaced by its default, e.g.
// {protocol}://{hostname}:{port} becomes http://localhost:8001.
function serverUrl(server: Doc | undefined) {
  const url = String(server?.url ?? "");
  return url.replace(/\{([^}]+)\}/g, (match, name) => String(server?.variables?.[name]?.default ?? match));
}

// A value for each {name} in `path`, in path order: the parameter's default,
// else its example, else "".
function pathValues(path: string, parameters: Doc[]) {
  const values: Record<string, unknown> = {};
  for (const [, name] of path.matchAll(/\{([^}]+)\}/g)) {
    const parameter = parameters.find((p) => p.in === "path" && p.name === name);
    const firstExample = Object.values<Doc>(parameter?.examples ?? {})[0]?.value;
    values[name] = parameter?.schema?.default ?? parameter?.example ?? parameter?.schema?.example ?? firstExample ?? "";
  }
  return values;
}

// Follows a local $ref like "#/components/schemas/User". Other refs stay.
function follow(doc: Doc, value: any): any {
  for (let depth = 0; typeof value?.$ref === "string" && value.$ref.startsWith("#/") && depth < 20; depth++) {
    const keys = value.$ref.slice(2).split("/").map((key: string) => key.replaceAll("~1", "/").replaceAll("~0", "~"));
    value = keys.reduce((node: any, key: string) => node?.[key], doc);
  }
  return value;
}

function jsonBody(doc: Doc, requestBody: unknown) {
  const media = follow(doc, requestBody)?.content?.["application/json"];
  if (!media) return undefined;
  if (media.example !== undefined) return media.example;
  const firstExample = Object.values<Doc>(media.examples ?? {})[0];
  if (firstExample) return follow(doc, firstExample).value;
  return sample(doc, media.schema, 0);
}

// A value shaped like `schema`: its example or default if it has one, else
// empty values of the right types. An array gets one sample item.
function sample(doc: Doc, schema: any, depth: number): unknown {
  schema = follow(doc, schema);
  if (!schema || depth > 6) return null;
  if (schema.example !== undefined) return schema.example;
  if (schema.default !== undefined) return schema.default;
  if (schema.enum) return schema.enum[0];
  if (schema.allOf) return Object.assign({}, ...schema.allOf.map((part: unknown) => sample(doc, part, depth + 1)));
  if (schema.oneOf || schema.anyOf) return sample(doc, (schema.oneOf ?? schema.anyOf)[0], depth + 1);
  const type = [schema.type].flat().find((t) => t && t !== "null") ?? (schema.properties ? "object" : undefined);
  if (type === "object") {
    const properties = Object.entries(schema.properties ?? {});
    return Object.fromEntries(properties.map(([name, property]) => [name, sample(doc, property, depth + 1)]));
  }
  if (type === "array") return [sample(doc, schema.items, depth + 1)];
  if (type === "string") return "";
  if (type === "integer" || type === "number") return 0;
  if (type === "boolean") return false;
  return null;
}
