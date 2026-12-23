// Keeps a minimum gap between model calls, to stay under a requests-per-minute limit
// (the free Gemini tier allows 15 a minute).
import type { ModelClient } from "./types.js";

export interface Clock {
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}

const REAL_CLOCK: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
};

export function withMinInterval(client: ModelClient, minIntervalMs: number, clock: Clock = REAL_CLOCK): ModelClient {
  let lastCallAt: number | null = null;
  return {
    async createMessage(request) {
      if (lastCallAt !== null) {
        const wait = lastCallAt + minIntervalMs - clock.now();
        if (wait > 0) await clock.sleep(wait);
      }
      lastCallAt = clock.now();
      return client.createMessage(request);
    },
  };
}
