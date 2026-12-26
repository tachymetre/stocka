import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { find, render, textOf } from '../testing/render';
import { LivePrices } from './data/live-prices';
import { LiveButton } from './live-button';

@Component({
  imports: [LiveButton],
  template: `<p><app-live-button>Market closed</app-live-button></p>`,
})
class Page {}

describe('LiveButton', () => {
  const isOpen = signal(true);
  const isPaused = signal(false);
  const show = () => {
    const toggle = () => isPaused.update((isPaused) => !isPaused);
    TestBed.overrideProvider(LivePrices, { useValue: { isOpen, isPaused, toggle } });
    const page = render(Page);
    const press = () => {
      find<HTMLButtonElement>(page, 'button').click();
      page.detectChanges();
    };
    return { page, press, text: () => textOf(page.nativeElement) };
  };

  beforeEach(() => {
    isOpen.set(true);
    isPaused.set(false);
  });

  it('pauses the prices, and lets them go on', () => {
    const { page, press, text } = show();
    const button = find<HTMLButtonElement>(page, 'button');
    expect(text()).toBe('Live');
    expect([button.ariaPressed, button.title]).toEqual(['true', 'Prices follow the market']);
    press();
    expect(isPaused()).toBe(true);
    expect([button.ariaPressed, button.title]).toEqual(['false', 'Prices are paused']);
    press();
    expect(button.ariaPressed).toBe('true');
  });

  it('makes room for something else while there is nothing to follow', () => {
    isOpen.set(false);
    const { page, text } = show();
    expect(text()).toBe('Market closed');
    isOpen.set(true);
    page.detectChanges();
    expect(text()).toBe('Live');
  });

  it('stays after the closing bell for those who have paused the prices', () => {
    const { page, press, text } = show();
    press();
    isOpen.set(false);
    page.detectChanges();
    expect(text()).toBe('Live');
    press();
    expect(text()).toBe('Market closed');
  });
});
