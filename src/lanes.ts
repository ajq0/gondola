// Which earlier steps each step reads through `steps.name`, by index. The
// step right above is left out: reading it is implied by the order. It matches
// text, so a name in a comment or string counts too.
export function readsOf(steps: { name: string; kind: string; code: string }[]): Set<number>[] {
  return steps.map((step, i) => {
    const reads = new Set<number>();
    if (step.kind === "json") return reads;
    for (const [, name] of step.code.matchAll(/\bsteps\.(\w+)/g)) {
      const j = steps.findIndex((other) => other.name === name);
      if (j >= 0 && j < i - 1) reads.add(j);
    }
    return reads;
  });
}

// A lane runs from a step that others read down to the last step reading it.
// Lanes come in the order of their steps, so a higher step's lane is further
// left.
export type Lane = { from: number; to: number; readers: Set<number> };

export function lanesOf(reads: Set<number>[]): Lane[] {
  const lanes = new Map<number, Lane>();
  reads.forEach((sources, reader) => {
    for (const from of sources) {
      const lane = lanes.get(from) ?? { from, to: reader, readers: new Set() };
      lane.to = Math.max(lane.to, reader);
      lane.readers.add(reader);
      lanes.set(from, lane);
    }
  });
  return [...lanes.values()].sort((a, b) => a.from - b.from);
}

// A lane's part in one row of the list: nothing outside it, a thin line
// where it passes a row, and a solid bar at the step it starts at and at each
// reader. Each lane keeps its own column, so lanes never cross.
export function laneMark(lane: Lane, row: number) {
  if (row < lane.from || row > lane.to) return {};
  return { on: true, used: row === lane.from || lane.readers.has(row), first: row === lane.from, last: row === lane.to };
}
