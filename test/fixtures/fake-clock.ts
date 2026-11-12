/**
 * A clock and a wait for tests, in place of the real ones a turn is given:
 * time stands still until a test moves it, and a wait ends when the time it
 * was waiting for has come, or when its signal is set off.
 */
export function fakeClock() {
  let time = 0;
  type Sleeper = { readonly until: number; readonly wake: () => void };
  let sleepers: Sleeper[] = [];

  return {
    now: (): number => time,
    wait(ms: number, signal: AbortSignal): Promise<void> {
      return new Promise((resolve, reject) => {
        if (signal.aborted) return reject(signal.reason);
        const sleeper: Sleeper = { until: time + ms, wake: resolve };
        sleepers.push(sleeper);
        signal.addEventListener("abort", () => {
          sleepers = sleepers.filter((held) => held !== sleeper);
          reject(signal.reason);
        });
      });
    },
    /** Moves the time on, wakes whoever was waiting for it, and lets what they started run. */
    async advance(ms: number): Promise<void> {
      time += ms;
      const due = sleepers.filter((sleeper) => sleeper.until <= time);
      sleepers = sleepers.filter((sleeper) => sleeper.until > time);
      for (const sleeper of due) sleeper.wake();
      await settled();
    },
    /** How many waits are still running. */
    waiting: (): number => sleepers.length,
  };
}

/** Lets every promise that can settle now do so, without moving the fake time. */
export function settled(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
