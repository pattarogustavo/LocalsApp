import { describe, it, expect } from "vitest";
import { toNaiveLocalIso, normalizeAdbTimestamp, naiveLocalDayOffset } from "../shared/flight-time";

describe("normalizeAdbTimestamp", () => {
  it("converts AeroDataBox's space-separated UTC timestamp to valid ISO 8601", () => {
    expect(normalizeAdbTimestamp("2026-12-18 02:40Z")).toBe("2026-12-18T02:40Z");
  });

  it("converts the local field (with offset) to valid ISO 8601 when not stripping the offset", () => {
    expect(normalizeAdbTimestamp("2026-12-17 23:40-03:00")).toBe("2026-12-17T23:40-03:00");
  });

  it("strips the trailing Z when stripOffset is requested", () => {
    expect(normalizeAdbTimestamp("2026-12-18 02:40Z", { stripOffset: true })).toBe("2026-12-18T02:40");
  });

  it("strips a trailing +/-HH:mm offset when stripOffset is requested", () => {
    expect(normalizeAdbTimestamp("2026-12-17 23:40-03:00", { stripOffset: true })).toBe("2026-12-17T23:40");
    expect(normalizeAdbTimestamp("2026-12-18 14:05+00:00", { stripOffset: true })).toBe("2026-12-18T14:05");
  });

  it("returns an empty string for missing input", () => {
    expect(normalizeAdbTimestamp(undefined)).toBe("");
  });
});

describe("toNaiveLocalIso", () => {
  it("builds a naive ISO string from a Date's own local getters, independent of toISOString", () => {
    const d = new Date(2026, 11, 17, 23, 40, 0); // local: 2026-12-17 23:40
    expect(toNaiveLocalIso(d)).toBe("2026-12-17T23:40:00");
  });

  it("pads single-digit month/day/hour/minute", () => {
    const d = new Date(2026, 0, 5, 3, 7, 0); // local: 2026-01-05 03:07
    expect(toNaiveLocalIso(d)).toBe("2026-01-05T03:07:00");
  });
});

describe("naiveLocalDayOffset", () => {
  it("returns 0 when departure and arrival are on the same local calendar day", () => {
    expect(naiveLocalDayOffset("2026-12-17T10:00:00", "2026-12-17T14:05:00")).toBe(0);
  });

  it("returns 1 for an overnight flight landing the next local calendar day", () => {
    expect(naiveLocalDayOffset("2026-12-17T23:40:00", "2026-12-18T14:05:00")).toBe(1);
  });

  it("returns null when either input can't be parsed", () => {
    expect(naiveLocalDayOffset(undefined, "2026-12-18T14:05:00")).toBeNull();
    expect(naiveLocalDayOffset("2026-12-17T23:40:00", "")).toBeNull();
    expect(naiveLocalDayOffset("not-a-date", "2026-12-18T14:05:00")).toBeNull();
  });
});
