import { textScale } from '../shared/text-scale';

/** Chart colours. They live in CSS with all other colours; a canvas has to look them up. */
export interface Theme {
  readonly surface: string;
  readonly ink: string;
  readonly muted: string;
  readonly grid: string;
  /** The price line and the tag with the latest price. */
  readonly accent: string;
  readonly area: string;
  readonly up: string;
  readonly down: string;
  readonly volume: string;
  /** The main stock, three others to compare it with, and one more for a moving average. */
  readonly lines: readonly { readonly color: string; readonly text: string }[];
  readonly fontFamily: string;
  /** How much larger than usual someone wants text to be. */
  readonly textScale: number;
}

export function readTheme(element: Element): Theme {
  const style = getComputedStyle(element);
  const color = (name: string) => style.getPropertyValue(`--${name}`).trim();
  return {
    surface: color('surface'),
    ink: color('ink'),
    muted: color('muted'),
    grid: color('grid'),
    accent: color('accent'),
    area: color('area'),
    up: color('candle-up'),
    down: color('candle-down'),
    volume: color('volume'),
    lines: [0, 1, 2, 3, 4].map((i) => ({ color: color(`line-${i}`), text: color(`on-line-${i}`) })),
    fontFamily: style.fontFamily || 'sans-serif',
    textScale: textScale(),
  };
}
