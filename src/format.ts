import { parse as parseYaml } from "yaml";
import { isContainer, type Json } from "./json";

// The format a step's output came in, and goes out in when downloaded. A
// binary output is `{ type, size, base64 }`, see server/api.ts.
export type Format = "json" | "yaml" | "binary";

export const fileFormat = (name: string): Format | undefined => {
  if (/\.ya?ml$/i.test(name)) return "yaml";
  if (/\.json$/i.test(name)) return "json";
};

// Parses text in `format`. Without one, as for a paste, it tries JSON, then
// YAML. Almost any text is valid YAML, so it takes YAML only when it gives an
// object or array, and never for text starting with { or [, which is broken
// JSON rather than YAML.
export function parse(text: string, format?: Format): { value: Json; format: Format } {
  if (format === "yaml") return { value: parseYaml(text), format };
  try {
    return { value: JSON.parse(text), format: "json" };
  } catch (error) {
    if (format === "json" || /^\s*[[{]/.test(text)) throw error;
    let value: Json | undefined;
    try {
      value = parseYaml(text);
    } catch {}
    if (value === undefined || !isContainer(value)) throw error;
    return { value, format: "yaml" };
  }
}
