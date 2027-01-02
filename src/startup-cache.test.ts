import { describe, expect, test } from "bun:test";
import {
  initialAuthStatus, isValidDashboardShape, parseStartupSnapshot,
  readStartupSnapshot, startupCacheKeyFor, writeStartupSnapshot,
} from "./startup-cache";

/** Panel con la forma completa que la app pinta sin red. */
const validDashboard = (year = 2026, householdId: number | string = 1) => ({
  mode: "local", year, householdId,
  settings: { currency: "EUR", leisurePct: 20,
    visibleSections: ["inicio", "ajustes"] },
  categories: [{ id: 1, name: "Comida", kind: "expense",
    group: "Vida diaria", color: "#db2777", icon: "🍎", sheetRow: null,
    monthsCents: Array(12).fill(0), annualCents: 0, budgetCents: null }],
  months: [{ month: 1, incomeCents: 0, incomeXCents: 0, savingCents: 0,
    expenseCents: 0, leisureCents: 0, balanceCents: 0 }],
  summary: { incomeCents: 0, incomeXCents: 0, investmentsCents: 0,
    expenseCents: 0, savingsCents: 0, leisureBudgetCents: 0,
    leisureSpentCents: 0, leisureBalanceCents: 0 },
  goals: [], entries: [],
  sheet: { configured: false, serviceEmail: null, connected: false,
    pending: false, year: null, mine: false },
  warnings: [],
});
const rawSnap = (dashboard: unknown, householdId: number | string = 1) =>
  JSON.stringify({ dashboard, ownerKey: "pablo@test.es",
    householdId, savedAt: Date.now() });

describe("arranque instantáneo", () => {
  test("con token y usuario guardados entra al instante", () => {
    expect(initialAuthStatus(true, true)).toBe("in");
    expect(initialAuthStatus(true, false)).toBe("loading");
    expect(initialAuthStatus(false, true)).toBe("out");
  });
  test("la copia de otra cuenta no se enseña", () => {
    const raw = JSON.stringify({
      dashboard: validDashboard(),
      ownerKey: "rocio@test.es", householdId: 1, savedAt: Date.now(),
    });
    expect(parseStartupSnapshot(raw, "pablo@test.es")).toBeNull();
    expect(parseStartupSnapshot(raw, "rocio@test.es")?.dashboard.year).toBe(2026);
    expect(parseStartupSnapshot("roto", null)).toBeNull();
  });
});

describe("1.0.1: copia por hogar", () => {
  test("la copia de otro hogar no se pinta tras cambiar", () => {
    const raw = rawSnap(validDashboard());
    expect(parseStartupSnapshot(raw, "pablo@test.es", 2)).toBeNull();
    expect(parseStartupSnapshot(raw, "pablo@test.es", 1)?.dashboard.year).toBe(2026);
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
      dashboard: validDashboard(2026, 2) as never,
      ownerKey: "pablo@test.es", householdId: 2, savedAt: Date.now(),
    });
    expect(readStartupSnapshot(storage, "pablo@test.es", 2)?.householdId).toBe(2);
    expect(readStartupSnapshot(storage, "pablo@test.es", 1)).toBeNull();
    expect(store.get("finanzas-active-household-pablo%40test.es")).toBe("2");
  });
});

describe("M5: forma del snapshot de arranque", () => {
  test("panel completo válido; a medias o corrupto se descarta", () => {
    expect(isValidDashboardShape(validDashboard())).toBe(true);
    expect(parseStartupSnapshot(rawSnap(validDashboard()),
      "pablo@test.es")).not.toBeNull();
    const bad: unknown[] = [
      { year: 2026, householdId: 1 },
      null, [], "panel",
      { ...validDashboard(), mode: "raro" },
      { ...validDashboard(), year: "2026" },
      { ...validDashboard(), settings: { currency: "EUR" } },
      { ...validDashboard(), categories: [{ id: "1" }] },
      { ...validDashboard(), categories: "Comida" },
      { ...validDashboard(), months: [{ month: 1 }] },
      { ...validDashboard(), summary: { incomeCents: 0 } },
      { ...validDashboard(), warnings: [42] },
      { ...validDashboard(), sheet: { configured: "sí" } },
      { ...validDashboard(), entries: [{ id: 1 }] },
      { ...validDashboard(), goals: [{ id: 1, name: "Viaje" }] },
      { ...validDashboard(), pickerPrefs: { layout: "grid" } },
    ];
    for (const dashboard of bad) {
      expect(isValidDashboardShape(dashboard)).toBe(false);
      expect(parseStartupSnapshot(rawSnap(dashboard),
        "pablo@test.es")).toBeNull();
    }
  });
  test("panel de otro hogar que la copia: descartado", () => {
    expect(parseStartupSnapshot(
      rawSnap(validDashboard(2026, 2), 1), "pablo@test.es", 1)).toBeNull();
  });
});
