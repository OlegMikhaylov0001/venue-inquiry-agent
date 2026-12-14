import { describe, expect, it } from "vitest";
import { assertTestDatabaseUrl } from "../src/db/client.js";

describe("assertTestDatabaseUrl", () => {
  it("accepts a database whose name ends with _test", () => {
    const url = "postgres://localhost:5432/venue_agent_test";
    expect(assertTestDatabaseUrl(url)).toBe(url);
  });

  it("refuses the development database", () => {
    expect(() => assertTestDatabaseUrl("postgres://localhost:5432/venue_agent")).toThrow(/must end with "_test"/);
  });

  it("refuses a missing url", () => {
    expect(() => assertTestDatabaseUrl(undefined)).toThrow(/TEST_DATABASE_URL is not set/);
  });

  it("looks at the database name, not the host", () => {
    expect(() => assertTestDatabaseUrl("postgres://db_test.example.com:5432/prod")).toThrow(/"prod"/);
  });
});
