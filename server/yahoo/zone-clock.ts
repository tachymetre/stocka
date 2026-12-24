const BUCKET = 14 * 86_400;

/**
 * UTC offsets of one IANA time zone, exact across daylight saving changes.
 *
 * `Intl` is too slow to ask for each of 11,000 bars. Offsets only change at a
 * transition, so this asks once per two-week bucket and looks closer only in the
 * few buckets whose ends disagree.
 */
export class ZoneClock {
  readonly #format: Intl.DateTimeFormat;
  readonly #edges = new Map<number, number>();
  readonly #transitions = new Map<number, number>();

  constructor(timeZone: string) {
    this.#format = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' });
  }

  /** Seconds to add to a UTC timestamp to get wall-clock time. */
  offsetAt(time: number): number {
    const bucket = Math.floor(time / BUCKET);
    const before = this.#edge(bucket);
    const after = this.#edge(bucket + 1);
    if (before === after) return before;
    return time < this.#transition(bucket, before) ? before : after;
  }

  #edge(bucket: number): number {
    let offset = this.#edges.get(bucket);
    if (offset === undefined) {
      offset = this.#lookUp(bucket * BUCKET);
      this.#edges.set(bucket, offset);
    }
    return offset;
  }

  #transition(bucket: number, before: number): number {
    let transition = this.#transitions.get(bucket);
    if (transition === undefined) {
      let low = bucket * BUCKET;
      let high = low + BUCKET;
      while (high - low > 1) {
        const middle = Math.floor((low + high) / 2);
        if (this.#lookUp(middle) === before) low = middle;
        else high = middle;
      }
      transition = high;
      this.#transitions.set(bucket, transition);
    }
    return transition;
  }

  #lookUp(time: number): number {
    // "12/24/2026, GMT-05:00"; a zone at UTC prints a bare "GMT".
    const match = /GMT(?:([+-])(\d+):(\d+)(?::(\d+))?)?/.exec(this.#format.format(time * 1000));
    if (!match?.[1]) return 0;
    const seconds = Number(match[2]) * 3600 + Number(match[3]) * 60 + Number(match[4] ?? 0);
    return match[1] === '-' ? -seconds : seconds;
  }
}
