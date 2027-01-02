import { describe, expect, test } from "bun:test";
import {
  buildClientExport, canUndoEntry, canWriteDashboard, donutGroups,
  entryDisplay, incomeExpenseBars, inheritedMoneyFromWarning,
  isArchivedCategory, isMissingYearTabError, missingSheetYear,
  normalizeAccessLevel, parseSessionExpiry, readSessionExpiry,
  registrationErrorMessage, serverBackupLooksComplete,
  sessionCookieMaxAge, validateBudgetText, validateEntryAmount,
  validateEntryDate,
} from "./fin101";
import type { Category, Dashboard, MonthData } from "./types";

const cat = (p: Partial<Category>): Category => ({
  id: 1, name: "X", kind: "expense", group: "Casa", color: "#000",
  icon: "•", sheetRow: 1, monthsCents: Array(12).fill(0),
  annualCents: 0, budgetCents: null, ...p,
});
const month = (p: Partial<MonthData>): MonthData => ({
  month: 1, incomeCents: 0, incomeXCents: 0, savingCents: 0,
  expenseCents: 0, leisureCents: 0, balanceCents: 0, ...p,
});

describe("devoluciones", () => {
  test("negativo solo en gastos", () => {
    expect(validateEntryAmount("expense", -500)).toBeNull();
    expect(validateEntryAmount("income", -500)).toContain("devolución");
    expect(validateEntryAmount("income_x", -500)).not.toBeNull();
    expect(validateEntryAmount("saving", -500)).not.toBeNull();
    expect(validateEntryAmount("expense", 0)).not.toBeNull();
  });
  test("devolución verde con +", () => {
    expect(entryDisplay("expense", -500))
      .toEqual({ sign: "+", color: "#059669", absCents: 500, isRefund: true });
    expect(entryDisplay("expense", 500).sign).toBe("−");
  });
  test("presupuesto inválido se caza antes de crear", () => {
    expect(validateBudgetText("abc").error).not.toBeNull();
    expect(validateBudgetText("-50").error).not.toBeNull();
    expect(validateBudgetText("1.500")).toEqual({ cents: 150000, error: null });
    expect(validateBudgetText("")).toEqual({ cents: null, error: null });
  });
  test("fechas imposibles fuera", () => {
    expect(validateEntryDate("2026-02-30")).not.toBeNull();
    expect(validateEntryDate("2026-13-01")).not.toBeNull();
    expect(validateEntryDate("2024-02-29")).toBeNull();
    expect(validateEntryDate("2026-02-29")).not.toBeNull();
  });
});

describe("niveles y deshacer", () => {
  test("solo mirar se reconoce en sus formas", () => {
    expect(normalizeAccessLevel({ accessLevel: "read" })).toBe("read");
    expect(normalizeAccessLevel({ role: "viewer" })).toBe("read");
    expect(normalizeAccessLevel({ canWrite: false })).toBe("read");
    expect(normalizeAccessLevel({ role: "member" })).toBe("read"); // fail-closed
    expect(normalizeAccessLevel(null)).toBe("read"); // fail-closed
    expect(normalizeAccessLevel({ isOwner: true, accessLevel: "read" })).toBe("read");
    expect(normalizeAccessLevel({ isOwner: true, canWrite: false })).toBe("read");
  });
  test("deshacer solo autor o dueño", () => {
    const e = { undone: false, authorId: 2 };
    expect(canUndoEntry(e, { id: 2 })).toBe(true);
    expect(canUndoEntry(e, { id: 3 })).toBe(false);
    expect(canUndoEntry(e, { id: 3, isOwner: true })).toBe(true);
    expect(canUndoEntry(e, { id: 2, canWrite: false })).toBe(false);
    expect(canUndoEntry({ undone: true, authorId: 2 }, { id: 2 })).toBe(false);
    // Sin autor conocido: solo el dueño, no «puede apuntar».
    expect(canUndoEntry({ undone: false }, { id: 2 })).toBe(false);
    expect(canUndoEntry({ undone: false }, { id: 2, isOwner: true })).toBe(true);
  });
});

describe("año nuevo", () => {
  const dash = (p: Partial<Dashboard>): Dashboard => ({
    mode: "sheet", year: 2026, householdId: 1,
    settings: { currency: "EUR", leisurePct: 20, visibleSections: [] },
    categories: [], months: [], goals: [], entries: [], warnings: [],
    summary: { incomeCents: 0, incomeXCents: 0, investmentsCents: 0,
      expenseCents: 0, savingsCents: 0, leisureBudgetCents: 0,
      leisureSpentCents: 0, leisureBalanceCents: 0 },
    sheet: { configured: true, serviceEmail: null, connected: true,
      pending: false, year: 2026, mine: true },
    ...p,
  });
  test("explícito, por años disponibles y por aviso", () => {
    expect(missingSheetYear(dash({ missingYearTab: 2027 }))).toBe(2027);
    expect(missingSheetYear(dash({ availableYears: [2025, 2026] }),
      new Date(2026, 11, 30))).toBe(2027);
    expect(missingSheetYear(dash({ availableYears: [2026, 2027] }),
      new Date(2026, 11, 30))).toBeNull();
    expect(missingSheetYear(dash({ warnings: ["Falta la pestaña 2027"] }))).toBe(2027);
    expect(missingSheetYear(dash({ mode: "local", missingYearTab: 2027 }))).toBeNull();
  });
  test("error del panel por pestaña", () => {
    expect(isMissingYearTabError("Falta la pestaña 2027 en tu hoja")).toBe(2027);
    expect(isMissingYearTabError("Sin conexión")).toBeNull();
  });
});

describe("gráficas", () => {
  test("ingresos incluyen X y el mes negativo va bajo el eje", () => {
    const { bars } = incomeExpenseBars([
      month({ incomeCents: 100000, incomeXCents: 50000, expenseCents: -20000 }),
    ]);
    expect(bars[0]!.incomeTotalCents).toBe(150000);
    expect(bars[0]!.incomeFrac).toBe(1);
    expect(bars[0]!.expenseFrac).toBeLessThan(0);
  });
  test("donut: grupo negativo aparte, neto en el centro", () => {
    const d = donutGroups([
      cat({ id: 1, group: "Casa", annualCents: 10000 }),
      cat({ id: 2, group: "Ocio", annualCents: -3000 }),
      cat({ id: 3, group: "Casa", annualCents: -2000 }),
      cat({ id: 4, kind: "income", group: "Ingresos", annualCents: 999 }),
    ]);
    expect(d.positive).toEqual([{ name: "Casa", total: 8000, color: "#000" }]);
    expect(d.negative[0]!.total).toBe(-3000);
    expect(d.netTotal).toBe(5000);
  });
});

describe("copia completa y registro y sesión", () => {
  test("export cliente junta años y apuntes sin duplicar", () => {
    const d = (year: number) => ({ year, entries: [{ id: year }] }) as unknown as Dashboard;
    const out = buildClientExport({
      dashboards: [d(2025), d(2026)],
      entries: [{ id: 2026 }, { id: 7 }] as never,
      exportedAt: "2026-12-30T00:00:00.000Z",
    });
    expect(out.years).toEqual([2025, 2026]);
    expect((out.entries as unknown[]).length).toBe(3);
    expect(serverBackupLooksComplete('{"allYears":true}')).toBe(true);
    expect(serverBackupLooksComplete('{"year":2026}')).toBe(false);
  });
  test("caso Rocío: correo ya registrado lleva a iniciar sesión", () => {
    expect(registrationErrorMessage("email_taken", ""))
      .toContain("Ya tienes una cuenta con ese correo");
    expect(registrationErrorMessage("email_taken", ""))
      .toContain("No necesitas ningún código de invitación");
    expect(registrationErrorMessage("", "Otro fallo")).toBe("Otro fallo");
  });
  test("caducidad absoluta en s, ms e ISO; cookie no la pasa", () => {
    expect(parseSessionExpiry(1893456000)).toBe(1893456000000);
    expect(parseSessionExpiry(1893456000000)).toBe(1893456000000);
    expect(parseSessionExpiry("2030-01-01T00:00:00.000Z")).toBe(1893456000000);
    expect(readSessionExpiry({ session: { expiresAt: 1893456000 } }))
      .toBe(1893456000000);
    expect(sessionCookieMaxAge(100000, 0, 90 * 86400)).toBe(100);
    expect(sessionCookieMaxAge(null, 0, 90 * 86400)).toBe(90 * 86400);
  });
});

describe("reconciliación con el servidor 1.0.1", () => {
  test("level editor/viewer manda sobre role member", () => {
    expect(normalizeAccessLevel({ level: "viewer", role: "member" }))
      .toBe("read");
    expect(normalizeAccessLevel({ level: "editor", role: "member" }))
      .toBe("write");
    const base = {
      mode: "local", year: 2026, householdId: 1,
      settings: { currency: "EUR", leisurePct: 20, visibleSections: [] },
      categories: [], months: [], goals: [], entries: [], warnings: [],
      summary: { incomeCents: 0, incomeXCents: 0, investmentsCents: 0,
        expenseCents: 0, savingsCents: 0, leisureBudgetCents: 0,
        leisureSpentCents: 0, leisureBalanceCents: 0 },
      sheet: { configured: false, serviceEmail: null, connected: false,
        pending: false, year: null, mine: false },
    } as unknown as Dashboard;
    expect(canWriteDashboard({ ...base, level: "viewer" })).toBe(false);
    expect(canWriteDashboard({ ...base, level: "editor" })).toBe(true);
    expect(canWriteDashboard(base)).toBe(false); // sin nivel: solo mirar
  });
  test("createdBy decide deshacer; archivada se reconoce", () => {
    const e = { undone: false, createdBy: 2 };
    expect(canUndoEntry(e, { id: 2 })).toBe(true);
    expect(canUndoEntry(e, { id: 3 })).toBe(false);
    expect(canUndoEntry(e, { id: 3, isOwner: true })).toBe(true);
    expect(isArchivedCategory(cat({ archived: true }))).toBe(true);
    expect(isArchivedCategory(cat({ deleted: true }))).toBe(true);
    expect(isArchivedCategory(cat({}))).toBe(false);
  });
  test("sheetError da el año que falta; registro con su código real", () => {
    const d = {
      mode: "sheet", year: 2027, householdId: 1,
      settings: { currency: "EUR", leisurePct: 20, visibleSections: [] },
      categories: [], months: [], goals: [], entries: [], warnings: [],
      summary: { incomeCents: 0, incomeXCents: 0, investmentsCents: 0,
        expenseCents: 0, savingsCents: 0, leisureBudgetCents: 0,
        leisureSpentCents: 0, leisureBalanceCents: 0 },
      sheet: { configured: true, serviceEmail: null, connected: true,
        pending: false, year: 2026, mine: true },
      sheetError: { code: "sheet_year_missing", message: "Falta",
        year: 2027, canCreateYearTab: true, canDisconnect: true },
    } as unknown as Dashboard;
    expect(missingSheetYear(d)).toBe(2027);
    expect(registrationErrorMessage("email_taken", ""))
      .toContain("Inicia sesión");
  });
  test("dinero heredable se lee del aviso real del servidor", () => {
    expect(inheritedMoneyFromWarning(
      "Categoría creada solo en la app: la fila «Otro» libre de «Ocio» "
      + "en tu hoja ya tiene 123.45 este año y no se hereda en silencio."))
      .toBe(12345);
    expect(inheritedMoneyFromWarning(
      "la fila ya tiene -20.00 este año y no se hereda")).toBe(-2000);
    expect(inheritedMoneyFromWarning("sin fila libre")).toBeNull();
    expect(inheritedMoneyFromWarning(null)).toBeNull();
  });
});
