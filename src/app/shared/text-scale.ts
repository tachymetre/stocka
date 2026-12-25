/** The font size that all sizes in the code are made for, in pixels. Browsers start with it. */
const USUAL_SIZE = 16;

/** How much larger someone wants text to be, for sizes that are not part of the styles. */
export function textScale(): number {
  const size = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
  return (size || USUAL_SIZE) / USUAL_SIZE;
}
