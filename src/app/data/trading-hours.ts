import type { Quote } from '../../../shared/api';

type Session = Quote['session'];

/** Official closing prices come after the bell, and some exchanges are a quarter of an hour late. */
const LATE_SECONDS = 30 * 60;

/** Whether an exchange is open. Times are UTC seconds. */
export function isOpen(session: Session, now: number): boolean {
  return session !== null && now >= session.start && now < session.end;
}

/** Those that can have a new price at any moment. */
export function tradedNow<Stock>(
  stocks: readonly Stock[],
  sessionOf: (stock: Stock) => Session,
  now: number,
): Stock[] {
  return stocks.filter((stock) => {
    const session = sessionOf(stock);
    return session && isOpen({ ...session, end: session.end + LATE_SECONDS }, now);
  });
}
