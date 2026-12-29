import { describe, expect, test } from "bun:test";
import {
  initialAuthStatus, parseStartupSnapshot,
} from "./startup-cache";

describe("arranque instantáneo", () => {
  test("con token y usuario guardados entra al instante", () => {
    expect(initialAuthStatus(true, true)).toBe("in");
    expect(initialAuthStatus(true, false)).toBe("loading");
    expect(initialAuthStatus(false, true)).toBe("out");
  });
  test("la copia de otra cuenta no se enseña", () => {
    const raw = JSON.stringify({
      dashboard: { year: 2026 }, ownerKey: "rocio@test.es", savedAt: 1,
    });
    expect(parseStartupSnapshot(raw, "pablo@test.es")).toBeNull();
    expect(parseStartupSnapshot(raw, "rocio@test.es")?.dashboard.year).toBe(2026);
    expect(parseStartupSnapshot("roto", null)).toBeNull();
  });
});
