// Measures how long the model itself takes, ignoring pacing waits and tool time.
// Wrap the real client with this, and the pacing wrapper around it.
import type { ModelClient } from "./types.js";

export interface TimedClient {
  client: ModelClient;
  /** Milliseconds spent inside model calls since the last take; resets the counter. */
  takeMs: () => number;
}

export function withTiming(inner: ModelClient, now: () => number = () => performance.now()): TimedClient {
  let totalMs = 0;
  return {
    client: {
      async createMessage(request) {
        const start = now();
        try {
          return await inner.createMessage(request);
        } finally {
          totalMs += now() - start;
        }
      },
    },
    takeMs() {
      const value = totalMs;
      totalMs = 0;
      return value;
    },
  };
}
