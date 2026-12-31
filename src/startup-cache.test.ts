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
      dashboard: { year: 2026, householdId: 1 },
      ownerKey: "rocio@test.es", householdId: 1, savedAt: Date.now(),
    });
    expect(parseStartupSnapshot(raw, "pablo@test.es")).toBeNull();
    expect(parseStartupSnapshot(raw, "rocio@test.es")?.dashboard.year).toBe(2026);
    expect(parseStartupSnapshot("roto", null)).toBeNull();
  });
});

import {
  parseStartupSnapshot as parseSnap, readStartupSnapshot,
  startupCacheKeyFor, writeStartupSnapshot,
} from "./startup-cache";

describe("1.0.1: copia por hogar", () => {
  test("la copia de otro hogar no se pinta tras cambiar", () => {
    const raw = JSON.stringify({
      dashboard: { year: 2026, householdId: 1 },
      ownerKey: "pablo@test.es", householdId: 1, savedAt: Date.now(),
    });
    expect(parseSnap(raw, "pablo@test.es", 2)).toBeNull();
    expect(parseSnap(raw, "pablo@test.es", 1)?.dashboard.year).toBe(2026);
  });
  test("claves distintas por usuario y hogar, ida y vuelta", () => {
    expect(startupCacheKeyFor("a@test.es", 1))
      .not.toBe(startupCacheKeyFor("a@test.es", 2));
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
    };
    writeStartupSnapshot(storage, {
      dashboard: { year: 2026, householdId: 2 } as never,
      ownerKey: "pablo@test.es", householdId: 2, savedAt: Date.now(),
    });
    expect(readStartupSnapshot(storage, "pablo@test.es", 2)?.householdId).toBe(2);
    expect(readStartupSnapshot(storage, "pablo@test.es", 1)).toBeNull();
    expect(store.get("finanzas-active-household-pablo%40test.es")).toBe("2");
  });
});
