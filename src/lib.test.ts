import { describe, expect, test } from "bun:test";
import { fmtFor, parseAmount } from "./lib";

describe("importes en español", () => {
  test("formato con punto de miles y coma decimal", () => {
    expect(fmtFor("EUR")(1500684)).toBe("15.006,84 €");
    expect(fmtFor("EUR")(-50219)).toBe("−502,19 €");
    expect(fmtFor("EUR")(0)).toBe("0,00 €");
  });
  test("parseo de lo que teclea Pablo", () => {
    expect(parseAmount("12,50")).toBe(1250);
    expect(parseAmount("12.50")).toBe(1250);
    expect(parseAmount("1.234,56")).toBe(123456);
    expect(parseAmount("5,99 €")).toBe(599);
    expect(Number.isNaN(parseAmount("abc"))).toBe(true);
  });
});
