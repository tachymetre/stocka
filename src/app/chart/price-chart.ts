import {
  Component,
  DestroyRef,
  ElementRef,
  ViewEncapsulation,
  afterRenderEffect,
  computed,
  inject,
  input,
  model,
  output,
  signal,
  untracked,
} from '@angular/core';
import { createBars } from '../../../shared/bars';
import type { MarketError } from '../data/market-api';
import type { ShownChart } from '../data/quote-store';
import {
  formatBarTime,
  formatChange,
  formatCompact,
  formatDate,
  formatPrice,
  formatTime,
} from '../shared/format';
import type { ChartData, ChartStyle } from './chart-data';
import { ChartEngine } from './chart-engine';
import { describeEvent } from './events';
import { INDICATORS, STRENGTH_NAME, withIndicators } from './indicators';
import type { Indicator } from './indicators';
import { changeAt, changeUntil, describeOthers, summarizeRange } from './summary';
import type { RangeSummary } from './summary';
import { TIME_FRAMES } from './time-frame';
import type { TimeFrame } from './time-frame';
import { visibleBars } from './viewport';
import type { Viewport } from './viewport';

/** The part of a chart that is on screen. */
export interface Excerpt {
  readonly chart: ShownChart;
  readonly view: Viewport;
}

/** Zooming has come to rest after this long without another step. */
const SETTLE_MS = 100;

const NO_VIEW: Viewport = { from: 0, to: 0 };
const NO_DATA: ChartData = {
  symbol: '',
  bars: createBars(0),
  time: new Float64Array(),
  intraday: false,
  anchor: 0,
  currency: '',
  decimals: 2,
  reference: null,
  yearStart: null,
  previousClose: null,
  events: [],
  canHaveEvents: false,
  compared: [],
  averages: [],
  strength: null,
};

interface Reading {
  readonly label: string;
  readonly value: string;
  readonly change?: number;
  /** Position in the list of line colours, when this is about one of several lines. */
  readonly color?: number;
}

/** The chart with its buttons and readout. All drawing happens in `ChartEngine`. */
@Component({
  selector: 'app-price-chart',
  // The engine creates elements that Angular does not know about.
  encapsulation: ViewEncapsulation.None,
  template: `
    <div class="chart-bar">
      <div class="buttons" role="group" aria-label="Time frame">
        @for (option of timeFrames; track option.id) {
          <button
            type="button"
            [attr.aria-pressed]="option.id === frame()"
            [title]="option.name"
            (click)="frame.set(option.id)"
            (pointerenter)="frameLikely.emit(option.id)"
            (focus)="frameLikely.emit(option.id)"
          >
            {{ option.label }}
          </button>
        }
      </div>
      <div class="buttons" role="group" aria-label="Chart style">
        <button
          type="button"
          [attr.aria-pressed]="shownStyle() === 'line'"
          (click)="setStyle('line')"
        >
          Line
        </button>
        <button
          type="button"
          [attr.aria-pressed]="shownStyle() === 'candles'"
          [disabled]="isComparing()"
          (click)="setStyle('candles')"
        >
          Candles
        </button>
      </div>
      <div class="buttons" role="group" aria-label="Zoom">
        <button type="button" aria-label="Zoom out" (click)="zoom('out')">−</button>
        <button type="button" aria-label="Zoom in" (click)="zoom('in')">+</button>
        <button type="button" (click)="zoom('reset')">Reset</button>
      </div>
      <button type="button" popovertarget="indicators" [disabled]="isComparing()">Indicators</button>
      <div id="indicators" popover role="group" aria-label="Indicators">
        @for (indicator of indicators; track indicator.id) {
          <label>
            <input
              type="checkbox"
              [checked]="chosen().has(indicator.id)"
              (change)="toggle(indicator.id)"
            />
            {{ indicator.name }}
          </label>
        }
      </div>
      <ng-content />
    </div>

    <dl
      class="chart-readout"
      [class.comparing]="isComparing()"
      [class.more]="chosen().size > 0 && !isComparing()"
    >
      @for (reading of readings(); track $index) {
        <div>
          <dt>
            @if (reading.color !== undefined) {
              <span class="key" [style.background]="'var(--line-' + reading.color + ')'"></span>
            }
            {{ reading.label }}
          </dt>
          <dd [class.up]="(reading.change ?? 0) > 0" [class.down]="(reading.change ?? 0) < 0">
            {{ reading.value }}
          </dd>
          @if (reading.color && isComparing()) {
            <dd>
              <button
                type="button"
                [attr.aria-label]="'Remove ' + reading.label"
                (click)="remove(reading.label, $event)"
              >
                ×
              </button>
            </dd>
          }
        </div>
      }
    </dl>

    <div class="chart-area">
      <div
        class="chart-plot"
        [class.taller]="calculated()?.data?.strength"
        tabindex="0"
        role="slider"
        aria-describedby="chart-help"
        aria-valuemin="1"
        [attr.aria-label]="description()"
        [attr.aria-valuemax]="barCount()"
        [attr.aria-valuenow]="(cursor() ?? barCount() - 1) + 1"
        [attr.aria-valuetext]="spoken()"
      ></div>
      <button
        type="button"
        class="chart-scale"
        aria-label="Log scale"
        title="Logarithmic scale: the same height is always the same change in percent"
        [attr.aria-pressed]="isLog()"
        (click)="toggleLog()"
      >
        Log
      </button>
      @if (error(); as error) {
        <div class="chart-message" role="alert">
          @if (error.code === 'not_found') {
            <p>There are no prices for this time frame.</p>
            <button type="button" (click)="frame.set('1y')">Show one year</button>
          } @else {
            <p>{{ error.message }}</p>
            <button type="button" (click)="retry.emit()">Try again</button>
          }
        </div>
      }
    </div>
    <div class="chart-strip" aria-hidden="true"></div>
    <p id="chart-help" class="chart-help">
      Scroll or pinch to zoom, drag to move, double-click to reset. With the keyboard: arrow keys,
      <kbd>+</kbd>, <kbd>−</kbd> and <kbd>0</kbd>. Shift with an arrow key leads to the next
      dividend or split.
    </p>
  `,
})
export class PriceChart {
  readonly name = input.required<string>();
  readonly chart = input.required<ShownChart | null>();
  /** Why there is no chart for this time frame. */
  readonly error = input<MarketError | null>(null);
  readonly frame = model.required<TimeFrame>();
  /**
   * For everything that follows the chart. New data is passed on at once, but
   * zooming only when it pauses, so that the followers do not slow it down.
   */
  readonly settled = output<Excerpt | null>();
  /** The pointer or the focus is on the button of a time frame. */
  readonly frameLikely = output<TimeFrame>();
  readonly retry = output();
  /** Someone has seen enough of one of the compared stocks. */
  readonly removed = output<string>();
  /** How long the last frame took, in milliseconds. */
  readonly drawn = output<number>();

  protected readonly timeFrames = TIME_FRAMES;
  protected readonly indicators = INDICATORS;
  protected readonly chosen = signal<ReadonlySet<Indicator>>(new Set());
  protected readonly style = signal<ChartStyle>('line');
  protected readonly isLog = signal(false);
  protected readonly view = signal(NO_VIEW);
  protected readonly cursor = signal<number | null>(null);
  protected readonly barCount = computed(() => this.chart()?.data.bars.close.length ?? 0);

  /** The chart together with everything that is calculated from it. */
  protected readonly calculated = computed(() => {
    const chart = this.chart();
    if (!chart) return null;
    const data = withIndicators(chart.data, this.chosen());
    return data === chart.data ? chart : { ...chart, data };
  });
  protected readonly isComparing = computed(() => !!this.chart()?.data.compared.length);
  /** Several stocks can only be compared as lines. The choice comes back when they are gone. */
  protected readonly shownStyle = computed(() => (this.isComparing() ? 'line' : this.style()));
  protected readonly description = computed(
    () => `Price chart of ${this.name()}${describeOthers(this.chart()?.data.compared ?? [])}`,
  );

  /** The bar under the crosshair, or else a summary of everything that is visible. */
  protected readonly readings = computed<Reading[]>(() => {
    const data = this.calculated()?.data;
    const cursor = this.cursor();
    if (!data) return [{ label: 'Range', value: this.error() ? '–' : '…' }];
    const { bars, decimals, intraday, compared } = data;
    const price = (value: number) => formatPrice(value, decimals);
    const isPointing = cursor !== null && cursor < bars.close.length;

    const range = summarizeRange(data, this.view());
    if (!range) return [{ label: 'Range', value: 'No trades' }];
    const when = isPointing
      ? { label: intraday ? 'Time' : 'Date', value: formatBarTime(bars.time[cursor], intraday) }
      : { label: 'Range', value: formatRange(range, intraday) };
    const until = isPointing ? cursor : visibleBars(this.view(), bars.close.length).end - 1;
    if (compared.length > 0) return [when, ...compareLines(data, this.view(), until)];
    const indicators = readIndicators(data, until);

    if (isPointing) {
      const change = changeAt(data, cursor);
      return [
        when,
        { label: 'Open', value: price(bars.open[cursor]) },
        { label: 'High', value: price(bars.high[cursor]) },
        { label: 'Low', value: price(bars.low[cursor]) },
        { label: 'Close', value: price(bars.close[cursor]) },
        { label: 'Change', value: formatChange(change), change: change ?? 0 },
        { label: 'Volume', value: formatCompact(bars.volume[cursor]) },
        ...indicators,
      ];
    }

    return [
      when,
      { label: 'High', value: price(range.high) },
      { label: 'Low', value: price(range.low) },
      { label: 'Change', value: formatChange(range.change), change: range.change ?? 0 },
      ...indicators,
    ];
  });

  /** The chart has a label of its own for events, so only those who listen need them here. */
  protected readonly spoken = computed(() => {
    const [when, ...prices] = this.readings().map(({ label, value }) => `${label} ${value}`);
    const data = this.calculated()?.data;
    const event = data?.events.find(({ index }) => index === this.cursor());
    return [when, ...(event ? [describeEvent(event, data!)] : []), ...prices].join(', ');
  });

  readonly #element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  #engine: ChartEngine | null = null;
  #shown: ShownChart | null = null;
  #timer = 0;

  constructor() {
    afterRenderEffect({
      write: () => {
        const chart = this.calculated();
        untracked(() => this.#show(chart));
      },
    });
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.#timer);
      this.#engine?.destroy();
    });
  }

  protected setStyle(style: ChartStyle): void {
    this.style.set(style);
    this.#engine?.setStyle(style);
  }

  protected toggleLog(): void {
    this.isLog.update((isLog) => !isLog);
    this.#engine?.setLog(this.isLog());
  }

  protected toggle(indicator: Indicator): void {
    this.chosen.update((before) => {
      const chosen = new Set(before);
      if (!chosen.delete(indicator)) chosen.add(indicator);
      return chosen;
    });
  }

  protected zoom(action: 'in' | 'out' | 'reset'): void {
    if (action === 'in') this.#engine?.zoomIn();
    else if (action === 'out') this.#engine?.zoomOut();
    else this.#engine?.reset();
  }

  protected remove(symbol: string, event: MouseEvent): void {
    this.removed.emit(symbol);
    // The button is gone, and with it the focus. Those who came with the keyboard need it.
    if (event.detail === 0) this.#element.querySelector<HTMLElement>('#compare')?.focus();
  }

  #show(chart: ShownChart | null): void {
    this.#engine ??= this.#createEngine();
    if (chart && chart.lookup === this.#shown?.lookup) this.#engine.update(chart.data);
    else this.#engine.setData(chart?.data ?? NO_DATA, chart?.view ?? NO_VIEW);
    this.#shown = chart;
    this.#settle();
  }

  #follow(view: Viewport): void {
    this.view.set(view);
    clearTimeout(this.#timer);
    this.#timer = window.setTimeout(() => this.#settle(), SETTLE_MS);
  }

  #settle(): void {
    clearTimeout(this.#timer);
    this.settled.emit(this.#shown && { chart: this.#shown, view: this.view() });
  }

  #createEngine(): ChartEngine {
    // viewChild() would add 12 kB of framework code to the page, just for these two lines.
    const plot = this.#element.querySelector<HTMLElement>('.chart-plot')!;
    const strip = this.#element.querySelector<HTMLElement>('.chart-strip')!;
    return new ChartEngine(plot, strip, {
      viewChanged: (view) => this.#follow(view),
      cursorChanged: (index) => this.cursor.set(index),
      drawn: (milliseconds) => this.drawn.emit(milliseconds),
    });
  }
}

function formatRange({ from, to }: RangeSummary, intraday: boolean): string {
  return intraday && formatDate(from) === formatDate(to)
    ? `${formatDate(from)}, ${formatTime(from)} – ${formatTime(to)}`
    : `${formatDate(from)} – ${formatDate(to)}`;
}

/** The averages and the relative strength at a bar. */
function readIndicators({ averages, strength, decimals }: ChartData, index: number): Reading[] {
  const readings: Reading[] = averages.map(({ symbol, color, close }) => ({
    label: symbol,
    value: Number.isNaN(close[index]) ? '–' : formatPrice(close[index], decimals),
    color,
  }));
  if (!strength) return readings;
  const value = Number.isNaN(strength[index]) ? '–' : strength[index].toFixed(1);
  return [...readings, { label: STRENGTH_NAME, value }];
}

/** The change of every stock from the left edge of the chart to a bar. */
function compareLines(data: ChartData, view: Viewport, until: number): Reading[] {
  const { symbol, bars, reference, yearStart, compared } = data;
  const main = { symbol, color: 0, close: bars.close, reference, problem: null };
  return [main, ...compared].map(({ symbol, color, close, reference, problem }) => {
    const change = close && changeUntil(until, { close, reference }, view, yearStart);
    return {
      label: symbol,
      value: problem ?? (close ? formatChange(change) : '…'),
      change: change ?? 0,
      color,
    };
  });
}
