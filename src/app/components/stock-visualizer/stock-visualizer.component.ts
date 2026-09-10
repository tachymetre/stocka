import { Component, ElementRef, ViewEncapsulation, effect, inject, input, viewChild } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import * as d3 from 'd3';
import { StockDailyPoint, StockService } from '../../services';

@Component({
  selector: 'app-stock-visualizer',
  encapsulation: ViewEncapsulation.None,
  template: `
    <div class="chart__wrapper">
      @if (series.isLoading()) {
        <p class="text-body-secondary">Loading chart data…</p>
      }
      @if (series.error(); as error) {
        <p class="alert alert-danger">{{ error.message }}</p>
      }
      <div #chart></div>
    </div>
  `,
  styles: `
    .chart__wrapper {
      margin-top: 1.5rem;
      overflow-x: auto;
    }
    .chart__line {
      fill: none;
      stroke-width: 1.5px;
    }
    .chart__price--focus {
      stroke: #0080ff;
    }
    .chart__average--focus {
      stroke: #ff8000;
    }
    .chart__area {
      fill: #e6f2ff;
    }
    .chart__grid line {
      stroke: #e0e0e0;
      stroke-dasharray: 2, 2;
    }
    .chart__grid path {
      stroke-width: 0;
    }
    .chart__symbol {
      font-weight: bold;
    }
    .chart .axis path,
    .chart .axis line {
      fill: none;
      stroke: #d4d4d4;
      stroke-width: 1px;
    }
  `,
})
export class StockVisualizerComponent {
  readonly symbol = input.required<string>();

  private readonly stockService = inject(StockService);
  private readonly chartContainer = viewChild.required<ElementRef<HTMLDivElement>>('chart');

  readonly series = rxResource({
    params: () => this.symbol(),
    stream: ({ params }) => this.stockService.getDailySeries(params),
  });

  constructor() {
    effect(() => {
      const data = this.series.hasValue() ? this.series.value() : undefined;
      const host = this.chartContainer().nativeElement;
      host.replaceChildren();
      if (data?.length) {
        this.renderChart(host, data);
      }
    });
  }

  private renderChart(host: HTMLElement, data: StockDailyPoint[]) {
    const legendFormat = d3.timeFormat('%b %d, %Y');

    const margin = { top: 30, right: 20, bottom: 100, left: 50 };
    const margin2 = { top: 210, right: 20, bottom: 20, left: 50 };
    const width = 960 - margin.left - margin.right;
    const height = 400 - margin.top - margin.bottom;
    const height2 = 400 - margin2.top - margin2.bottom;

    const x = d3.scaleTime().range([0, width]);
    const x2 = d3.scaleTime().range([0, width]);
    const y = d3.scaleLinear().range([height, 0]);
    const y2 = d3.scaleLinear().range([height2, 0]);

    const xAxis = d3.axisBottom(x);
    const xAxis2 = d3.axisBottom(x2);
    const yAxis = d3.axisLeft(y);

    const priceLine = d3
      .line<StockDailyPoint>()
      .curve(d3.curveMonotoneX)
      .x((d) => x(d.date))
      .y((d) => y(d.close));

    const avgLine = d3
      .line<StockDailyPoint>()
      .curve(d3.curveMonotoneX)
      .x((d) => x(d.date))
      .y((d) => y(d.average));

    const contextArea = d3
      .area<StockDailyPoint>()
      .curve(d3.curveMonotoneX)
      .x((d) => x2(d.date))
      .y0(height2)
      .y1((d) => y2(d.close));

    const svg = d3
      .select(host)
      .append('svg')
      .attr('class', 'chart')
      .attr('width', width + margin.left + margin.right)
      .attr('height', height + margin.top + margin.bottom + 60);

    svg
      .append('defs')
      .append('clipPath')
      .attr('id', 'clip')
      .append('rect')
      .attr('width', width)
      .attr('height', height);

    const focus = svg
      .append('g')
      .attr('class', 'focus')
      .attr('transform', `translate(${margin.left},${margin.top})`);

    const context = svg
      .append('g')
      .attr('class', 'context')
      .attr('transform', `translate(${margin.left},${margin2.top + 80})`);

    const legend = svg
      .append('g')
      .attr('class', 'chart__legend')
      .attr('transform', `translate(${margin.left}, 10)`);

    legend.append('text').attr('class', 'chart__symbol').text(`${this.symbol()}`);

    const xRange = d3.extent(data, (d) => d.date) as [Date, Date];
    const yRange = d3.extent(data, (d) => d.close) as [number, number];

    x.domain(xRange);
    y.domain(yRange);
    x2.domain(xRange);
    y2.domain(yRange);

    const range = legend
      .append('text')
      .text(`${legendFormat(xRange[0])} - ${legendFormat(xRange[1])}`)
      .style('text-anchor', 'end')
      .attr('transform', `translate(${width}, 0)`);

    focus
      .append('g')
      .attr('class', 'y chart__grid')
      .call(
        d3
          .axisLeft(y)
          .ticks(3)
          .tickSize(-width)
          .tickFormat(() => ''),
      );

    const averageChart = focus
      .append('path')
      .datum(data)
      .attr('class', 'chart__line chart__average--focus')
      .attr('clip-path', 'url(#clip)')
      .attr('d', avgLine);

    const priceChart = focus
      .append('path')
      .datum(data)
      .attr('class', 'chart__line chart__price--focus')
      .attr('clip-path', 'url(#clip)')
      .attr('d', priceLine);

    const focusXAxis = focus
      .append('g')
      .attr('class', 'x axis')
      .attr('transform', `translate(0, ${height})`)
      .call(xAxis);

    const focusYAxis = focus.append('g').attr('class', 'y axis').call(yAxis);

    context.append('path').datum(data).attr('class', 'chart__area').attr('d', contextArea);

    context
      .append('g')
      .attr('class', 'x axis chart__axis--context')
      .attr('transform', `translate(0, ${height2})`)
      .call(xAxis2);

    const brush = d3
      .brushX()
      .extent([
        [0, 0],
        [width, height2],
      ])
      .on('brush end', (event: d3.D3BrushEvent<unknown>) => {
        const selection = event.selection as [number, number] | null;
        const [from, to] = selection ? selection.map((v) => x2.invert(v)) : xRange;
        const visible = data.filter((d) => d.date >= from && d.date <= to);
        if (!visible.length) {
          return;
        }

        x.domain([from, to]);
        y.domain(d3.extent(visible, (d) => d.close) as [number, number]);

        range.text(`${legendFormat(from)} - ${legendFormat(to)}`);
        priceChart.attr('d', priceLine);
        averageChart.attr('d', avgLine);
        focusXAxis.call(xAxis);
        focusYAxis.call(yAxis);
      });

    context.append('g').attr('class', 'x brush').call(brush);
  }
}
