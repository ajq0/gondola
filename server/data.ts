import { resolve } from "node:path";

// Where gondola keeps workflows/ and specs/: $GONDOLA_DATA, or else the
// directory it starts in.
export const dataDir = resolve(process.env.GONDOLA_DATA || ".");
