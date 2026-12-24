import type { Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { ComponentFixture } from '@angular/core/testing';

/** Puts a component with the given inputs on the page. */
export function render<T>(
  component: Type<T>,
  inputs: Readonly<Record<string, unknown>> = {},
): ComponentFixture<T> {
  const fixture = TestBed.createComponent(component);
  change(fixture, inputs);
  return fixture;
}

export function change<T>(
  fixture: ComponentFixture<T>,
  inputs: Readonly<Record<string, unknown>>,
): void {
  for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
  fixture.detectChanges();
}

/** The text a person sees, without the line breaks of the template. */
export function textOf(element: Element | null | undefined): string {
  return element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
}

/** The first match whose text or label is exactly `name`. Fails when there is none. */
export function find<E extends HTMLElement = HTMLElement>(
  root: { readonly nativeElement: HTMLElement },
  selector: string,
  name?: string,
): E {
  const matches = [...root.nativeElement.querySelectorAll<E>(selector)];
  const match = matches.find(
    (element) =>
      name === undefined || textOf(element) === name || element.getAttribute('aria-label') === name,
  );
  if (!match) throw new Error(`No ${selector} "${name ?? ''}" in ${root.nativeElement.innerHTML}`);
  return match;
}

/** Pairs of term and description, e.g. `{ Open: '276.99' }`. */
export function readList(root: { readonly nativeElement: HTMLElement }): Record<string, string> {
  const rows = root.nativeElement.querySelectorAll('dl > div');
  return Object.fromEntries(
    [...rows].map((row) => [textOf(row.querySelector('dt')), textOf(row.querySelector('dd'))]),
  );
}

/** Catches the next downloads instead of saving them. */
export function catchDownloads(): { name: string; text: Promise<string> }[] {
  const files: { name: string; text: Promise<string> }[] = [];
  let blob: Blob;
  vi.spyOn(URL, 'createObjectURL').mockImplementation((value) => {
    blob = value as Blob;
    return 'blob:file';
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    files.push({ name: this.download, text: read(blob) });
  });
  return files;
}

function read(blob: Blob): Promise<string> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.readAsText(blob);
  });
}
