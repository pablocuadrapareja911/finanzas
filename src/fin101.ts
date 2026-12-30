// Reglas de la 1.0.1 en funciones puras (con tests en fin101.test.ts):
// devoluciones, niveles de miembro, deshacer, año nuevo, gráficas con
// negativos e Ingresos X, copia completa, registro y caducidad.
import { isValidDateKey, parseAmount } from "./lib";
import type {
  AccessLevel, Category, Dashboard, Entry, FinKind, MonthData,
} from "./types";

// ---------- Importes según contexto ----------
/** Negativo solo en gastos (devolución). Ingreso/ahorro: positivo. */
export function validateEntryAmount(
  kind: FinKind | string, cents: number,
): string | null {
  if (!Number.isFinite(cents) || cents === 0) {
    return "Pon un importe, por ejemplo 12,50.";
  }
  if (cents < 0 && kind !== "expense") {
    return "Solo un gasto puede ir en negativo (una devolución). "
      + "En ingresos y ahorro pon el importe en positivo.";
  }
  return null;
}

/** Presupuesto: vacío = sin presupuesto; si hay texto, >= 0 válido. */
export function validateBudgetText(
  text: string,
): { cents: number | null; error: string | null } {
  if (!text.trim()) return { cents: null, error: null };
  const cents = parseAmount(text);
  if (!Number.isFinite(cents) || cents < 0) {
    return { cents: null, error: "El presupuesto no parece un importe válido (por ejemplo 200 o 1.500). No se ha creado nada todavía." };
  }
  return { cents, error: null };
}

export { isValidDateKey };
export function validateEntryDate(date: string): string | null {
  return isValidDateKey(date)
    ? null
    : "Esa fecha no existe. Revisa el día, el mes y el año.";
}

/** Cómo se pinta un apunte: devolución verde con +, gasto rosa con −. */
export function entryDisplay(
  kind: string, amountCents: number,
): { sign: "+" | "−"; color: string; absCents: number; isRefund: boolean } {
  const isRefund = kind === "expense" && amountCents < 0;
  if (isRefund) return { sign: "+", color: "#059669", absCents: Math.abs(amountCents), isRefund };
  if (kind === "expense") return { sign: "−", color: "#db2777", absCents: Math.abs(amountCents), isRefund };
  if (amountCents < 0) return { sign: "−", color: "#db2777", absCents: Math.abs(amountCents), isRefund };
  return { sign: "+", color: "#059669", absCents: amountCents, isRefund };
}

/** Color/signo de un total de categoría (mes o año) con devoluciones. */
export function categoryAmountDisplay(
  kind: string, cents: number,
): { sign: "+" | "−" | ""; color: string; absCents: number } {
  if (kind === "expense" && cents < 0) {
    return { sign: "+", color: "#059669", absCents: Math.abs(cents) };
  }
  if (cents < 0) return { sign: "−", color: "#db2777", absCents: Math.abs(cents) };
  return { sign: "", color: kind === "expense" ? "#db2777" : "#059669", absCents: cents };
}

// ---------- Niveles de miembro ----------
const READ_ROLES = new Set([
  "read", "readonly", "read_only", "viewer", "view", "solo_mirar",
  "solo-mirar", "guest",
]);
const WRITE_ROLES = new Set([
  "write", "editor", "member", "admin", "owner", "can_write",
  "puede_apuntar", "puede-apuntar",
]);

export function normalizeAccessLevel(input: {
  accessLevel?: string | null; level?: string | null; role?: string | null;
  canWrite?: boolean; isOwner?: boolean;
} | null | undefined): AccessLevel {
  if (!input) return "write"; // servidor viejo: como en la 1.0.0
  if (input.isOwner === true) return "write";
  if (input.canWrite === false) return "read";
  if (input.canWrite === true) return "write";
  // Servidor 1.0.1: level "editor"/"viewer" manda sobre role
  // ("member" a secas no dice si puede apuntar).
  const raw = (input.accessLevel ?? input.level ?? input.role ?? "")
    .trim().toLowerCase();
  if (READ_ROLES.has(raw)) return "read";
  if (WRITE_ROLES.has(raw)) return "write";
  return "write";
}

export const accessLevelLabel = (level: AccessLevel): string =>
  level === "read" ? "Solo mirar" : "Puede apuntar";

/** Mi nivel según el panel; sin dato del servidor, puede apuntar. */
export function myAccessLevel(data: Dashboard | null | undefined): AccessLevel {
  if (!data) return "write";
  return normalizeAccessLevel({
    accessLevel: data.myAccessLevel ?? null, level: data.level ?? null,
    role: data.myRole ?? null,
    canWrite: data.canWrite, isOwner: data.isOwner,
  });
}
export const canWriteDashboard = (data: Dashboard | null | undefined): boolean =>
  myAccessLevel(data) === "write";

/** Deshacer: solo autor o dueño (y nunca en «solo mirar»). */
export function canUndoEntry(
  entry: Pick<Entry, "undone" | "createdBy" | "authorId" | "userId" | "createdById" | "canUndo">,
  me: { id?: number | string | null; isOwner?: boolean; canWrite?: boolean },
): boolean {
  if (entry.undone || me.canWrite === false) return false;
  if (typeof entry.canUndo === "boolean") return entry.canUndo;
  if (me.isOwner === true) return true;
  // Servidor 1.0.1: createdBy. authorId/userId solo tolerancia vieja.
  const author = entry.createdBy ?? entry.authorId ?? entry.userId
    ?? entry.createdById;
  if (author === null || author === undefined || author === "") {
    // Servidor viejo sin autor: no escondemos el botón (1.0.0).
    return true;
  }
  return me.id !== null && me.id !== undefined && String(author) === String(me.id);
}

// ---------- Avisos de hoja / categoría ----------
export const CONNECT_SHEET_WARNING =
  "Al conectar tu hoja, la app pasará a enseñar los números de la hoja. "
  + "Lo apuntado en modo local (sin hoja) dejará de verse mientras la hoja "
  + "esté conectada: no se mezcla con la hoja ni se borra, vuelve si "
  + "desconectas. ¿Conectamos?";
export const DISCONNECT_SHEET_WARNING =
  "Al desconectar, dejarás de ver los números de tu hoja en la app y "
  + "volverás a ver lo apuntado en modo local (sin hoja). No se mezclan: "
  + "lo de la hoja se queda en tu hoja y lo local se queda en el servidor. "
  + "¿Desconectamos?";
export const DELETE_CATEGORY_WARNING = (name: string, annualText: string): string =>
  `¿Borrar «${name}» de la app? El dinero histórico de esta categoría `
  + `(${annualText} este año) seguirá contando en tus totales, aunque la `
  + "categoría ya no salga para apuntar. Tu hoja no se toca.";

/** Mensaje claro de fila «Otro» al crear categoría en modo hoja. */
export function sheetRowMessage(input: {
  categoryName: string; group: string; kindLabel: string;
  sheetRow: number | null | undefined; warning?: string | null;
}): string {
  const base = input.sheetRow
    ? `Categoría creada: usa la fila ${input.sheetRow} («Otro» de ${input.group} / ${input.kindLabel}) de tu hoja, y sus apuntes irán a esa fila.`
    : `Categoría creada solo en la app: en tu hoja no quedaba una fila «Otro» libre de ${input.group} / ${input.kindLabel}, así que sus apuntes no irán a la hoja hasta que le asignes una fila en Categorías.`;
  return input.warning ? `${base} ${input.warning}` : base;
}

/** Archivada (servidor 1.0.1) o borrada (tolerancia vieja): cuenta
 *  en los totales históricos, pero no se apunta en ella. */
export const isArchivedCategory = (
  c: Pick<Category, "archived" | "deleted">,
): boolean => c.archived === true || c.deleted === true;

/**
 * Dinero que ya tenía la fila «Otro» libre, según el aviso del
 * servidor 1.0.1 al crear/asignar sin herencia explícita («la fila
 * «Otro» libre … ya tiene 123.45 este año y no se hereda en
 * silencio»). Devuelve céntimos con signo, o null si el aviso no
 * habla de dinero heredable. Con esto el cliente ofrece «quedármelo»
 * y reintenta con inheritExistingMoney: true.
 */
export function inheritedMoneyFromWarning(
  warning: string | null | undefined,
): number | null {
  if (!warning) return null;
  const m = /ya tiene (-?\d+(?:\.\d{1,2})?) este año/.exec(warning);
  if (!m || !/no se hereda/.test(warning)) return null;
  const cents = Math.round(Number(m[1]) * 100);
  return cents !== 0 ? cents : null;
}

// ---------- Año nuevo: pestaña que falta ----------
export function knownSheetYears(data: Dashboard | null | undefined): number[] {
  if (!data) return [];
  const years = [
    ...(data.availableYears ?? []),
    ...(data.sheet?.availableYears ?? []),
    ...(data.sheet?.years ?? []),
  ].filter((y) => Number.isInteger(y));
  return [...new Set(years)].sort((a, b) => a - b);
}

/**
 * Año cuya pestaña falta, o null. Explícito del servidor manda; si
 * manda los años disponibles y falta el siguiente (o el año que se
 * está mirando), ese; un aviso que nombre la pestaña/año también.
 */
export function missingSheetYear(
  data: Dashboard | null | undefined, now = new Date(),
): number | null {
  if (!data || data.mode !== "sheet") return null;
  // Servidor 1.0.1: sheetError con el año y si se puede crear.
  if (data.sheetError
    && (data.sheetError.code === "sheet_year_missing"
      || data.sheetError.canCreateYearTab)) {
    return data.sheetError.year;
  }
  const explicit = data.missingYearTab ?? data.sheet?.missingYear
    ?? data.sheet?.missingYearTab;
  if (typeof explicit === "number" && explicit > 2000) return explicit;
  if (explicit === true) return data.sheet?.nextYear ?? now.getFullYear() + 1;
  const years = knownSheetYears(data);
  if (years.length > 0) {
    if (!years.includes(data.year)) return data.year;
    const next = now.getFullYear() + 1;
    // Aviso de año nuevo: desde diciembre, o si ya es ese año.
    if (!years.includes(next) && now.getMonth() >= 11) return next;
    if (!years.includes(now.getFullYear())) return now.getFullYear();
    return null;
  }
  for (const w of data.warnings ?? []) {
    const m = /(?:pestaña|tab)[^0-9]*(\d{4})/i.exec(w)
      ?? /(\d{4})[^.]*pestaña/i.exec(w);
    if (m) return Number(m[1]);
    if (/pestaña.*(falta|no existe|nueva)|falta.*pestaña/i.test(w)) {
      return now.getFullYear() + 1;
    }
  }
  return null;
}

/** ¿El error del panel es «falta la pestaña de ese año»? */
export function isMissingYearTabError(message: string): number | null {
  if (!/pestaña|tab/i.test(message)) return null;
  const m = /(\d{4})/.exec(message);
  if (m && /falta|no existe|no está|crear|missing/i.test(message)) {
    return Number(m[1]);
  }
  return /falta|no existe|missing/i.test(message)
    ? new Date().getFullYear() + 1 : null;
}

// ---------- Gráficas ----------
export type IncomeExpenseBar = {
  month: number; incomeCents: number; incomeXCents: number;
  incomeTotalCents: number; expenseCents: number;
  /** Fracciones con signo sobre la escala (negativo = bajo el eje). */
  incomeFrac: number; expenseFrac: number;
};
export function incomeExpenseBars(months: MonthData[]): {
  bars: IncomeExpenseBar[]; maxAbsCents: number;
} {
  const maxAbsCents = Math.max(1, ...months.flatMap((m) => [
    Math.abs(m.incomeCents + m.incomeXCents), Math.abs(m.expenseCents),
  ]));
  return {
    maxAbsCents,
    bars: months.map((m) => {
      const incomeTotalCents = m.incomeCents + m.incomeXCents;
      return {
        month: m.month, incomeCents: m.incomeCents,
        incomeXCents: m.incomeXCents, incomeTotalCents,
        expenseCents: m.expenseCents,
        incomeFrac: incomeTotalCents / maxAbsCents,
        expenseFrac: m.expenseCents / maxAbsCents,
      };
    }),
  };
}

export type DonutGroup = { name: string; total: number; color: string };
/**
 * Donut por grupo con devoluciones: el neto de cada grupo manda.
 * Grupos en positivo dibujan el donut; grupos en negativo (más
 * devoluciones que gasto) NO se esconden ni rompen el donut: salen
 * aparte en verde con +. El centro enseña el neto total.
 */
export function donutGroups(categories: Category[]): {
  positive: DonutGroup[]; negative: DonutGroup[];
  positiveTotal: number; netTotal: number;
} {
  const groups = new Map<string, DonutGroup>();
  for (const c of categories) {
    if (c.kind !== "expense" || c.annualCents === 0) continue;
    const g = groups.get(c.group) ?? { name: c.group, total: 0, color: c.color };
    g.total += c.annualCents;
    groups.set(c.group, g);
  }
  const all = [...groups.values()].filter((g) => g.total !== 0);
  const positive = all.filter((g) => g.total > 0)
    .sort((a, b) => b.total - a.total);
  const negative = all.filter((g) => g.total < 0)
    .sort((a, b) => a.total - b.total);
  return {
    positive, negative,
    positiveTotal: positive.reduce((s, g) => s + g.total, 0),
    netTotal: all.reduce((s, g) => s + g.total, 0),
  };
}

// ---------- Copia completa (exportación cliente) ----------
export function buildClientExport(input: {
  dashboards: Dashboard[]; entries: Entry[]; exportedAt?: string;
  serverBackup?: unknown; note?: string;
}): Record<string, unknown> {
  const years = [...new Set(input.dashboards.map((d) => d.year))]
    .sort((a, b) => a - b);
  const byId = new Map<number, Entry>();
  for (const d of input.dashboards) for (const e of d.entries) byId.set(e.id, e);
  for (const e of input.entries) byId.set(e.id, e);
  return {
    app: "Finanzas", exportVersion: "1.0.1",
    exportedAt: input.exportedAt ?? new Date().toISOString(),
    scope: "all-available-years-and-entries",
    years,
    note: input.note
      ?? "Copia hecha en el cliente con todos los años y apuntes que el servidor dejó leer. Si el servidor ofrece copia completa (exportFinanzas con allYears), va incluida en serverBackup.",
    dashboards: input.dashboards,
    entries: [...byId.values()].sort((a, b) => a.id - b.id),
    ...(input.serverBackup !== undefined
      ? { serverBackup: input.serverBackup } : {}),
  };
}

/** ¿La copia del servidor dice ser completa (todos los años)? */
export function serverBackupLooksComplete(backup: unknown): boolean {
  let obj: unknown = backup;
  if (typeof backup === "string") {
    try { obj = JSON.parse(backup) as unknown; } catch { return false; }
  }
  if (typeof obj !== "object" || obj === null) return false;
  const r = obj as Record<string, unknown>;
  if (r.allYears === true || r.scope === "all" || r.complete === true) return true;
  return Array.isArray(r.years) && Array.isArray(r.entries);
}

// ---------- Registro: invitación / correo verificado ----------
export function registrationErrorMessage(
  code: string, serverMessage: string,
): string {
  const msg = serverMessage || "";
  if (code === "registration_invite_required"
    || code === "invite_required" || code === "registration_closed"
    || code === "invite_only" || /invitaci/i.test(msg)) {
    return "Ahora mismo solo se puede crear cuenta con un código de "
      + "invitación de alguien que ya esté dentro. Pide el código, "
      + "escríbelo en «Código de invitación» y vuelve a intentarlo. "
      + "(La primera cuenta de todas no necesita código.)";
  }
  if (code === "invalid_invite" || code === "invite_invalid") {
    return "Ese código de invitación no vale o ha caducado. Pide uno nuevo a quien te invitó.";
  }
  if (code === "email_not_verified" || code === "needs_email_verification") {
    return "Falta confirmar tu correo: te hemos mandado un código de 6 números. Escríbelo para terminar.";
  }
  return msg || "No se ha podido crear la cuenta. Vuelve a intentarlo.";
}

// ---------- Caducidad absoluta de sesión ----------
/** ms / s / ISO -> ms desde epoch, o null si no se entiende. */
export function parseSessionExpiry(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    // Segundos (10 dígitos) o milisegundos (13).
    return value < 10_000_000_000 ? Math.round(value * 1000) : Math.round(value);
  }
  if (typeof value === "string" && value.trim()) {
    const asNumber = Number(value);
    if (Number.isFinite(asNumber) && asNumber > 0) return parseSessionExpiry(asNumber);
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** Saca la caducidad absoluta de una respuesta de auth/me, si viene. */
export function readSessionExpiry(res: unknown): number | null {
  if (typeof res !== "object" || res === null) return null;
  const r = res as Record<string, unknown>;
  const session = typeof r.session === "object" && r.session !== null
    ? r.session as Record<string, unknown> : null;
  return parseSessionExpiry(r.sessionExpiresAt)
    ?? parseSessionExpiry(r.session_expires_at)
    ?? parseSessionExpiry(session?.expiresAt)
    ?? parseSessionExpiry(session?.absoluteExpiresAt)
    ?? parseSessionExpiry(r.absoluteExpiresAt)
    ?? parseSessionExpiry(r.expiresAt);
}

/** Max-Age de la cookie espejo: nunca más allá de la caducidad. */
export function sessionCookieMaxAge(
  expiresAtMs: number | null, nowMs: number, ttlSeconds: number,
): number {
  if (!expiresAtMs) return ttlSeconds;
  const remaining = Math.floor((expiresAtMs - nowMs) / 1000);
  return Math.max(0, Math.min(ttlSeconds, remaining));
}
export const isSessionExpiredAt = (
  expiresAtMs: number | null, nowMs: number,
): boolean => expiresAtMs !== null && expiresAtMs <= nowMs;
