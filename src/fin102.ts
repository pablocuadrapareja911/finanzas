// Reglas de la 1.0.2 en funciones puras (tests en fin102.test.ts):
// validación antes de crear nada, vista previa del importe, límites
// en euros y en español, presupuestos, historial, metas, copias,
// invitaciones de un solo uso, hoja, herencia del hogar y Google.
import { fmtFor, parseAmount } from "./lib";
import { validateEntryAmount } from "./fin101";
import { tr, trServer, untranslate } from "./i18n";
import type {
  Category, Currency, Dashboard, Entry, FinKind, Goal,
  HouseholdMember,
} from "./types";

export const MAX_AMOUNT_CENTS = 100_000 * 100; // 100.000 €
export const LARGE_AMOUNT_CENTS = 10_000 * 100; // confirmación extra

const norm = (s: string): string => s.trim().toLowerCase()
  .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .replace(/\s+/g, " ");

// ---------- Importes: validar en cliente, en español ----------
export function amountLimitError(currency: Currency = "EUR"): string {
  return tr("Ese importe es demasiado grande: el máximo por apunte es {0}. Revisa si sobra un cero.", [fmtFor(currency)(MAX_AMOUNT_CENTS)]);
}

/** Texto tecleado -> céntimos o error en español (nunca inglés ni
 *  «céntimos»): se valida ANTES de llamar a crear/guardar nada. */
export function validateAmountText(
  text: string, kind: FinKind | string, currency: Currency = "EUR",
): { cents: number; error: string | null } {
  const cents = parseAmount(text);
  if (!Number.isFinite(cents)) {
    return { cents: NaN, error: tr("Ese importe no se entiende. Escríbelo como 12,50 o 1.500.") };
  }
  const base = validateEntryAmount(kind, cents);
  if (base) return { cents, error: base };
  if (Math.abs(cents) > MAX_AMOUNT_CENTS) {
    return { cents, error: amountLimitError(currency) };
  }
  return { cents, error: null };
}

export function validatePositiveAmountText(
  text: string, what: string, currency: Currency = "EUR",
): { cents: number; error: string | null } {
  const cents = parseAmount(text);
  if (!Number.isFinite(cents) || cents <= 0) {
    return { cents: NaN, error: tr("Pon {0} en positivo, por ejemplo 50 o 1.000.", [what]) };
  }
  if (cents > MAX_AMOUNT_CENTS) return { cents, error: amountLimitError(currency) };
  return { cents, error: null };
}

/** Vista previa en grande: «1,500» tecleado = «Vas a apuntar 1,50 €». */
export function amountPreviewText(
  text: string, currency: Currency = "EUR",
): string | null {
  const cents = parseAmount(text);
  if (!Number.isFinite(cents) || cents === 0) return null;
  const fmt = fmtFor(currency);
  return cents < 0
    ? tr("Vas a apuntar una devolución de {0}", [fmt(Math.abs(cents))])
    : tr("Vas a apuntar {0}", [fmt(cents)]);
}

export const needsLargeAmountConfirmation = (cents: number): boolean =>
  Number.isFinite(cents) && Math.abs(cents) >= LARGE_AMOUNT_CENTS;

export function largeAmountWarning(
  cents: number, currency: Currency = "EUR",
): string {
  return tr("Es un importe muy grande: {0}. ¿Seguro que no sobra un cero?", [fmtFor(currency)(Math.abs(cents))]);
}

/** Errores que vengan de fuera, en español y sin jerga: nada de
 *  inglés, nada de céntimos, nada de «servidor». */
export function friendlyErrorMessage(
  message: string | null | undefined, fallback: string,
  currency: Currency = "EUR",
): string {
  const msg = untranslate((message ?? "").trim());
  if (!msg) return fallback;
  if (/too large|exceed|maximum|max amount|amount.*limit|10000000|10,?000,?000 cents/i.test(msg)) {
    return amountLimitError(currency);
  }
  if (/invalid (amount|number)|amount (is )?required|must be (a )?number/i.test(msg)) {
    return tr("Ese importe no se entiende. Escríbelo como 12,50 o 1.500.");
  }
  if (/invite|invitation/i.test(msg) && /invalid|expired|not found|used/i.test(msg)) {
    return tr(INVALID_INVITE_MESSAGE);
  }
  if (/\bcents?\b|céntimos/i.test(msg)) {
    // Un límite en céntimos se reescribe en euros; el resto, genérico.
    const m = /(\d[\d.,]*)\s*(?:cents?|céntimos)/i.exec(msg);
    if (m) {
      const cents = Number(m[1]!.replace(/[.,]/g, ""));
      if (Number.isFinite(cents) && cents > 0) {
        return tr("Ese importe es demasiado grande: el máximo es {0}.", [fmtFor(currency)(cents)]);
      }
    }
    return fallback;
  }
  if (/unknown action|not found|internal|interno|error 5\d\d|failed|unauthorized|forbidden/i.test(msg)) {
    return fallback;
  }
  return trServer(msg
    .replace(/el servidor está despertando/gi, "la app está tardando en abrir")
    .replace(/el servidor gratuito puede tardar un poco en despertar/gi,
      "puede tardar un poco en abrir la primera vez")
    .replace(/en el servidor/gi, "en la app")
    .replace(/del servidor/gi, "de la app")
    .replace(/al servidor/gi, "a la app")
    .replace(/\bservidor\b/gi, "app"));
}

// ---------- Hogar e invitación ----------
export const INVALID_INVITE_MESSAGE = "Ese código no vale o ha caducado";
export const REGISTER_INVITE_EXPLANATION =
  "Si te han invitado, al crear la cuenta con ese código entras "
  + "directamente en el hogar de quien te invitó y veréis las mismas "
  + "finanzas, con el nivel que te haya dado («puede apuntar» o "
  + "«solo mirar»). El código es de un solo uso: si ya se usó o "
  + "caducó, pide uno nuevo.";
export const inviteLevelLabel = (level: "editor" | "viewer"): string =>
  level === "viewer" ? tr("Solo mirar") : tr("Puede apuntar");
export function inviteExplanation(level: "editor" | "viewer"): string {
  return level === "viewer"
    ? tr("Entrará en este hogar en «solo mirar»: verá las finanzas pero no podrá apuntar, borrar ni descargar copias. El código es de un solo uso y caduca: si se usa o pasa su fecha, habrá que crear otro.")
    : tr("Entrará en este hogar en «puede apuntar»: verá las finanzas, podrá apuntar y editar o deshacer sus apuntes. Exportar, conectar la hoja y cambiar categorías, presupuestos, metas o ajustes del hogar lo hace quien lo creó. El código es de un solo uso y caduca: si se usa o pasa su fecha, habrá que crear otro.");
}
export function householdDisplayName(
  data: Dashboard | null | undefined,
): string | null {
  const name = data?.householdName?.trim() || data?.name?.trim();
  return name ? name : null;
}

/** Quién hereda el hogar si sale el dueño: la primera persona que
 *  puede apuntar; si no hay, la primera que quede. */
export function heirCandidate(
  members: HouseholdMember[], ownerId?: number | string | null,
): HouseholdMember | null {
  const rest = members.filter((m) => !m.isOwner
    && (ownerId == null || String(m.id) !== String(ownerId)));
  return rest.find((m) => (m.level ?? "") === "editor"
    || m.canWrite === true
    || (m.level == null && m.accessLevel !== "read")) ?? rest[0] ?? null;
}
export function leaveOwnerWarning(input: {
  householdName: string; heir: HouseholdMember | null;
}): string {
  return input.heir
    ? tr("Eres quien creó «{0}». Si sales, {1} pasará a ser la persona dueña del hogar (podrá invitar, cambiar niveles y echar gente) y tú dejarás de ver estas finanzas. Las finanzas se quedan en el hogar.", [input.householdName, input.heir.name])
    : tr("Eres quien creó «{0}» y no queda nadie más: si sales, el hogar se quedará sin nadie y podrá borrarse con sus finanzas.", [input.householdName]);
}
export const REMEMBERED_LEVEL_EXPLANATION =
  "Tu nivel se recuerda en este hogar: si sales y vuelves a entrar con "
  + "una invitación nueva, entrarás con el nivel de esa invitación; "
  + "quien creó el hogar puede cambiarlo cuando quiera en esta lista.";

// ---------- Dueño del hogar: lo sensible es solo suyo ----------
// Decisión de Pablo (code review): «puede apuntar» apunta y edita
// sus apuntes; exportar, conectar la hoja, categorías,
// presupuestos, metas, ajustes del hogar, invitar y echar son de
// quien creó el hogar. Sin dato claro de dueño, cerrado (nunca se
// enseñan esos botones por si acaso): el servidor manda isOwner u
// ownerId en el panel.
export function isHouseholdOwner(
  data: Pick<Dashboard, "isOwner" | "ownerId" | "myRole"> | null | undefined,
  meId: number | string | null | undefined,
): boolean {
  if (!data) return false;
  if (data.isOwner === true) return true;
  if (data.ownerId !== null && data.ownerId !== undefined
      && meId !== null && meId !== undefined) {
    return String(data.ownerId) === String(meId);
  }
  return (data.myRole ?? "").trim().toLowerCase() === "owner";
}

/** ¿Se enseñan los números aunque la hoja esté pendiente de
 *  confirmar? Quien no puede confirmar (solo mirar y puede
 *  apuntar no dueño) sí los ve; el dueño confirma primero. */
export const showsNumbersWhileSheetPending = (
  needsConfirmation: boolean, isOwner: boolean,
): boolean => !needsConfirmation || !isOwner;

// ---------- Confirmación extra escribiendo una palabra ----------
/** Palabra que hay que escribir, en español canónico (viaja al
 *  servidor como confirmWord); en pantalla se enseña traducida y
 *  se acepta cualquiera de las dos formas, sin acentos ni caso. */
export const CONFIRM_WORDS = {
  export: "EXPORTAR", restore: "RESTAURAR", delete: "BORRAR",
} as const;
export function confirmWordMatches(
  input: string, words: string | string[],
): boolean {
  const clean = (v: string) => norm(v).replace(/\s+/g, "");
  const typed = clean(input);
  if (!typed) return false;
  return (Array.isArray(words) ? words : [words])
    .some((w) => clean(w) === typed);
}

// ---------- Apuntes por mes / categoría (Meses y Categorías) ----------
export const entriesForMonth = (
  entries: Entry[], year: number, month: number,
): Entry[] => entries.filter((e) =>
  e.date.startsWith(`${year}-${String(month).padStart(2, "0")}-`));
export const entriesForCategory = (
  entries: Entry[], categoryId: number,
): Entry[] => entries.filter((e) => e.categoryId === categoryId);

// ---------- Trampa de foco en modales ----------
/** Siguiente índice al pulsar Tab dentro de un modal: circula
 *  entre los enfocables; -1 si no hay ninguno. */
export function nextFocusIndex(
  current: number, count: number, shift: boolean,
): number {
  if (count <= 0) return -1;
  if (current < 0) return shift ? count - 1 : 0;
  return shift
    ? (current - 1 + count) % count
    : (current + 1) % count;
}

// ---------- Copias: solo el dueño exporta; sin copia fabricada ----------
export const canExportBackup = (isOwner: boolean): boolean => isOwner;
export const VIEWER_NO_EXPORT_MESSAGE =
  "Solo quien creó el hogar puede descargar copias de sus "
  + "finanzas. Pídele la copia a esa persona.";
/** Si la copia de la app se bloquea (p. ej. solo mirar), NO se hace
 *  una copia de reserva en el móvil: eso sería saltarse el bloqueo. */
export function exportFailureMessage(
  error: { status?: number; code?: string; message?: string } | null,
  isOwner: boolean,
): string {
  if (!isOwner) return tr(VIEWER_NO_EXPORT_MESSAGE);
  if (error && (error.status === 403 || /solo mirar|viewer|view only|kun se|bare se|forbidden|sin permiso/i.test(error.message ?? ""))) {
    return tr(VIEWER_NO_EXPORT_MESSAGE);
  }
  return friendlyErrorMessage(error?.message,
    tr("No se ha podido descargar la copia. Vuelve a intentarlo en un momento."));
}
/** Nunca decir «completa» si salió incompleta. */
export function backupDownloadMessage(complete: boolean): string {
  return complete
    ? tr("Copia completa descargada ✓ (todos los años y apuntes)")
    : tr("Copia descargada, pero puede estar incompleta: no incluye seguro todos los años y apuntes. Guárdala igualmente y vuelve a intentarlo más tarde para tenerla completa.");
}
export function parseBackupFile(text: string): {
  ok: boolean; backup: unknown; error: string | null; complete: boolean;
} {
  if (text.length > 10 * 1024 * 1024) {
    return { ok: false, backup: null, complete: false,
      error: tr("Esa copia pesa más de 10 MB y no la puedo restaurar. Elige la copia descargada de la app.") };
  }
  let parsed: unknown;
  try { parsed = JSON.parse(text) as unknown; } catch {
    return { ok: false, backup: null, complete: false,
      error: tr("Ese archivo no es una copia de MoneyFlow (no se ha podido leer). Elige el archivo de copia que descargaste de la app.") };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { ok: false, backup: null, complete: false,
      error: tr("Ese archivo no parece una copia de MoneyFlow. Elige el archivo de copia que descargaste de la app.") };
  }
  const r = parsed as Record<string, unknown>;
  const looks = r.app === "MoneyFlow" || r.app === "Finanzas" || Array.isArray(r.entries)
    || Array.isArray(r.categories) || Array.isArray(r.dashboards)
    || "serverBackup" in r || Array.isArray(r.years);
  if (!looks) {
    return { ok: false, backup: null, complete: false,
      error: tr("Ese archivo no parece una copia de MoneyFlow. Elige el archivo de copia que descargaste de la app.") };
  }
  return { ok: true, backup: parsed, error: null,
    complete: r.complete === true };
}
export const RESTORE_BACKUP_WARNING =
  "Al restaurar, las finanzas de este hogar se sustituirán por las de "
  + "la copia. Lo que hayas apuntado después de hacer esa copia se "
  + "perderá. Si dudas, descarga antes una copia de cómo está ahora.";

// ---------- Bienvenida desde cero ----------
export const SIMPLE_TEMPLATE_NAMES = [
  "Comida", "Salir a comer", "Salario", "Casa", "Transporte", "Ocio",
] as const;
export const isFreshStart = (data: Dashboard): boolean => {
  // Con hoja conectada nunca es «desde cero»: sus totales ya cuentan
  // aunque aún no haya apuntes hechos desde la app (caso Pablo 1.0.5).
  if (data.mode === "sheet" || data.sheet?.connected) return false;
  const s = data.summary;
  const hasMoney = [s?.incomeCents, s?.incomeXCents, s?.expenseCents,
    s?.savingsCents, s?.leisureSpentCents].some((n) => (n ?? 0) !== 0)
    || (data.months ?? []).some((m) => m.incomeCents !== 0
      || m.incomeXCents !== 0 || m.expenseCents !== 0);
  return data.entries.length === 0 && !hasMoney
    && data.categories.every((c) => c.annualCents === 0
      && c.monthsCents.every((n) => n === 0));
};
export function searchCategories(
  categories: Category[], query: string,
): Category[] {
  const q = norm(query);
  const usable = categories.filter((c) => c.archived !== true && c.deleted !== true);
  if (!q) return usable;
  return usable.filter((c) => norm(c.name).includes(q)
    || norm(c.group).includes(q));
}
/** Accesos rápidos útiles desde el primer día (Comida, Salir a
 *  comer, Salario si existen), y luego lo más usado. */
export function quickCategories(categories: Category[], max = 8): Category[] {
  const usable = categories.filter((c) => c.archived !== true && c.deleted !== true);
  const picked: Category[] = [];
  for (const wanted of ["comida", "salir a comer", "salario", "nomina"]) {
    const found = usable.find((c) => norm(c.name) === wanted
      || norm(c.name).startsWith(wanted));
    if (found && !picked.includes(found)) picked.push(found);
  }
  const byUse = [...usable].sort((a, b) =>
    Math.abs(b.annualCents) - Math.abs(a.annualCents));
  for (const c of byUse) {
    if (picked.length >= max) break;
    if (!picked.includes(c)) picked.push(c);
  }
  return picked.slice(0, max);
}
export const WELCOME_TEXT =
  "Empiezas desde cero con una plantilla sencilla (Comida, Salir a "
  + "comer, Salario y unas pocas más). Apunta tu primer gasto o tu "
  + "salario tocando una categoría; puedes crear las tuyas y poner "
  + "presupuestos cuando quieras. Si tienes tu hoja de Google, "
  + "puedes conectarla en Ajustes.";

// ---------- Ahorrado y metas, sin doble conteo ----------
export const SAVINGS_EXPLANATION =
  "«Ahorrado» es lo que te queda: ingresos menos gastos de este año. "
  + "No es una cuenta aparte ni se suma otra vez en ningún sitio.";
export const GOALS_EXPLANATION =
  "Las metas son un apartado visual de ese ahorro: marcar dinero en "
  + "una meta no lo gasta ni lo resta otra vez de «Ahorrado». Sirve "
  + "para ver cuánto llevas guardado para cada cosa.";
export const isGoalAchieved = (g: Pick<Goal, "savedCents" | "targetCents">): boolean =>
  g.targetCents > 0 && g.savedCents >= g.targetCents;
export function validateGoalDraft(input: {
  name: string; targetText: string; currency?: Currency;
}): { cents: number; error: string | null } {
  if (!input.name.trim()) return { cents: NaN, error: tr("Pon un nombre a la meta, por ejemplo «Viaje». No se ha creado nada todavía.") };
  const v = validatePositiveAmountText(input.targetText,
    tr("el objetivo de la meta"), input.currency);
  return v.error
    ? { cents: v.cents, error: tr("{0} No se ha creado nada todavía.", [v.error]) }
    : v;
}
/** Importe libre para sumar/restar en una meta (con signo según botón). */
export function validateGoalMoveText(
  text: string, direction: "add" | "subtract", goal: Goal,
  currency: Currency = "EUR",
): { addCents: number; error: string | null } {
  const v = validatePositiveAmountText(text, tr("un importe"), currency);
  if (v.error) return { addCents: NaN, error: v.error };
  if (direction === "subtract" && v.cents > goal.savedCents) {
    return { addCents: NaN,
      error: tr("No puedes quitar más de lo que lleva la meta ({0}).", [fmtFor(currency)(goal.savedCents)]) };
  }
  return { addCents: direction === "add" ? v.cents : -v.cents, error: null };
}

// ---------- Presupuestos ----------
export function budgetWarningOnEntry(input: {
  category: Category; cents: number; monthIndex: number;
  currency?: Currency;
}): string | null {
  const { category, cents, monthIndex } = input;
  if (category.kind !== "expense" || category.budgetCents === null
    || cents <= 0) return null;
  const fmt = fmtFor(input.currency ?? "EUR");
  const spent = category.monthsCents[monthIndex] ?? 0;
  const after = spent + cents;
  if (after <= category.budgetCents) return null;
  return spent > category.budgetCents
    ? tr("⚠️ «{0}» ya iba por encima de su presupuesto de {1} este mes ({2}); con este apunte iría a {3}.", [category.name, fmt(category.budgetCents), fmt(spent), fmt(after)])
    : tr("⚠️ Con este apunte te pasas del presupuesto de «{0}»: {1} de {2} este mes (te pasarías por {3}).", [category.name, fmt(after), fmt(category.budgetCents), fmt(after - category.budgetCents)]);
}
export type BudgetSummaryRow = {
  category: Category; spentCents: number; budgetCents: number;
  leftCents: number; over: boolean;
};
export function budgetsSummary(
  categories: Category[], monthIndex: number,
): BudgetSummaryRow[] {
  return categories
    .filter((c) => c.budgetCents !== null && c.archived !== true
      && c.deleted !== true)
    .map((c) => {
      const spent = c.monthsCents[monthIndex] ?? 0;
      return { category: c, spentCents: spent,
        budgetCents: c.budgetCents!, leftCents: c.budgetCents! - spent,
        over: spent > c.budgetCents! };
    })
    .sort((a, b) => Number(b.over) - Number(a.over)
      || a.leftCents - b.leftCents);
}

// ---------- Categorías: duplicada, grupo según tipo, validar antes ----------
export const GROUP_FOR_KIND: Record<FinKind, string> = {
  income: "Ingresos", income_x: "Ingresos X", saving: "Ahorros",
  expense: "Vida diaria",
};
const EXPENSE_GROUPS = new Set(["Casa", "Transporte", "Salud",
  "Vida diaria", "Ocio", "Personal y Familiar", "Donación", "Otros"]);
/** Al crear, el grupo sigue al tipo (un ingreso no nace en «Ocio»). */
export function groupForKind(kind: FinKind, current?: string): string {
  if (kind === "expense") {
    return current && EXPENSE_GROUPS.has(current) ? current : "Vida diaria";
  }
  return GROUP_FOR_KIND[kind];
}
export function findDuplicateCategory(
  categories: Category[], name: string, editingId?: number | null,
): Category | null {
  const wanted = norm(name);
  if (!wanted) return null;
  return categories.find((c) => c.id !== editingId
    && norm(c.name) === wanted) ?? null;
}
export function duplicateCategoryWarning(c: Category): string {
  return c.archived === true || c.deleted === true
    ? tr("Ya tienes una categoría archivada llamada «{0}». Recupérala desde «Categorías archivadas» para conservar su presupuesto e histórico, en vez de crear otra igual.", [c.name])
    : tr("Ya tienes una categoría llamada «{0}». Si creas otra igual, los apuntes quedarán repartidos entre las dos y costará saber cuánto llevas.", [c.name]);
}
/** Todo validado antes de crear nada: si algo está a medias, error y
 *  ninguna llamada de creación (caso «categoría a medias»). */
export function validateCategoryDraft(input: {
  name: string; kind: FinKind; group: string; budgetText: string;
  categories: Category[]; editingId?: number | null;
  currency?: Currency; allowDuplicate?: boolean;
}): { error: string | null; budgetCents: number | null;
  group: string; duplicate: Category | null } {
  const group = groupForKind(input.kind, input.group);
  if (!input.name.trim()) {
    return { error: tr("Pon un nombre a la categoría. No se ha creado nada todavía."),
      budgetCents: null, group, duplicate: null };
  }
  const duplicate = findDuplicateCategory(
    input.categories, input.name, input.editingId);
  if (duplicate && !input.allowDuplicate) {
    return { error: duplicateCategoryWarning(duplicate),
      budgetCents: null, group, duplicate };
  }
  let budgetCents: number | null = null;
  if (input.budgetText.trim()) {
    const v = validatePositiveAmountText(input.budgetText,
      tr("el presupuesto al mes"), input.currency);
    // Presupuesto 0 vale (no gastar nada); validatePositive lo caza.
    const raw = parseAmount(input.budgetText);
    if (raw === 0) budgetCents = 0;
    else if (v.error) {
      return { error: tr("{0} No se ha creado nada todavía.", [v.error]),
        budgetCents: null, group, duplicate };
    } else budgetCents = v.cents;
  }
  return { error: null, budgetCents, group, duplicate };
}

// ---------- Fecha de otro año ----------
export function otherYearWarning(
  date: string, dashboardYear: number,
): string | null {
  const m = /^(\d{4})-\d{2}-\d{2}$/.exec(date.trim());
  if (!m) return null;
  const year = Number(m[1]);
  if (year === dashboardYear) return null;
  return tr("⚠️ La fecha es de {0} y estás mirando {1}: el apunte se guardará en {2} y no lo verás en las cifras de {3}.", [year, dashboardYear, year, dashboardYear]);
}

// ---------- Historial ----------
export function entryAuthorLabel(
  entry: Pick<Entry, "createdByName" | "authorName" | "createdBy">,
  meId?: number | string | null,
): string | null {
  const name = entry.createdByName?.trim() || entry.authorName?.trim();
  if (name) {
    return meId != null && entry.createdBy != null
      && String(entry.createdBy) === String(meId)
      ? tr("Apuntado por ti") : tr("Apuntado por {0}", [name]);
  }
  if (meId != null && entry.createdBy != null
    && String(entry.createdBy) === String(meId)) return tr("Apuntado por ti");
  return null;
}
export function searchEntries(entries: Entry[], query: string): Entry[] {
  const q = norm(query);
  if (!q) return entries;
  return entries.filter((e) => norm([
    e.categoryName ?? "", e.note ?? "", e.date,
    e.createdByName ?? e.authorName ?? "",
  ].join(" ")).includes(q));
}

// ---------- Hoja de Google: avisos al conectar/desconectar ----------
/** Nombre del otro hogar donde ya está tu hoja (servidor 1.0.2:
 *  sheet.connectedElsewhere.householdName; tolerancia con el campo
 *  plano de antes). Sin esto el aviso de mover la hoja no salía. */
export function sheetOtherHouseholdName(sheet: {
  otherHouseholdName?: string | null;
  previousHouseholdName?: string | null;
  connectedElsewhere?: { householdName?: string | null } | null;
} | null | undefined): string | null {
  return sheet?.connectedElsewhere?.householdName
    ?? sheet?.otherHouseholdName
    ?? sheet?.previousHouseholdName ?? null;
}
export function connectSheetWarning102(input: {
  otherHouseholdName?: string | null; pendingCancelled?: boolean;
} = {}): string {
  let text = tr("Al conectar tu hoja, la app pasará a enseñar los números de la hoja. Lo apuntado sin hoja dejará de verse mientras esté conectada: no se mezcla ni se borra, vuelve si desconectas.");
  if (input.otherHouseholdName) {
    text += tr(" Ojo: esa hoja ya estaba conectada en el hogar «{0}»; al conectarla aquí dejará de estarlo allí.", [input.otherHouseholdName]);
  }
  if (input.pendingCancelled) {
    text += tr(" La conexión que estaba a medias (código sin escribir) se cancelará.");
  }
  return tr("{0} ¿Conectamos?", [text]);
}
export function disconnectSheetWarning102(input: {
  pendingCancelled?: boolean;
} = {}): string {
  let text = tr("Al desconectar, dejarás de ver los números de tu hoja en la app y volverás a ver lo apuntado sin hoja. No se mezclan: lo de la hoja se queda en tu hoja.");
  if (input.pendingCancelled) {
    text += tr(" La conexión que estaba a medias (código sin escribir) se cancelará.");
  }
  return tr("{0} ¿Desconectamos?", [text]);
}
export function sheetResultMessage(res: unknown, fallback: string): string {
  if (typeof res !== "object" || res === null) return fallback;
  const r = res as Record<string, unknown>;
  let text = typeof r.message === "string" && r.message
    ? friendlyErrorMessage(r.message, fallback) : fallback;
  const other = typeof r.previousHouseholdName === "string"
    ? r.previousHouseholdName
    : typeof r.otherHouseholdName === "string" ? r.otherHouseholdName : null;
  if (other && !text.includes(other)) {
    text += tr(" Esa hoja estaba en el hogar «{0}» y ya no está conectada allí.", [other]);
  }
  if ((r.pendingCancelled === true || r.cancelledPending === true)
    && !/a medias|half-finished|halvferdig/i.test(text)) {
    text += tr(" La conexión que estaba a medias se ha cancelado.");
  }
  return text;
}

// ---------- Moneda y personalización ----------
export const CURRENCY_HOUSEHOLD_WARNING =
  "La moneda es del hogar entero: la ve igual todo el mundo. "
  + "Cambiarla NO convierte los importes (100 € seguirán siendo 100, "
  + "solo cambiará el símbolo), así que cámbiala solo si tus números "
  + "ya están en esa moneda.";
export const SETTINGS_SCOPE_TEXT =
  "La moneda y el porcentaje de ocio son del hogar (los ve igual todo "
  + "el mundo); las secciones visibles son solo para ti en tu cuenta.";

// ---------- Entrar con Google (GIS) ----------
export type GoogleConfig = {
  enabled: boolean; clientId: string | null;
};
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const strOrNull = (v: unknown): string | null =>
  typeof v === "string" && v.trim() ? v.trim() : null;
/** Lee si el servidor activa Google y el client id público (de la
 *  respuesta o de la constante de build). Sin las dos cosas, no hay
 *  botón: nunca un botón simulado que no funcione. */
export function readGoogleConfig(
  res: unknown, buildClientId?: string | null,
): GoogleConfig {
  const root = isRecord(res) ? res : {};
  const nested = [root, root.auth, root.google, root.config]
    .filter(isRecord);
  const enabled = nested.some((r) => r.googleLogin === true
    || r.google_login === true);
  const clientId = nested.map((r) => strOrNull(r.googleClientId)
    ?? strOrNull(r.google_client_id) ?? strOrNull(r.clientId))
    .find((v) => v !== null) ?? strOrNull(buildClientId);
  return { enabled, clientId: clientId ?? null };
}
export const GOOGLE_CONFIG_CACHE_KEY = "finanzas-google-config";
/** 1.0.4: pinta Entrar con Google al instante con lo último sabido
 * (o el client id público compilado, ya verificado activado) y
 * confirma /health por detrás sin esperar a que Render despierte. */
export function initialGoogleConfig(
  cachedRaw: string | null | undefined, buildClientId?: string | null,
): GoogleConfig | null {
  try {
    if (cachedRaw) {
      const c = JSON.parse(cachedRaw) as GoogleConfig;
      if (typeof c.enabled === "boolean") {
        return { enabled: c.enabled, clientId: c.clientId ?? strOrNull(buildClientId) };
      }
    }
  } catch { /* caché mala: se usa el compilado */ }
  const id = strOrNull(buildClientId);
  return id ? { enabled: true, clientId: id } : null;
}
export function shouldShowGoogleButton(input: {
  config: GoogleConfig | null; isNative: boolean;
}): boolean {
  // 1.0.3: el botón se ve en web Y en la APK. En web entra directo
  // con GIS; en Android abre la web oficial en el navegador del
  // sistema y vuelve a la app con un código de un solo uso. Solo se
  // oculta si Google no está activado de verdad en el servidor.
  return input.config?.enabled === true
    && Boolean(input.config.clientId);
}

/** Web oficial donde Google sí funciona (origen registrado). */
export const GOOGLE_APP_WEB_URL =
  "https://pablocuadrapareja911.github.io/finanzas/";

/** URL que abre la APK en el navegador del sistema. Los datos van
 *  en el fragmento (#): no viajan a ningún servidor ni quedan en
 *  registros; la web los lee y devuelve un código de un solo uso. */
export function googleAppWebUrl(input: {
  state: string; challenge: string; inviteCode?: string;
}): string {
  const params = new URLSearchParams({
    googleApp: "1", state: input.state, challenge: input.challenge,
  });
  const invite = (input.inviteCode ?? "").trim().toUpperCase();
  if (invite) params.set("invite", invite);
  return `${GOOGLE_APP_WEB_URL}#${params.toString()}`;
}

export type GoogleAppRequest = {
  state: string; challenge: string; inviteCode: string;
};

/** Lee la petición de la APK en el fragmento de la web oficial. */
export function googleAppRequestFromHash(
  hash: string,
): GoogleAppRequest | null {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  if (params.get("googleApp") !== "1") return null;
  const state = params.get("state")?.trim() ?? "";
  const challenge = params.get("challenge")?.trim() ?? "";
  if (!state || !/^[a-f0-9]{64}$/.test(challenge)) return null;
  return {
    state, challenge,
    inviteCode: (params.get("invite") ?? "").trim().toUpperCase(),
  };
}

/** Enlace de vuelta a la APK con el código de un solo uso. */
export function googleAppReturnUrl(code: string, state: string): string {
  const params = new URLSearchParams({ code, state });
  return `finanzas://google-auth?${params.toString()}`;
}
export function googleLoginArgs(
  idToken: string, inviteCode?: string,
): { idToken: string; inviteCode?: string } {
  const code = (inviteCode ?? "").trim().toUpperCase();
  return code ? { idToken, inviteCode: code } : { idToken };
}
export function googleErrorMessage(
  message: string | null | undefined, code = "",
): string {
  if (code === "invalid_invite" || /invite|invitation|invitasjon/i.test(message ?? "")) {
    return tr("{0}. Pide uno nuevo a quien te invitó y vuelve a intentarlo con Google.", [tr(INVALID_INVITE_MESSAGE)]);
  }
  return friendlyErrorMessage(message,
    tr("No se ha podido entrar con Google. Vuelve a intentarlo o entra con tu correo y contraseña."));
}
export const GOOGLE_NOT_CONFIGURED_NOTE =
  "«Entrar con Google» solo aparece cuando está activado de verdad "
  + "(hace falta el client id web público de Google y que la app lo "
  + "tenga activado); si no lo ves, entra con tu correo.";

/**
 * Avisos de hoja en llano (Rocío, 2026-12-31): una suma que no
 * cuadra en su hoja salía como pared técnica («detalle»,
 * «subtotal», diferencias) y no se entendía. Regla general para
 * cualquier hoja: arriba UN aviso corto y llano, y las cifras
 * técnicas solo dentro de «Ver detalle» plegado.
 */
export const PLAIN_SUM_WARNING =
  "Tu hoja tiene una suma que no cuadra; en Inicio ves los "
  + "números de tu resumen, que son los buenos. "
  + "No tienes que hacer nada.";
export function isTechnicalSheetWarning(w: string): boolean {
  return /no cuadra|no cuadran|subtotal|detalle que la rodea|columna anual|total mensual|fuera de la plantilla|celdas de importe|importes ambiguos|etiqueta no encaja/i
    .test(w);
}
export function groupSheetWarnings(warnings: string[]): {
  plain: boolean; detail: string[]; rest: string[];
} {
  const detail = warnings.filter(isTechnicalSheetWarning);
  return {
    plain: detail.length > 0,
    detail,
    rest: warnings.filter((w) => !isTechnicalSheetWarning(w)),
  };
}

// ---------- 1.0.19: guardar sin duplicar ni saltar avisos ----------

/**
 * C2: confirmar un aviso exige un toque distinto tras verlo. Un
 * doble toque o un Enter repetido en menos de 800 ms no confirma:
 * la persona tiene que ver el aviso y tocar otra vez.
 */
export const WARNING_CONFIRM_MIN_MS = 800;
export function warningConfirmReady(
  shownAt: number | null, nowMs: number,
): boolean {
  return shownAt !== null && nowMs - shownAt >= WARNING_CONFIRM_MIN_MS;
}

export interface IdempotencyStore {
  get(key: string): string | null;
  set(key: string, value: string | null): void;
}

const IDEM_PREFIX = "finanzas-idem:";
export const IDEMPOTENCY_TTL_MS = 10 * 60_000;

/**
 * C1: la clave de idempotencia de un apunte es estable ante
 * reintento. Si guardar falló (o la hoja se cerró y se reabre con
 * los mismos datos), se reutiliza la misma clave durante 10
 * minutos y el servidor no duplica. Al guardar bien se limpia, así
 * apuntar lo mismo otra vez a propósito sí crea otro apunte.
 */
export function stableIdempotencyKey(
  store: IdempotencyStore,
  fingerprint: string,
  nowMs: number,
  makeKey: () => string,
): string {
  const storageKey = IDEM_PREFIX + fingerprint;
  try {
    const raw = store.get(storageKey);
    if (raw) {
      const parsed = JSON.parse(raw) as { key?: unknown; at?: unknown };
      if (typeof parsed.key === "string" && parsed.key
        && typeof parsed.at === "number"
        && nowMs - parsed.at < IDEMPOTENCY_TTL_MS) {
        return parsed.key;
      }
    }
  } catch { /* almacenamiento raro: clave nueva */ }
  const key = makeKey();
  try {
    store.set(storageKey, JSON.stringify({ key, at: nowMs }));
  } catch { /* sin almacenamiento: vale para este intento */ }
  return key;
}

export function clearStableIdempotencyKey(
  store: IdempotencyStore, fingerprint: string,
): void {
  try { store.set(IDEM_PREFIX + fingerprint, null); } catch { /* nada */ }
}
