import { Component, input } from '@angular/core';
import { change, find, render } from '../../testing/render';
import { Flash } from './flash';

@Component({
  imports: [Flash],
  template: `<strong [appFlash]="priced()">{{ priced()?.price }}</strong>`,
})
class Host {
  readonly priced = input<{ symbol: string; price: number } | null>(null);
}

describe('Flash', () => {
  let animate: ReturnType<typeof vi.spyOn>;
  let prefersCalm: boolean;

  beforeEach(() => {
    animate = vi.spyOn(HTMLElement.prototype, 'animate');
    prefersCalm = false;
    vi.stubGlobal('matchMedia', () => ({ matches: prefersCalm }));
  });

  const apple = (price: number) => ({ priced: { symbol: 'AAPL', price } });

  it('lights up in the colour of the change', () => {
    const page = render(Host, apple(273));
    const colour = () => find(page, 'strong').style.getPropertyValue('--flash');
    expect(animate).not.toHaveBeenCalled();
    change(page, apple(274));
    expect(animate).toHaveBeenCalledTimes(1);
    expect(colour()).toBe('var(--up)');
    change(page, apple(272.5));
    expect(animate).toHaveBeenCalledTimes(2);
    expect(colour()).toBe('var(--down)');
  });

  it('stays calm when the price is the same, or belongs to another stock', () => {
    const page = render(Host, apple(273));
    change(page, apple(273));
    change(page, { priced: { symbol: 'MSFT', price: 486 } });
    change(page, { priced: null });
    change(page, { priced: { symbol: 'MSFT', price: 487 } });
    expect(animate).not.toHaveBeenCalled();
  });

  it('stays calm for those who asked for less motion', () => {
    prefersCalm = true;
    const page = render(Host, apple(273));
    change(page, apple(274));
    expect(animate).not.toHaveBeenCalled();
  });
});
