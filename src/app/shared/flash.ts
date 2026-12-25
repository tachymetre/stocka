import { Directive, ElementRef, effect, inject, input } from '@angular/core';

interface Priced {
  readonly symbol: string;
  readonly price: number;
}

/**
 * Lets a price light up for a moment when it changes: green when it rises, red when it falls.
 * Another stock in the same place is not a change.
 */
@Directive({ selector: '[appFlash]', host: { class: 'flash' } })
export class Flash {
  readonly priced = input.required<Priced | null | undefined>({ alias: 'appFlash' });

  constructor() {
    const element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    let before: Priced | null | undefined;
    effect(() => {
      const now = this.priced();
      const change = before && now?.symbol === before.symbol ? now.price - before.price : 0;
      before = now;
      if (change === 0 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      element.style.setProperty('--flash', `var(--${change > 0 ? 'up' : 'down'})`);
      element.animate(
        { opacity: [0.35, 0] },
        { duration: 1_000, easing: 'ease-out', pseudoElement: '::after' },
      );
    });
  }
}
