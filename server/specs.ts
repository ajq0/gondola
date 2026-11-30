import { readdir } from "node:fs/promises";
import { join, relative } from "node:path";
import { workspace } from "./config.ts";

// Files every workflow can use: .proto files for gRPC calls and OpenAPI
// specs for the request picker.
export const specsRoot = join(workspace, "specs");

export async function listSpecs(): Promise<string[]> {
  const entries = await readdir(specsRoot, { recursive: true, withFileTypes: true }).catch(() => []);
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(specsRoot, join(entry.parentPath, entry.name)))
    .sort();
}

// A spec's file name without its extension, from what someone typed or a url:
// runs of anything but letters, digits, _, . and - become -, and no leading
// dot. Empty when nothing is left.
export const specName = (text: string) =>
  text
    .trim()
    .replace(/\.(proto|ya?ml|json)$/i, "")
    .replace(/[^\w.-]+/g, "-")
    .replace(/^[.-]+|-+$/g, "");
