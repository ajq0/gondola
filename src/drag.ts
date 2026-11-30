// Follows a drag that starts on a resize handle. `onMove` gets how far the
// pointer has moved since it went down, until it comes up.
export function startDrag(e: PointerEvent, onMove: (dx: number, dy: number) => void) {
  const handle = e.currentTarget as HTMLElement;
  const move = (moved: PointerEvent) => onMove(moved.clientX - e.clientX, moved.clientY - e.clientY);
  handle.setPointerCapture(e.pointerId);
  handle.addEventListener("pointermove", move);
  handle.addEventListener("pointerup", () => handle.removeEventListener("pointermove", move), { once: true });
}
