import type { JSX } from "@solidjs/web";

type Props = {
  // What the button shows, and its tooltip.
  label: JSX.Element;
  title: string;
  class?: string;
  // The popover's content. `close` hides it.
  children: (close: () => void) => JSX.Element;
};

// A button that opens a popover below it. The browser closes it on Esc or a
// click outside. Its first button takes the focus.
export function Popover(props: Props) {
  let button!: HTMLButtonElement;
  let popover!: HTMLDivElement;
  return (
    <>
      <button ref={button} class={props.class} title={props.title}>
        {props.label}
      </button>
      <div
        class="popover"
        popover="auto"
        ref={(element) => {
          popover = element;
          button.popoverTargetElement = popover;
          // Placed before it shows, so it never shows elsewhere first, then
          // kept inside the window once its size is known.
          popover.addEventListener("beforetoggle", (e) => {
            if ((e as ToggleEvent).newState !== "open") return;
            const box = button.getBoundingClientRect();
            popover.style.left = `${box.left}px`;
            popover.style.top = `${box.bottom + 4}px`;
          });
          popover.addEventListener("toggle", (e) => {
            if ((e as ToggleEvent).newState !== "open") return;
            const box = popover.getBoundingClientRect();
            if (box.right > innerWidth - 8) popover.style.left = `${innerWidth - 8 - box.width}px`;
            popover.querySelector("button")?.focus();
          });
        }}
      >
        {props.children(() => popover.hidePopover())}
      </div>
    </>
  );
}
