import { describe, expect, it } from "vitest";
import { percentageChange } from "./dashboard.routes";

describe("percentageChange", () => {
  it("calculates positive month-over-month movement", () => {
    expect(percentageChange(125, 100)).toBe(25);
  });

  it("calculates negative month-over-month movement", () => {
    expect(percentageChange(75, 100)).toBe(-25);
  });

  it("rounds the result to one decimal place", () => {
    expect(percentageChange(110, 100)).toBe(10);
    expect(percentageChange(1, 3)).toBe(-66.7);
  });

  it("omits comparisons when there is no previous-period baseline", () => {
    expect(percentageChange(100, 0)).toBeNull();
    expect(percentageChange(0, 0)).toBeNull();
  });
});
