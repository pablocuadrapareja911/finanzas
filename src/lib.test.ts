import { describe, expect, test } from "bun:test";
import { fmtFor, newIdempotencyKey, parseAmount, safeColor } from "./lib";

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

describe("1.0.1: punto de miles exacto", () => {
  test("punto + exactamente 3 dígitos = miles", () => {
    expect(parseAmount("1.500")).toBe(150000);
    expect(parseAmount("1.500.000")).toBe(150000000);
    expect(parseAmount("12.345")).toBe(1234500);
    expect(parseAmount("1.000")).toBe(100000);
  });
  test("punto decimal si no son 3 dígitos", () => {
    expect(parseAmount("12.50")).toBe(1250);
    expect(parseAmount("1.5")).toBe(150);
    expect(parseAmount("12.5")).toBe(1250);
  });
  test("español completo y coma decimal", () => {
    expect(parseAmount("1.500,25")).toBe(150025);
    expect(parseAmount("1.500.000,99")).toBe(150000099);
    expect(parseAmount("1,500")).toBe(150);
    expect(parseAmount(" 1 500,25 € ")).toBe(150025);
  });
  test("negativos y positivos", () => {
    expect(parseAmount("-1.500")).toBe(-150000);
    expect(parseAmount("-12,50")).toBe(-1250);
    expect(parseAmount("−12,50")).toBe(-1250);
    expect(parseAmount("+12,50")).toBe(1250);
    expect(parseAmount("-1.500,25")).toBe(-150025);
  });
  test("agrupaciones imposibles no valen", () => {
    for (const bad of ["", "abc", "1.23.456", "1.234.56", "1.23,45",
      "1,2,3", "--5", "-", "12,", ",50", "1..500"]) {
      expect(Number.isNaN(parseAmount(bad))).toBe(true);
    }
  });
});

describe("color de categoría e idempotencia", () => {
  test("safeColor solo acepta #rrggbb", () => {
    expect(safeColor("#db2777")).toBe("#db2777");
    expect(safeColor("#DB2777")).toBe("#DB2777");
    for (const bad of ["red", "#fff", "#db2777bb", "url(x)", "",
      null, undefined, "#gggggg", " #db2777"]) {
      expect(safeColor(bad)).toBe("#6366f1");
    }
    expect(safeColor("red", "#db2777")).toBe("#db2777");
  });
  test("clave de idempotencia con crypto.randomUUID si está", () => {
    const a = newIdempotencyKey();
    const b = newIdempotencyKey();
    expect(a).not.toBe(b);
    if (typeof globalThis.crypto?.randomUUID === "function") {
      expect(a).toMatch(
        /^fin-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    }
  });
});
