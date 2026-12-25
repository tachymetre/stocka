import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ZoneClock } from './zone-clock.ts';

const seconds = (iso: string) => Date.parse(iso) / 1000;

/** The slow, obvious way: ask Intl what the clock on the wall says. */
function slowOffset(timeZone: string, time: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(time * 1000);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'), part('second')) / 1000 - time;
}

describe('ZoneClock', () => {
  it('switches at the exact second daylight saving time starts and ends', () => {
    const clock = new ZoneClock('America/New_York');
    expect(clock.offsetAt(seconds('2026-03-08T06:59:59Z'))).toBe(-5 * 3600);
    expect(clock.offsetAt(seconds('2026-03-08T07:00:00Z'))).toBe(-4 * 3600);
    expect(clock.offsetAt(seconds('2026-11-01T05:59:59Z'))).toBe(-4 * 3600);
    expect(clock.offsetAt(seconds('2026-11-01T06:00:00Z'))).toBe(-5 * 3600);
  });

  it('knows zones without daylight saving and with half-hour offsets', () => {
    expect(new ZoneClock('UTC').offsetAt(seconds('2026-07-01T00:00:00Z'))).toBe(0);
    expect(new ZoneClock('Asia/Tokyo').offsetAt(seconds('2026-07-01T00:00:00Z'))).toBe(9 * 3600);
    expect(new ZoneClock('Asia/Kolkata').offsetAt(seconds('2026-07-01T00:00:00Z'))).toBe(5.5 * 3600);
  });

  it('agrees with Intl for any time since 1970', async () => {
    const zones = ['America/New_York', 'Europe/London', 'Australia/Sydney', 'America/Sao_Paulo', 'Asia/Hong_Kong'];
    const clocks = new Map(zones.map((zone) => [zone, new ZoneClock(zone)]));
    await fc.assert(
      fc.property(fc.constantFrom(...zones), fc.integer({ min: 0, max: seconds('2030-01-01T00:00:00Z') }), (zone, time) => {
        expect(clocks.get(zone)?.offsetAt(time)).toBe(slowOffset(zone, time));
      }),
      { numRuns: 400 },
    );
  });
});
