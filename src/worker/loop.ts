import { setTimeout as sleep } from 'node:timers/promises';
import { processNextEvent, type WorkerDeps } from './process.ts';

export interface WorkerOptions {
  pollMs?: number;
  onError?: (error: unknown) => void;
}

/**
 * Processes events until stopped. Several workers can run side by side.
 * `stop()` resolves once the current event is finished.
 */
export function startWorker(
  deps: WorkerDeps,
  { pollMs = 1_000, onError = console.error }: WorkerOptions = {},
): { stop: () => Promise<void> } {
  const abort = new AbortController();

  const running = (async () => {
    while (!abort.signal.aborted) {
      let busy = false;
      try {
        busy = await processNextEvent(deps);
      } catch (error) {
        // Failures of one event are stored on it. This is the database itself.
        onError(error);
      }
      if (!busy) await sleep(pollMs, undefined, { signal: abort.signal }).catch(() => {});
    }
  })();

  return {
    stop: () => {
      abort.abort();
      return running;
    },
  };
}
