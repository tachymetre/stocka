import { textScale } from './text-scale';

describe('textScale', () => {
  it.each([
    ['', 1],
    ['16px', 1],
    ['12px', 0.75],
    ['24px', 1.5],
    ['32px', 2],
  ])('turns a font size of “%s” into %d', (size, expected) => {
    document.documentElement.style.fontSize = size;
    expect(textScale()).toBe(expected);
  });
});
