import Check from "@lucide/solid/icons/check";
import Copy from "@lucide/solid/icons/copy";
import Moon from "@lucide/solid/icons/moon";
import Sun from "@lucide/solid/icons/sun";
import { render } from "@solidjs/web";
import { siGithub, siNpm } from "simple-icons";
import { createEffect, createSignal, Show } from "solid-js";
import gondolier from "../gondolier.png";
import "./style.css";

// Light or dark follows the system until the toggle picks one, for this
// visit only. The demo follows the page, see src/demo.ts.
const system = matchMedia("(prefers-color-scheme: dark)");
const [dark, setDark] = createSignal(system.matches);
let picked = false;
system.addEventListener("change", () => {
  if (!picked) setDark(system.matches);
});

// A command that copies itself when clicked, and shows a check for a moment.
function Command(props: { text: string }) {
  const [copied, setCopied] = createSignal(false);
  let timer: ReturnType<typeof setTimeout>;
  const copy = async () => {
    await navigator.clipboard.writeText(props.text);
    setCopied(true);
    clearTimeout(timer);
    timer = setTimeout(() => setCopied(false), 1600);
  };
  return (
    <button class="command" onClick={copy} title="Copy">
      <code>{props.text}</code>
      <Show when={copied()} fallback={<Copy size={16} aria-label="Copy" />}>
        <Check size={16} aria-label="Copied" />
      </Show>
    </button>
  );
}

function Brand(props: { href: string; icon: { title: string; path: string } }) {
  return (
    <a class="icon-button" href={props.href} aria-label={props.icon.title} title={props.icon.title}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d={props.icon.path} />
      </svg>
    </a>
  );
}

function Page() {
  let demo!: HTMLIFrameElement;
  const sendTheme = () => demo.contentWindow?.postMessage({ dark: dark() }, location.origin);
  createEffect(dark, (isDark) => {
    document.documentElement.dataset.theme = isDark ? "dark" : "light";
    sendTheme();
  });

  return (
    <div class="page">
      <header>
        <span class="name">
          <img src={gondolier} alt="" />
          gondola
        </span>
        <nav>
          <Brand href="https://www.npmjs.com/package/@ajq0/gondola" icon={siNpm} />
          <Brand href="https://github.com/ajq0/gondola" icon={siGithub} />
          <button
            class="icon-button"
            title={dark() ? "Light theme" : "Dark theme"}
            onClick={() => {
              picked = true;
              setDark(!dark());
            }}
          >
            <Show when={dark()} fallback={<Moon size={20} />}>
              <Sun size={20} />
            </Show>
          </button>
        </nav>
      </header>
      <main>
        <h1>My api client brings all the nerds to the yard</h1>
        <div class="commands">
          <Command text="npx @ajq0/gondola" />
          <Command text="npm i -g @ajq0/gondola && gondola" />
          <span class="note">Node 22 or later</span>
        </div>
        <figure>
          <iframe ref={demo} src="demo/#users/byCity" title="gondola, running in your browser" onLoad={sendTheme} />
          <figcaption>Running in your browser. Requests reach only APIs that allow cross-origin calls.</figcaption>
        </figure>
      </main>
      <footer>
        <a href="https://www.flaticon.com/free-icons/gondolier" title="gondolier icons">
          Gondolier icons created by Magnific - Flaticon
        </a>
        <span>
          Third-party licenses of the <a href="licenses.txt">page</a> and the <a href="demo/licenses.txt">demo</a>
        </span>
      </footer>
    </div>
  );
}

render(() => <Page />, document.getElementById("root")!);
