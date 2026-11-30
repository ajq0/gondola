import { createSignal } from "solid-js";
import { monaco } from "./monaco";

// Light or dark follows the system until the header toggle picks one, which
// this browser then keeps. The page's colours follow `data-theme` on <html>.
const system = matchMedia("(prefers-color-scheme: dark)");
let picked: string | null = null;
try {
  picked = localStorage.getItem("gondola.theme");
} catch {}
const [dark, setDark] = createSignal(picked ? picked === "dark" : system.matches);

// Shows one theme without keeping it, which the demo uses to follow the
// landing page, see demo.ts.
export const applyTheme = (next: boolean) => {
  setDark(next);
  document.documentElement.dataset.theme = next ? "dark" : "light";
  monaco.editor.setTheme(next ? "gondola-dark" : "gondola-light");
};
applyTheme(dark());
system.addEventListener("change", () => {
  if (!picked) applyTheme(system.matches);
});

export { dark };

export const toggleTheme = () => {
  picked = dark() ? "light" : "dark";
  try {
    localStorage.setItem("gondola.theme", picked);
  } catch {}
  applyTheme(picked === "dark");
};
