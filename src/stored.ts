import { createSignal } from "solid-js";

// A number kept in this browser's localStorage, e.g. a panel size. It starts
// at `fallback` when nothing is stored or storage is blocked.
export function storedNumber(key: string, fallback: number) {
  let initial = fallback;
  try {
    const saved = localStorage.getItem(key);
    if (saved !== null && Number.isFinite(Number(saved))) initial = Number(saved);
  } catch {}
  const [value, setValue] = createSignal(initial);
  const set = (next: number) => {
    setValue(next);
    try {
      localStorage.setItem(key, String(next));
    } catch {}
  };
  return [value, set] as const;
}
