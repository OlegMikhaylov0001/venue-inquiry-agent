import { describe, expect, it } from "vitest";
import { maskPii } from "../src/audit/mask.js";

describe("maskPii", () => {
  it("masks email addresses inside free text", () => {
    expect(maskPii("Anna <anna.k+events@example.co.uk> asked")).toBe("Anna <[email]> asked");
  });

  it.each(["+44 20 7946 0958", "07700 900123", "(020) 7946 0958", "+374 91 123456", "+1-202-555-0143"])(
    "masks the phone number %s",
    (phone) => {
      expect(maskPii(`call ${phone} today`)).toBe("call [phone] today");
    },
  );

  it.each(["2027-01-04", "2027-01-04 2027-01-05", "£1,200", "120000 pence", '{"seatedCapacity":220,"standingCapacity":300}'])(
    "leaves business data alone: %s",
    (text) => {
      expect(maskPii(text)).toBe(text);
    },
  );

  it("walks objects and arrays without changing the original", () => {
    const input = { email: "a@b.io", guests: 80, notes: ["ring 07700 900123", null] };
    expect(maskPii(input)).toEqual({ email: "[email]", guests: 80, notes: ["ring [phone]", null] });
    expect(input.email).toBe("a@b.io");
  });
});
