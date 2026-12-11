/**
 * The clock offset (MODELORA.md 10.5): the server says what time it is, the viewer works out once
 * how far the visitor's clock is from it, and never trusts the visitor's clock alone.
 */

export type TimeExchange = {
  /** The `Date` header of the answer: when it was made. */
  dateHeader: string | null;
  /** The `Age` header: seconds the answer has waited in a cache since then. */
  ageHeader: string | null;
  /** The visitor's clock when the request left and when the answer came. */
  sentAt: number;
  receivedAt: number;
};

/** The `Date` header counts whole seconds, so a difference this small is no difference at all. */
export const OFFSET_NOISE_MS = 1500;

/**
 * Milliseconds to add to the visitor's clock to get the server's.
 *
 * An answer that waited in a cache says the server's time was `Date` when it was made and has
 * moved on by up to `Age` since; caches differ on whether `Date` already includes the wait. So
 * the server's time now lies between `Date` and `Date + Age`. A visitor's clock inside that
 * window is believed; one outside it is corrected to the nearer end.
 *
 * Null when the answer carries no usable time: the caller then says so instead of guessing.
 */
export function clockOffsetMs(exchange: TimeExchange): number | null {
  if (exchange.dateHeader === null) return null;
  const made = Date.parse(exchange.dateHeader);
  if (Number.isNaN(made)) return null;
  const waited = exchange.ageHeader === null ? 0 : Number(exchange.ageHeader);
  const age = Number.isFinite(waited) && waited > 0 ? waited * 1000 : 0;
  // The answer was made somewhere between the request leaving and the answer arriving: take the middle.
  const visitor = exchange.sentAt + (exchange.receivedAt - exchange.sentAt) / 2;
  const earliest = made - OFFSET_NOISE_MS;
  const latest = made + age + OFFSET_NOISE_MS;
  if (visitor < earliest) return made - visitor;
  if (visitor > latest) return made + age - visitor;
  return 0;
}
