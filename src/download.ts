import { stringify } from "yaml";
import type { Format } from "./format";
import type { Json } from "./json";

// Saves a step's output in its format. A binary output saves its bytes again,
// named by its content type, e.g. step2.png.
export function download(name: string, value: Json, format: Format) {
  let blob = new Blob([JSON.stringify(value, null, 2)], { type: "application/json" });
  let extension: string = format;
  if (format === "yaml") blob = new Blob([stringify(value)], { type: "application/yaml" });
  if (format === "binary") {
    const { type, base64 } = value as { type: string; base64: string };
    blob = new Blob([Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))], { type });
    extension = extensionOf(type);
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${name}.${extension}`;
  a.click();
  URL.revokeObjectURL(a.href);
}

// "image/png" is png and "image/svg+xml" is svg. Anything unnamed is bin.
function extensionOf(type: string) {
  const subtype = type.split(";")[0].split("/")[1]?.split("+")[0].trim();
  return !subtype || subtype === "octet-stream" ? "bin" : subtype;
}
