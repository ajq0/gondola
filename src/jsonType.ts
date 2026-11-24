import type { Json } from "./json";

// What a set of sample values looked like: which primitive types appeared,
// and the merged shape of every object and every array element seen.
type Shape = {
  primitives: Set<string>;
  object?: { count: number; fields: Map<string, { count: number; shape: Shape }> };
  array?: Shape;
};

const newShape = (): Shape => ({ primitives: new Set() });

function add(shape: Shape, value: Json) {
  if (value === null) shape.primitives.add("null");
  else if (Array.isArray(value)) {
    shape.array ??= newShape();
    for (const item of value) add(shape.array, item);
  } else if (typeof value === "object") {
    shape.object ??= { count: 0, fields: new Map() };
    shape.object.count++;
    for (const [key, child] of Object.entries(value)) {
      let field = shape.object.fields.get(key);
      if (!field) {
        field = { count: 0, shape: newShape() };
        shape.object.fields.set(key, field);
      }
      field.count++;
      add(field.shape, child);
    }
  } else shape.primitives.add(typeof value);
}

function print(shape: Shape, indent: string): string {
  const parts = [...shape.primitives];
  if (shape.object) {
    const inner = indent + "  ";
    const fields = [...shape.object.fields].map(([key, field]) => {
      const name = /^[A-Za-z_$][\w$]*$/.test(key) ? key : JSON.stringify(key);
      const optional = field.count < shape.object!.count ? "?" : "";
      return `${inner}${name}${optional}: ${print(field.shape, inner)};\n`;
    });
    parts.push(fields.length ? `{\n${fields.join("")}${indent}}` : "{}");
  }
  if (shape.array) parts.push(`Array<${print(shape.array, indent)}>`);
  return parts.join(" | ") || "unknown";
}

// A TypeScript type for `value`. Array items merge into one element type, and
// a key missing from some objects becomes optional.
export function jsonType(value: Json): string {
  const shape = newShape();
  add(shape, value);
  return print(shape, "");
}
