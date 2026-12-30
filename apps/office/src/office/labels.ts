/** What is written over somebody's head, in pixels of the window. */
export interface Label {
  /** Where the head is. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Words start over whoever says them. Names are centred. */
  isSpeech: boolean;
}

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** What is left free between a label and the sides of the window. */
const MARGIN = 6;

const clamp = (value: number, least: number, most: number) =>
  Math.max(least, Math.min(most, value));

/**
 * Where each label goes, given from the closest to the camera to the furthest. The sides of the
 * window do not cut them, and the ones that would cover a closer one move up.
 */
export function arrange(labels: Label[], windowWidth: number): Box[] {
  const placed: Box[] = [];
  for (const { x, y, width, height, isSpeech } of labels) {
    const wanted = isSpeech ? x : x - width / 2;
    const inside = clamp(wanted, MARGIN, Math.max(MARGIN, windowWidth - MARGIN - width));
    // It never lets go of the head, so it leaves the window with whoever leaves it.
    const left = clamp(inside, x - width, x);
    const box = { left, right: left + width, top: y - height, bottom: y };
    for (const other of placed) {
      const isApart =
        box.right < other.left ||
        box.left > other.right ||
        box.bottom < other.top ||
        box.top > other.bottom;
      if (isApart) continue;
      box.bottom = other.top - 1;
      box.top = box.bottom - height;
    }
    placed.push(box);
  }
  return placed;
}
