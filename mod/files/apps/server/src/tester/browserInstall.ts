const INSTALLING = /installing its headless browser \(([^)]*)\)/;

/**
 * The first test on a computer needs a browser T3 downloads once. Opening gives up while that is
 * still going, so this says what's happening and opens again until the browser is there. Any other
 * failure, a failed download included, ends it.
 */
export async function openOnceBrowserIsInstalled<T>(input: {
  readonly open: () => Promise<T>;
  readonly signal: AbortSignal;
  readonly onWaiting: (message: string) => void;
}): Promise<T> {
  for (;;) {
    try {
      return await input.open();
    } catch (error) {
      const progress = INSTALLING.exec(error instanceof Error ? error.message : String(error))?.[1];
      if (progress === undefined) throw error;
      input.signal.throwIfAborted();
      input.onWaiting(`Getting the test browser: ${progress}. This only happens once.`);
      // Opening already waits for the install; this only keeps an instant answer from spinning.
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      input.signal.throwIfAborted();
    }
  }
}
