import type { TesterEvent, TesterLiveUpdate, TesterState } from "@t3tools/contracts";
import * as Stream from "effect/Stream";

/**
 * The last full Tester state and what has moved on since. A screen may only ever see the newest
 * value, so each one carries both.
 */
export interface TesterFeed {
  readonly seq: number;
  readonly state: TesterState;
  readonly live: TesterLiveUpdate | null;
}

/** `null` until a full state arrives: a live update means nothing on its own. */
export function foldTesterEvent(feed: TesterFeed | null, event: TesterEvent): TesterFeed | null {
  if (event.state) return { seq: event.seq, state: event.state, live: null };
  return feed && event.live ? { ...feed, seq: event.seq, live: event.live } : feed;
}

export function accumulateTesterEvents<E, R>(stream: Stream.Stream<TesterEvent, E, R>) {
  return stream.pipe(
    Stream.mapAccum(
      (): TesterFeed | null => null,
      (feed, event) => {
        const next = foldTesterEvent(feed, event);
        return [next, next && next !== feed ? [next] : []] as const;
      },
    ),
    Stream.rechunk(1),
  );
}
