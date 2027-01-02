import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  amountPreviewText, backupDownloadMessage, budgetWarningOnEntry,
  budgetsSummary, canExportBackup, CONFIRM_WORDS, confirmWordMatches,
  connectSheetWarning102, entriesForCategory, entriesForMonth,
  disconnectSheetWarning102, entryAuthorLabel, exportFailureMessage,
  friendlyErrorMessage, googleAppRequestFromHash, googleAppReturnUrl,
  googleAppWebUrl, googleErrorMessage, googleLoginArgs,
  groupForKind, groupSheetWarnings, heirCandidate, PLAIN_SUM_WARNING, householdDisplayName, inviteExplanation,
  isFreshStart, isGoalAchieved, isHouseholdOwner, leaveOwnerWarning,
  nextFocusIndex, showsNumbersWhileSheetPending,
  needsLargeAmountConfirmation, otherYearWarning, parseBackupFile,
  quickCategories, readGoogleConfig, searchCategories, searchEntries,
  sheetOtherHouseholdName, sheetResultMessage, shouldShowGoogleButton,
  initialGoogleConfig,
  validateAmountText,
  validateCategoryDraft, validateGoalDraft, validateGoalMoveText,
  VIEWER_NO_EXPORT_MESSAGE,
  clearStableIdempotencyKey, stableIdempotencyKey, warningConfirmReady,
} from "./fin102";
import type { Category, Dashboard, Entry, Goal, HouseholdMember } from "./types";

const cat = (p: Partial<Category>): Category => ({
  id: 1, name: "Comida", kind: "expense", group: "Vida diaria",
  color: "#000", icon: "🛒", sheetRow: 1, monthsCents: Array(12).fill(0),
  annualCents: 0, budgetCents: null, ...p,
});
const entry = (p: Partial<Entry>): Entry => ({
  id: 1, categoryId: 1, kind: "expense", amountCents: 100,
  date: "2026-12-30", note: "", source: "app", sheetCell: null,
  beforeCents: null, afterCents: null, undone: false, createdAt: 0, ...p,
});
const src = (name: string) =>
  readFileSync(join(import.meta.dir, name), "utf8");
// La cuenta vive en varios archivos desde la división por velocidad
// (núcleo, acceso, cuenta, piezas compartidas): se leen juntos.
const authSrc = (): string =>
  ["auth.tsx", "auth-screen.tsx", "account-section.tsx", "auth-ui.tsx"]
    .map((f) => src(f)).join("\n");

describe("importes: validación en cliente, español y vista previa", () => {
  test("vista previa: «1,500» tecleado es 1,50 €", () => {
    expect(amountPreviewText("1,500")).toBe("Vas a apuntar 1,50 €");
    expect(amountPreviewText("1.500")).toBe("Vas a apuntar 1.500,00 €");
    expect(amountPreviewText("-20")).toContain("devolución de 20,00 €");
    expect(amountPreviewText("")).toBeNull();
  });
  test("error de importe en español con límite en euros", () => {
    const v = validateAmountText("200.000", "expense");
    expect(v.error).toContain("100.000,00 €");
    expect(v.error).not.toMatch(/cents|too large|maximum/i);
    expect(validateAmountText("abc", "expense").error)
      .toContain("12,50");
    expect(validateAmountText("-5", "income").error)
      .toContain("devolución");
    expect(validateAmountText("100.000", "expense").error).toBeNull();
  });
  test("errores de fuera se traducen: nada de inglés ni céntimos", () => {
    expect(friendlyErrorMessage("amount too large: max 10000000 cents", "x"))
      .toContain("100.000,00 €");
    expect(friendlyErrorMessage("Invalid amount", "x")).toContain("12,50");
    expect(friendlyErrorMessage("El servidor está despertando", "x"))
      .not.toContain("servidor");
    expect(friendlyErrorMessage("unknown action", "mensaje claro"))
      .toBe("mensaje claro");
  });
  test("confirmación en importes muy grandes", () => {
    expect(needsLargeAmountConfirmation(999_999)).toBe(false);
    expect(needsLargeAmountConfirmation(1_000_000)).toBe(true);
    expect(needsLargeAmountConfirmation(-1_000_000)).toBe(true);
  });
  test("fecha de otro año avisa antes de guardar", () => {
    expect(otherYearWarning("2025-01-10", 2026)).toContain("2025");
    expect(otherYearWarning("2026-01-10", 2026)).toBeNull();
  });
});

describe("dueño: lo sensible solo suyo; sin copia fabricada", () => {
  test("solo el dueño exporta (ni solo mirar ni puede apuntar)", () => {
    expect(canExportBackup(false)).toBe(false);
    expect(canExportBackup(true)).toBe(true);
    expect(exportFailureMessage(
      { status: 403, message: "forbidden" }, false))
      .toBe(VIEWER_NO_EXPORT_MESSAGE);
    expect(exportFailureMessage(
      { status: 403, message: "viewer" }, true))
      .toBe(VIEWER_NO_EXPORT_MESSAGE);
  });
  test("la UI esconde exportar/restaurar y no fabrica copia en el móvil", () => {
    const app = src("App.tsx");
    expect(app).toContain("canExportBackup(isOwner)");
    expect(app).not.toContain("canExportBackup(canWrite)");
    expect(app).not.toContain("buildClientExport");
    expect(app).toContain("NO se fabrica una copia de reserva");
  });
  test("nunca «completa» si salió incompleta", () => {
    expect(backupDownloadMessage(true)).toContain("completa");
    expect(backupDownloadMessage(false)).toContain("incompleta");
    expect(backupDownloadMessage(false))
      .not.toContain("Copia completa descargada");
  });
  test("restaurar: archivo válido o error claro", () => {
    expect(parseBackupFile('{"app":"Finanzas","entries":[]}').ok).toBe(true);
    expect(parseBackupFile('{"app":"MoneyFlow","entries":[]}').ok).toBe(true);
    expect(parseBackupFile("no json").ok).toBe(false);
    expect(parseBackupFile('{"otra":"cosa"}').error)
      .toContain("no parece una copia");
  });
});

describe("categoría a medias no se crea", () => {
  const cats = [cat({ id: 1, name: "Comida" }),
    cat({ id: 2, name: "Ocio viejo", archived: true, budgetCents: 5000 })];
  test("presupuesto inválido, sin nombre o duplicada: error antes", () => {
    const bad = validateCategoryDraft({
      name: "Nueva", kind: "expense", group: "Ocio",
      budgetText: "abc", categories: cats });
    expect(bad.error).toContain("No se ha creado nada");
    expect(validateCategoryDraft({
      name: " ", kind: "expense", group: "Ocio",
      budgetText: "", categories: cats }).error)
      .toContain("No se ha creado nada");
    const dup = validateCategoryDraft({
      name: "comida", kind: "expense", group: "Ocio",
      budgetText: "", categories: cats });
    expect(dup.duplicate?.id).toBe(1);
    expect(dup.error).toContain("Ya tienes una categoría");
    const archived = validateCategoryDraft({
      name: "Ocio viejo", kind: "expense", group: "Ocio",
      budgetText: "", categories: cats });
    expect(archived.error).toContain("Recupérala");
    expect(validateCategoryDraft({
      name: "Comida", kind: "expense", group: "Ocio", budgetText: "",
      categories: cats, allowDuplicate: true }).error).toBeNull();
  });
  test("el grupo sigue al tipo al crear", () => {
    expect(groupForKind("income", "Ocio")).toBe("Ingresos");
    expect(groupForKind("income_x", "Ocio")).toBe("Ingresos X");
    expect(groupForKind("saving", "Ocio")).toBe("Ahorros");
    expect(groupForKind("expense", "Casa")).toBe("Casa");
    expect(groupForKind("expense", "Ingresos")).toBe("Vida diaria");
    expect(validateCategoryDraft({
      name: "Nómina extra", kind: "income", group: "Ocio",
      budgetText: "", categories: [] }).group).toBe("Ingresos");
  });
  test("en la UI se valida antes de llamar a crear", () => {
    const app = src("App.tsx");
    const validateAt = app.indexOf("validateCategoryDraft({");
    const createAt = app.indexOf("api.createCategory({");
    expect(validateAt).toBeGreaterThan(-1);
    expect(createAt).toBeGreaterThan(validateAt);
  });
});

describe("bienvenida, presupuestos e historial", () => {
  test("accesos rápidos útiles y buscador de categorías", () => {
    const cats = [
      cat({ id: 1, name: "Salario", kind: "income", group: "Ingresos" }),
      cat({ id: 2, name: "Salir a comer" }),
      cat({ id: 3, name: "Comida" }),
      cat({ id: 4, name: "Archivada", archived: true }),
    ];
    expect(quickCategories(cats).slice(0, 3).map((c) => c.name))
      .toEqual(["Comida", "Salir a comer", "Salario"]);
    expect(searchCategories(cats, "sal").map((c) => c.name))
      .toEqual(["Salario", "Salir a comer"]);
    expect(searchCategories(cats, "archivada")).toEqual([]);
  });
  test("desde cero se detecta", () => {
    const dash = { entries: [], categories: [cat({})] } as unknown as Dashboard;
    expect(isFreshStart(dash)).toBe(true);
    expect(isFreshStart({ ...dash, entries: [entry({})] })).toBe(false);
  });
  test("1.0.5 caso Pablo: hoja con totales no es bienvenida ni cero", () => {
    const dash = {
      mode: "sheet", entries: [], sheet: { connected: true },
      categories: [cat({ annualCents: 1447773 })],
      months: [{ month: 12, incomeCents: 0, incomeXCents: 0,
        savingCents: 0, expenseCents: 4949, leisureCents: 599,
        balanceCents: -4949 }],
      summary: { incomeCents: 1500684, incomeXCents: 12922,
        investmentsCents: 0, expenseCents: 1289259, savingsCents: 224347,
        leisureBudgetCents: 300137, leisureSpentCents: 363278,
        leisureBalanceCents: -50219 },
    } as unknown as Dashboard;
    expect(isFreshStart(dash)).toBe(false);
    const app = src("App.tsx");
    // El aviso de la hoja solo en Inicio, no en todas las secciones.
    expect(app).toContain('<SheetWarnings warnings={data.warnings');
    // Ocio 20% exacto visible, no solo el permitido con Ingresos X.
    expect(app).toContain('{tr("Ocio")} {data.settings.leisurePct}%: {fmt(s.leisureBudgetCents)}');
    expect(app).toContain("Tu hoja ya cuenta en los totales de arriba");
  });
  test("1.0.5 hoja distinta: enseña qué entendió y pregunta antes", () => {
    const app = src("App.tsx");
    expect(app).toContain("Antes de enseñarte números: así he entendido tu hoja");
    expect(app).toContain("Sí, así es mi hoja");
    expect(app).toContain("confirmSheetInterpretation");
    expect(app).toContain("sheetNeedsConfirm && activeTab !== \"ajustes\"");
    expect(app).toContain("const entryCanWrite = canWrite && !sheetNeedsConfirm");
  });
  test("aviso al pasarte del presupuesto y resumen", () => {
    const c = cat({ budgetCents: 10000,
      monthsCents: [9000, ...Array(11).fill(0)] });
    expect(budgetWarningOnEntry(
      { category: c, cents: 2000, monthIndex: 0 }))
      .toContain("te pasas del presupuesto");
    expect(budgetWarningOnEntry(
      { category: c, cents: 500, monthIndex: 0 })).toBeNull();
    const rows = budgetsSummary([c], 0);
    expect(rows[0]!.leftCents).toBe(1000);
    expect(rows[0]!.over).toBe(false);
  });
  test("quién apuntó y buscador del historial", () => {
    const e = entry({ createdBy: 7, createdByName: "Rocío",
      categoryName: "Comida", note: "mercado" });
    expect(entryAuthorLabel(e, 9)).toBe("Apuntado por Rocío");
    expect(entryAuthorLabel(e, 7)).toBe("Apuntado por ti");
    expect(searchEntries([e], "rocio")).toEqual([e]);
    expect(searchEntries([e], "mercado")).toEqual([e]);
    expect(searchEntries([e], "gasolina")).toEqual([]);
  });
  test("nombre del hogar para Inicio", () => {
    expect(householdDisplayName(
      { householdName: "Casa Pablo y Rocío" } as unknown as Dashboard))
      .toBe("Casa Pablo y Rocío");
    expect(householdDisplayName({} as unknown as Dashboard)).toBeNull();
  });
});

describe("metas e invitaciones y hoja", () => {
  const goal: Goal = { id: 1, name: "Viaje", color: "#000", icon: "✈️",
    targetCents: 100000, savedCents: 40000, deadline: null };
  test("metas: importe libre, validar antes, conseguida", () => {
    expect(validateGoalMoveText("25,50", "add", goal).addCents).toBe(2550);
    expect(validateGoalMoveText("500", "subtract", goal).error)
      .toContain("No puedes quitar más");
    expect(validateGoalDraft({ name: "", targetText: "100" }).error)
      .toContain("No se ha creado nada");
    expect(isGoalAchieved({ ...goal, savedCents: 100000 })).toBe(true);
    expect(isGoalAchieved(goal)).toBe(false);
  });
  test("invitar con nivel y un solo uso", () => {
    expect(inviteExplanation("viewer")).toContain("solo mirar");
    expect(inviteExplanation("viewer")).toContain("un solo uso");
    expect(inviteExplanation("editor")).toContain("puede apuntar");
    const auth = authSrc();
    expect(auth).toContain('"createInvite", { level: inviteLevel, rotate }');
    expect(auth).toContain("INVALID_INVITE_MESSAGE");
  });
  test("herencia al salir el dueño", () => {
    const member = (p: Partial<HouseholdMember>): HouseholdMember => ({
      id: 1, name: "X", email: "", photoUrl: null, role: null,
      isMe: false, ...p });
    const members = [
      member({ id: 1, name: "Pablo", isOwner: true }),
      member({ id: 2, name: "Mirón", level: "viewer" }),
      member({ id: 3, name: "Rocío", level: "editor" }),
    ];
    expect(heirCandidate(members, 1)?.name).toBe("Rocío");
    expect(leaveOwnerWarning({ householdName: "Casa", heir: members[2]! }))
      .toContain("Rocío pasará a ser la persona dueña");
  });
  test("avisos de hoja: otro hogar y conexión a medias", () => {
    expect(connectSheetWarning102({ otherHouseholdName: "Casa mamá" }))
      .toContain("Casa mamá");
    expect(connectSheetWarning102({ pendingCancelled: true }))
      .toContain("a medias");
    expect(disconnectSheetWarning102({ pendingCancelled: true }))
      .toContain("se cancelará");
    expect(sheetResultMessage(
      { message: "Conectada", previousHouseholdName: "Casa mamá",
        pendingCancelled: true }, "x"))
      .toContain("Casa mamá");
  });
});

describe("Entrar con Google: solo si está activado de verdad", () => {
  test("visibilidad: servidor + client id + web", () => {
    const on = readGoogleConfig(
      { googleLogin: true, googleClientId: "abc.apps.googleusercontent.com" });
    expect(on).toEqual({ enabled: true,
      clientId: "abc.apps.googleusercontent.com" });
    expect(shouldShowGoogleButton({ config: on, isNative: false })).toBe(true);
    // 1.0.3 (caso Pablo): en la APK también se ve; abre el navegador
    // del sistema y vuelve con código de un solo uso.
    expect(shouldShowGoogleButton({ config: on, isNative: true })).toBe(true);
    // Sin activación o sin client id: ningún botón simulado.
    expect(shouldShowGoogleButton({
      config: readGoogleConfig({ googleLogin: false,
        googleClientId: "abc" }), isNative: false })).toBe(false);
    expect(shouldShowGoogleButton({
      config: readGoogleConfig({ googleLogin: true }), isNative: false }))
      .toBe(false);
    expect(shouldShowGoogleButton({ config: null, isNative: false }))
      .toBe(false);
    // Client id público de build + activación del servidor.
    expect(readGoogleConfig({ auth: { googleLogin: true } }, "build-id")
      .clientId).toBe("build-id");
  });
  test("llamada googleLogin con código de invitación opcional", () => {
    expect(googleLoginArgs("token123")).toEqual({ idToken: "token123" });
    expect(googleLoginArgs("token123", " abc "))
      .toEqual({ idToken: "token123", inviteCode: "ABC" });
    expect(googleErrorMessage("invalid invite", "invalid_invite"))
      .toContain("Ese código no vale o ha caducado");
    const auth = authSrc();
    expect(auth).toContain('"googleLogin"');
    expect(auth).toContain("accounts.google.com/gsi/client");
    expect(auth).toContain("Capacitor.isNativePlatform()");
  });
});

describe("Entrar con Google en la APK (1.0.3, caso Pablo)", () => {
  test("URL al navegador del sistema y vuelta a la app", () => {
    const challenge = "a".repeat(64);
    const url = googleAppWebUrl(
      { state: "estado-1", challenge, inviteCode: " abc " });
    expect(url).toStartWith(
      "https://pablocuadrapareja911.github.io/finanzas/#");
    const req = googleAppRequestFromHash(new URL(url).hash);
    expect(req).toEqual(
      { state: "estado-1", challenge, inviteCode: "ABC" });
    expect(googleAppRequestFromHash("#googleApp=1&state=x")).toBeNull();
    expect(googleAppReturnUrl("codigo-largo-de-un-solo-uso", "estado-1"))
      .toBe("finanzas://google-auth?code=codigo-largo-de-un-solo-uso&state=estado-1");
    const auth = authSrc();
    expect(auth).toContain("Continuar con Google");
    expect(auth).toContain("Browser.open");
    expect(auth).toContain('"googleLoginForApp"');
    expect(auth).toContain('"exchangeGoogleAppCode"');
  });
});

describe("versión y servidor propio", () => {
  test("cliente 1.0.3 contra finanzas-server-axfi (no el ajeno)", () => {
    for (const f of ["api.ts"]) {
      expect(src(f)).toContain("https://finanzas-server-axfi.onrender.com");
      expect(src(f)).not.toContain("https://finanzas-server.onrender.com");
    }
    const build = readFileSync(
      join(import.meta.dir, "..", "build-client.mjs"), "utf8");
    expect(build).toContain("finanzas-server-axfi.onrender.com");
    expect(build).not.toContain("https://finanzas-server.onrender.com");
    const pkg = JSON.parse(readFileSync(
      join(import.meta.dir, "..", "package.json"), "utf8")) as
      { version: string; scripts: { test: string } };
    expect(pkg.version).toBe("1.0.34");
    expect(pkg.scripts.test).toContain("src/fin102.test.ts");
    const ota = JSON.parse(readFileSync(
      join(import.meta.dir, "..", "ota.config.json"), "utf8")) as
      { minNativeVersion: string; requiresNativeUpdate: boolean };
    expect(ota).toEqual(
      { minNativeVersion: "1.0.1", requiresNativeUpdate: false });
  });

});

describe("reconciliación cliente↔servidor 1.0.2 (QA)", () => {
  test("Google se pregunta a /health, no a una acción inexistente", () => {
    const auth = authSrc();
    expect(auth).toContain("${SERVER_ORIGIN}/health");
    expect(auth).not.toContain('"authConfig"');
    expect(auth).not.toContain('"getAuthConfig"');
    expect(src("api.ts")).not.toContain('"authConfig"');
    // Forma real de /health del servidor 1.0.2.
    expect(readGoogleConfig({ ok: true, version: "1.0.2", actions: 53,
      googleLogin: false, googleClientId: null }))
      .toEqual({ enabled: false, clientId: null });
    expect(shouldShowGoogleButton({ config: readGoogleConfig(
      { googleLogin: false, googleClientId: null }), isNative: false }))
      .toBe(false);
  });
  test("restaurar sustituye este hogar; mover hoja es moveSheet", () => {
    const app = src("App.tsx");
    expect(app).toContain('mode: "replace"');
    expect(app).toContain("confirmReplace: true");
    expect(app).toContain("householdId: data.householdId");
    expect(app).toContain("moveSheet: Boolean(sheetOtherHouseholdName");
    expect(sheetOtherHouseholdName({ connectedElsewhere:
      { householdName: "Casa mamá" } })).toBe("Casa mamá");
    expect(sheetOtherHouseholdName({})).toBeNull();
    expect(sheetOtherHouseholdName(null)).toBeNull();
  });
  test("categoría con presupuesto en la misma llamada", () => {
    const app = src("App.tsx");
    expect(app).toContain("budgetCents: cents,");
    expect(src("api.ts")).toContain("budgetCents?: number | null");
  });
});

describe("1.0.4 caso Pablo: conectar hoja y Google al instante", () => {
  test("«Error interno de la app» nunca se enseña tal cual", () => {
    const m = friendlyErrorMessage("Error interno del servidor.",
      "No se ha podido conectar la hoja. Comprueba que la compartiste como Editor.");
    expect(m).toContain("Editor");
    expect(m).not.toContain("interno");
  });
  test("Google se pinta al instante con client id público o caché", () => {
    expect(initialGoogleConfig(null, "id-publico"))
      .toEqual({ enabled: true, clientId: "id-publico" });
    expect(initialGoogleConfig(
      JSON.stringify({ enabled: false, clientId: "x" }), "id-publico")?.enabled)
      .toBe(false);
    expect(shouldShowGoogleButton({
      config: initialGoogleConfig(null, "id-publico"), isNative: true })).toBe(true);
  });
});

describe("avisos de hoja en llano (Rocío 2026-12-31)", () => {
  test("su aviso exacto se agrupa en uno llano con detalle plegado", () => {
    const rocio = "El resumen de tu hoja no cuadra con la suma de "
      + "meses y categorías que leo: ingresos: sumando el detalle "
      + "salen 16302,63 € y tu resumen dice 16502,63 € (diferencia "
      + "de 200,00 €); ahorros: sumando el detalle salen 4441,06 € "
      + "y tu resumen dice 4641,06 € (diferencia de 200,00 €); ocio "
      + "consumido: sumando el detalle salen 5225,49 € y tu resumen "
      + "dice 4297,19 € (diferencia de 928,30 €). En Inicio enseño "
      + "tu resumen, que es la verdad de tu hoja; revisa alguna "
      + "fila de total que puede estar rota.";
    const g = groupSheetWarnings([rocio]);
    expect(g.plain).toBe(true);
    expect(g.detail).toEqual([rocio]);
    expect(g.rest).toEqual([]);
    expect(PLAIN_SUM_WARNING).not.toMatch(/subtotal|detalle/);
    expect(PLAIN_SUM_WARNING).toContain("No tienes que hacer nada");
  });
  test("aviso no técnico se enseña tal cual", () => {
    const g = groupSheetWarnings(["La hoja se ha desconectado."]);
    expect(g.plain).toBe(false);
    expect(g.rest).toEqual(["La hoja se ha desconectado."]);
  });
  test("Inicio: aviso llano, detalle plegado y sin pared de preguntas", () => {
    const app = readFileSync(join(import.meta.dir, "App.tsx"), "utf8");
    expect(app).toContain("PLAIN_SUM_WARNING");
    expect(app).toContain('tr("Ver detalle")');
    expect(app).not.toContain("❓ {trServer(q)}");
  });
});

describe("1.0.19 guardar sin duplicar ni saltar avisos (C1/C2)", () => {
  test("confirmar aviso exige toque distinto tras verlo", () => {
    expect(warningConfirmReady(null, 10_000)).toBe(false);
    expect(warningConfirmReady(1_000, 1_100)).toBe(false);
    expect(warningConfirmReady(1_000, 1_799)).toBe(false);
    expect(warningConfirmReady(1_000, 1_800)).toBe(true);
  });
  test("idempotencia estable ante reintento y limpia al guardar", () => {
    const map = new Map<string, string>();
    const store = {
      get: (k: string) => map.get(k) ?? null,
      set: (k: string, v: string | null) => {
        if (v) map.set(k, v); else map.delete(k);
      },
    };
    let n = 0;
    const make = () => `clave-${++n}`;
    const first = stableIdempotencyKey(store, "1|500|2026-01-01|", 0, make);
    // Reabrir con los mismos datos reutiliza la clave: no duplica.
    expect(stableIdempotencyKey(store, "1|500|2026-01-01|", 60_000, make))
      .toBe(first);
    // Otros datos, otra clave.
    expect(stableIdempotencyKey(store, "1|600|2026-01-01|", 60_000, make))
      .not.toBe(first);
    // Guardado bien: se limpia y apuntar lo mismo crea otro apunte.
    clearStableIdempotencyKey(store, "1|500|2026-01-01|");
    expect(stableIdempotencyKey(store, "1|500|2026-01-01|", 61_000, make))
      .not.toBe(first);
    // Caducada la ventana, clave nueva.
    const old = stableIdempotencyKey(store, "2|500|2026-01-01|", 0, make);
    expect(stableIdempotencyKey(
      store, "2|500|2026-01-01|", 11 * 60_000, make)).not.toBe(old);
  });
});

describe("decisiones code review: dueño, palabra, apuntes, foco", () => {
  test("isHouseholdOwner: isOwner, ownerId y cerrado sin dato", () => {
    expect(isHouseholdOwner({ isOwner: true }, 2)).toBe(true);
    expect(isHouseholdOwner({ ownerId: 2 }, 2)).toBe(true);
    expect(isHouseholdOwner({ ownerId: 2 }, 3)).toBe(false);
    expect(isHouseholdOwner({ isOwner: false, ownerId: 2 }, 3)).toBe(false);
    expect(isHouseholdOwner({}, 2)).toBe(false);
    expect(isHouseholdOwner(null, 2)).toBe(false);
    expect(isHouseholdOwner({ myRole: "owner" }, null)).toBe(true);
  });
  test("solo mirar y puede apuntar ven números con hoja pendiente", () => {
    expect(showsNumbersWhileSheetPending(true, false)).toBe(true);
    expect(showsNumbersWhileSheetPending(true, true)).toBe(false);
    expect(showsNumbersWhileSheetPending(false, true)).toBe(true);
  });
  test("palabra de confirmación sin caso ni acentos", () => {
    expect(confirmWordMatches("exportar", CONFIRM_WORDS.export)).toBe(true);
    expect(confirmWordMatches(" EXPORT ", ["EXPORT", "EXPORTAR"])).toBe(true);
    expect(confirmWordMatches("borrar", CONFIRM_WORDS.restore)).toBe(false);
    expect(confirmWordMatches("", CONFIRM_WORDS.delete)).toBe(false);
  });
  test("apuntes por mes y por categoría", () => {
    const list = [
      entry({ id: 1, date: "2026-12-01", categoryId: 1 }),
      entry({ id: 2, date: "2026-11-30", categoryId: 1 }),
      entry({ id: 3, date: "2026-12-15", categoryId: 2 }),
      entry({ id: 4, date: "2025-12-15", categoryId: 1 }),
    ];
    expect(entriesForMonth(list, 2026, 12).map((e) => e.id)).toEqual([1, 3]);
    expect(entriesForCategory(list, 1).map((e) => e.id)).toEqual([1, 2, 4]);
  });
  test("Tab circula dentro del modal", () => {
    expect(nextFocusIndex(0, 3, false)).toBe(1);
    expect(nextFocusIndex(2, 3, false)).toBe(0);
    expect(nextFocusIndex(0, 3, true)).toBe(2);
    expect(nextFocusIndex(-1, 3, false)).toBe(0);
    expect(nextFocusIndex(-1, 3, true)).toBe(2);
    expect(nextFocusIndex(0, 0, false)).toBe(-1);
  });
  test("UI: gestión solo dueño y apuntes en Meses/Categorías", () => {
    const app = src("App.tsx");
    expect(app).toContain("FilteredEntries");
    expect(app).toContain('tr("Apuntes de {0}"');
    expect(app).toContain("isOwner && data.mode === \"sheet\"");
    expect(app).toContain("ConfirmWordDialog");
    expect(app).toContain("CONFIRM_WORDS.export");
    expect(app).toContain("CONFIRM_WORDS.restore");
    const auth = authSrc();
    expect(auth).toContain("CONFIRM_WORDS.delete");
    expect(auth).toContain("googleOnly");
    // Google se re-renderiza al cambiar idioma.
    expect(auth).toContain("config?.clientId, lang");
  });
});

describe("Reintentar actualiza de verdad (Pablo, 2027-01-02 19:25)", () => {
  test("señal inmediata, cancela lo colgado y salta cachés", () => {
    const app = src("App.tsx");
    // Señal visible al tocar: girando + «Actualizando…».
    expect(app).toContain('tr("Actualizando…")');
    expect(app).toContain("animate-spin");
    // No se une a una lectura colgada: la cancela antes.
    expect(app).toContain("cancelQueries");
    // Salta la caché de hoja del servidor.
    expect(app).toContain("forceSheetRefresh: true");
    // Intenta aunque el navegador crea que no hay conexión.
    expect(app).toContain('networkMode: "always"');
    // Si falla, lo dice en llano; y reintenta solo cada 20 s.
    expect(app).toContain("No se ha podido actualizar");
    expect(app).toContain("20_000");
    // El botón del aviso de datos viejos usa el reintento nuevo.
    expect(app).not.toContain(
      'onClick={() => void query.refetch()}');
    // Carga inicial (Rocío Android 19:26): abre en el año de la
    // copia guardada para pintarla al instante, un solo
    // reintento automático y tope de 30 s por lectura.
    expect(app).toContain("cached?.year ?? new Date().getFullYear()");
    expect(app).toContain("retry: 1");
    const api = src("api.ts");
    expect(api).toContain("timeoutMs: 30_000");
    expect(api).toContain("retryDelaysMs: []");
  });
});
