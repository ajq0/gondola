import { render } from "@solidjs/web";
import { App } from "./App";

// The landing page's demo answers the API in the browser, see demo.ts.
if (import.meta.env.MODE === "demo") await import("./demo");

render(() => <App />, document.getElementById("root")!);
