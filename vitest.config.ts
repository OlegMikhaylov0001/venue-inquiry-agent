import { existsSync } from "node:fs";
import { defineConfig } from "vitest/config";

if (existsSync(".env")) process.loadEnvFile(".env");

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    // DB tests share one test database; run files one at a time.
    fileParallelism: false,
  },
});
