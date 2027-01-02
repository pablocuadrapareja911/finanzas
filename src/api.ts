// Cliente del servidor propio de «MoneyFlow».
//
// Antes esto era el cliente de acciones de Muse (@hatch/space-sdk).
// Ahora es un fetch normal: POST {action, args} a SERVER_URL, con el
// token de sesión guardado en localStorage inyectado en args como
// `sessionToken` (y también como cabecera Authorization: Bearer, por
// si el servidor prefiere leerlo de ahí; las dos formas llevan el
// mismo token).
//
// SERVER_URL se fija al compilar (build-client.mjs, variable de
// entorno SERVER_URL) y por defecto es el Render de producción.

import type { Category, CountMode, Dashboard, FinKind, FinSettings, Goal, SheetStatus, Tab } from "./types";
import { STARTUP_CACHE_KEY } from "./startup-cache";
import {
  friendlyErrorMessage, isSessionExpiredAt, readSessionExpiry,
  sessionCookieMaxAge,
} from "./api-helpers";
import type { AccessLevel } from "./types";
import { getLang, tr } from "./i18n";

declare const __SERVER_URL__: string | undefined;
declare const __APP_VERSION__: string | undefined;
declare const __GOOGLE_CLIENT_ID__: string | undefined;
/** Client id web PÚBLICO de Google (no es secreto), fijado al
 *  compilar con GOOGLE_CLIENT_ID; puede venir también del servidor. */
export const GOOGLE_CLIENT_ID: string =
  typeof __GOOGLE_CLIENT_ID__ === "string" ? __GOOGLE_CLIENT_ID__.trim() : "";

export const SERVER_URL: string =
  typeof __SERVER_URL__ === "string" && __SERVER_URL__
    ? __SERVER_URL__
    : "https://finanzas-server-axfi.onrender.com/actions";

export const APP_VERSION: string =
  // 1.0.7: token solo por cabecera, errores por allowlist.
  typeof __APP_VERSION__ === "string" && __APP_VERSION__ ? __APP_VERSION__ : "1.0.13";

/** Origen del servidor (para construir el enlace ICS /ics/<token>.ics). */
export const SERVER_ORIGIN: string = (() => {
  try { return new URL(SERVER_URL).origin; } catch { return "https://finanzas-server-axfi.onrender.com"; }
})();

const TOKEN_KEY = "finanzas-session-token";
const SESSION_EXPIRY_KEY = "finanzas-session-expires-at";
/** Caducidad absoluta guardada (ms), si el servidor la mandó. */
export const getSessionExpiresAt = (): number | null => {
  try {
    const raw = window.localStorage.getItem(SESSION_EXPIRY_KEY);
    const n = raw ? Number(raw) : NaN;
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch { return null; }
};
const storeSessionExpiry = (expiresAtMs: number | null) => {
  try {
    if (expiresAtMs) window.localStorage.setItem(SESSION_EXPIRY_KEY, String(expiresAtMs));
    else window.localStorage.removeItem(SESSION_EXPIRY_KEY);
  } catch { /* nada */ }
};
export const SESSION_EXPIRED_EVENT = "finanzas:session-expired";
/** La sesión dura 90 días (decisión 2 de Pablo), también en el móvil. */
export const SESSION_TTL_SECONDS = 90 * 86_400;

// El token se guarda en localStorage y, de espejo, en una cookie de
// 90 días del mismo origen. En el iPhone, Safari y la web de
// pantalla de inicio tienen almacenamientos separados y Safari
// puede limpiar el almacenamiento de un sitio que no se visita;
// si un almacén desaparece pero el otro sigue, la sesión se
// recupera sola en vez de pedir la contraseña otra vez. La cookie
// es del mismo origen que localStorage (mismo nivel de exposición)
// y solo viaja a GitHub Pages, nunca al servidor de acciones.
const cookiePath = (): string => {
  try {
    return window.location.pathname.startsWith("/finanzas")
      ? "/finanzas" : "/";
  } catch { return "/"; }
};
const readTokenCookie = (): string | null => {
  try {
    if (typeof document === "undefined") return null;
    for (const part of document.cookie.split(";")) {
      const [name, ...rest] = part.trim().split("=");
      if (name === TOKEN_KEY && rest.length > 0) {
        return decodeURIComponent(rest.join("=")) || null;
      }
    }
  } catch { /* sin cookies */ }
  return null;
};
const writeTokenCookie = (token: string | null, expiresAtMs?: number | null) => {
  try {
    if (typeof document === "undefined") return;
    const secure = window.location.protocol === "https:" ? "; Secure" : "";
    // 1.0.7: github.io es un origen compartido con las demás webs
    // de Pablo: la cookie espejo va SOLO con Path=/finanzas (en la
    // APK/localhost, Path=/ de ese origen propio). La cookie vieja
    // con Path=/ en github.io se borra al escribir, para que no
    // quede el token visible a todo el origen.
    const path = cookiePath();
    if (path !== "/") {
      // Primero fuera la cookie vieja de todo el dominio compartido.
      document.cookie =
        `${TOKEN_KEY}=; Max-Age=0; Path=/; SameSite=Lax${secure}`;
    }
    document.cookie = token
      ? `${TOKEN_KEY}=${encodeURIComponent(token)}; Max-Age=${sessionCookieMaxAge(expiresAtMs ?? getSessionExpiresAt(), Date.now(), SESSION_TTL_SECONDS)}; Path=${path}; SameSite=Lax${secure}`
      : `${TOKEN_KEY}=; Max-Age=0; Path=${path}; SameSite=Lax${secure}`;
  } catch { /* sin cookies: queda localStorage */ }
};

/**
 * Pide al navegador que no limpie el almacenamiento de la app
 * (Safari/iPhone lo borra de sitios sin uso si no es persistente;
 * la web de pantalla de inicio ya es persistente). Sin promesas:
 * si el navegador dice que no, se sigue igual.
 */
export const requestPersistentStorage = (): void => {
  try {
    void navigator.storage?.persist?.().catch(() => false);
  } catch { /* navegador viejo */ }
};

export const getSessionToken = (): string | null => {
  // Caducidad absoluta (1.0.1): si el servidor la mandó y ya pasó,
  // la sesión no se renueva en local ni un día más.
  if (isSessionExpiredAt(getSessionExpiresAt(), Date.now())) {
    try { window.localStorage.removeItem(TOKEN_KEY); } catch { /* nada */ }
    storeSessionExpiry(null);
    writeTokenCookie(null);
    return null;
  }
  try {
    const stored = window.localStorage.getItem(TOKEN_KEY);
    if (stored) return stored;
  } catch { /* sigue con la cookie */ }
  const fromCookie = readTokenCookie();
  if (fromCookie) {
    // Rehidratar localStorage para la próxima apertura.
    try { window.localStorage.setItem(TOKEN_KEY, fromCookie); } catch { /* nada */ }
    return fromCookie;
  }
  return null;
};

/** Devuelve si el token quedó guardado en algún almacén. */
export const setSessionToken = (
  token: string | null, expiresAtMs?: number | null,
): boolean => {
  if (token && expiresAtMs) storeSessionExpiry(expiresAtMs);
  if (!token) storeSessionExpiry(null);
  let saved = false;
  try {
    if (token) {
      try {
        window.localStorage.setItem(TOKEN_KEY, token);
      } catch {
        // Almacenamiento lleno (el origen github.io se comparte con
        // las demás webs de Pablo): la sesión manda sobre la copia
        // sin conexión y el borrador, se liberan y se reintenta.
        window.localStorage.removeItem(STARTUP_CACHE_KEY);
        window.localStorage.removeItem("finanzas-draft");
        window.localStorage.setItem(TOKEN_KEY, token);
      }
      saved = true;
    } else {
      window.localStorage.removeItem(TOKEN_KEY);
      saved = true;
    }
  } catch { /* queda la cookie */ }
  writeTokenCookie(token, expiresAtMs ?? getSessionExpiresAt());
  if (token) {
    requestPersistentStorage();
    if (readTokenCookie() === token) saved = true;
  }
  return saved;
};

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(message: string, status = 0, code = "") {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Saca el mensaje de error de las formas habituales de respuesta. */
const errorMessage = (body: unknown): string | null => {
  if (!isRecord(body)) return null;
  if (typeof body.error === "string" && body.error) return body.error;
  if (isRecord(body.error) && typeof body.error.message === "string") return body.error.message;
  if (typeof body.message === "string" && body.message && body.ok === false) return body.message;
  return null;
};
// D1 (1.0.7): solo se enseña el mensaje del servidor si su código
// está en esta lista (mensajes curados en español). El resto sale
// genérico en español, nunca un error crudo en inglés.
export const KNOWN_ERROR_CODES = new Set([
  "backup_invalid", "category_archived", "category_duplicate",
  "category_group_mismatch", "category_without_sheet_row",
  "edit_not_author", "edit_pending_reconcile", "edit_write_unknown",
  "email_taken", "entry_pending_other_sheet", "entry_pending_reconcile",
  "entry_undone", "entry_write_unknown", "google_account_mismatch",
  "google_app_code_invalid", "google_link_needs_email_verification",
  "google_login_not_configured", "google_token_invalid",
  "household_sheet_connected", "invalid_credentials", "invite_invalid",
  "negative_only_expense", "no_free_sheet_row", "quota_exceeded",
  "redo_not_author", "redo_pending_reconcile", "redo_write_unknown",
  "restore_confirm_required",
  "restore_owner_only", "session_expired", "sheet_cell_changed",
  "sheet_cell_not_numeric", "sheet_changed", "sheet_conexion_tab_occupied",
  "sheet_connect_failed", "sheet_connected_other_household",
  "sheet_create_year_unavailable", "sheet_interpretation_changed",
  "sheet_not_configured", "sheet_not_connected", "sheet_read_failed",
  "sheet_read_incomplete", "sheet_read_only_structure",
  "sheet_replace_required", "sheet_row_identity_changed",
  "sheet_row_rename_failed", "sheet_row_taken", "sheet_year_missing",
  "totp_encryption_not_configured", "undo_not_author",
  "undo_pending_reconcile", "undo_write_unknown", "viewer_read_only",
  "unknown_action", "not_found",
]);
export function sanitizeServerMessage(
  code: string, status: number, message: string | null,
  fallback: string,
): string {
  if (!message) return fallback;
  if (code && !KNOWN_ERROR_CODES.has(code)) return fallback;
  if (!code && status >= 500) return fallback;
  return friendlyErrorMessage(message, fallback);
}
const errorCode = (body: unknown): string => {
  if (!isRecord(body)) return "";
  if (typeof body.code === "string") return body.code;
  if (isRecord(body.error) && typeof body.error.code === "string") return body.error.code;
  return "";
};

/**
 * Desenvuelve el sobre del servidor. El servidor real responde
 * {data: …} en TODAS las acciones (ver server/src/server.ts:
 * `json(req, { data })`), sin ok:true. Si no se desenvuelve ese
 * sobre, register/login parecen no devolver la cuenta («El servidor
 * no ha devuelto tu cuenta») aunque el servidor haya respondido 200
 * con sessionToken y user dentro de data. También se aceptan las
 * formas {ok:true, result|data: …} y {result: …} por si cambian.
 */
export const unwrapServerBody = (body: unknown): unknown => {
  if (isRecord(body) && body.ok === true) {
    if ("result" in body) return body.result;
    if ("data" in body) return body.data;
  }
  if (isRecord(body) && Object.keys(body).length === 1) {
    if ("data" in body) return body.data;
    if ("result" in body) return body.result;
  }
  return body;
};
const unwrap = unwrapServerBody;

// Acciones que no necesitan sesión (si fallan con 401 no es que la
// sesión haya caducada: es que los datos no son correctos).
const PUBLIC_ACTIONS = new Set([
  "register", "login", "requestPasswordReset", "resetPassword",
]);

// Acciones donde un 401 significa «contraseña/código mal», no sesión
// caducada: equivocarse al teclear en Cuenta no debe expulsar a
// nadie. El servidor lo dice con code:"invalid_credentials" y el de
// sesión con code:"session_expired"; esta lista cubre además un
// servidor viejo que aún no mande código.
const CREDENTIAL_ACTIONS = new Set([
  "changePassword", "setupTwoFactor", "enableTwoFactor",
  "disableTwoFactor", "deleteAccount",
  "logoutAllSessions", "regenerateRecoveryCodes",
  "verifyEmailCode", "resendEmailVerification", "changeEmail",
]);

/**
 * ¿Este 401 confirma que la sesión ya no vale? Solo entonces se
 * borra el token y se expulsa (fallo real de Pablo, 26/12/2026:
 * «cada dos por tres me saca la sesión iniciada»; la 1.0.3 borraba
 * el token ante CUALQUIER 401 que no fuera de entrar/registrarse,
 * incluido equivocarse con la contraseña en Cuenta, y la primera
 * 1.0.4 ante cualquier 401 sin código).
 *
 * Reglas: hace falta un 401, haber mandado token, y que el servidor
 * lo diga con code:"session_expired". Sin código (servidor viejo)
 * solo vale si el mensaje es el de sesión caducada y la acción no
 * es de credenciales. Todo lo demás —contraseña o código mal,
 * errores 5xx, red, timeout, servidor dormido o desplegándose—
 * NUNCA cierra la sesión ni borra el token.
 */
export function isConfirmedSessionExpired(
  action: string, status: number, code: string,
  message: string | null, hadToken: boolean,
): boolean {
  if (status !== 401 || !hadToken) return false;
  if (PUBLIC_ACTIONS.has(action)) return false;
  if (code === "session_expired") return true;
  if (code) return false; // invalid_credentials u otro: no es la sesión
  if (CREDENTIAL_ACTIONS.has(action)) return false;
  return /sesión ha caducado|inicia sesión para continuar/i.test(message ?? "");
}

/** Fallo temporal: merece reintento en acciones de solo lectura. */
export const isTransientStatus = (status: number): boolean =>
  status === 408 || status === 429 || status >= 500;

// Acciones de solo lectura: reintentarlas tras un 502/503 (Render
// despertando o desplegando) o un corte de red es seguro y evita
// que abrir la app con el servidor dormido parezca un cierre.
const SAFE_RETRY_ACTIONS = new Set([
  "me", "listHouseholds", "getDashboard", "listEntries", "sheetStatus",
]);

/**
 * Llama a una acción del servidor. Nunca rompe la pantalla: cualquier
 * fallo sale como ApiError con un mensaje claro en español. Un fallo
 * temporal (red, timeout, 408/429/5xx, Render despertando o
 * desplegando) jamás borra el token; en acciones de solo lectura se
 * reintenta dos veces antes de rendirse.
 */
export async function callAction<T>(
  action: string,
  args: Record<string, unknown> = {},
  opts: { retryDelaysMs?: number[]; timeoutMs?: number } = {},
): Promise<T> {
  const delays = SAFE_RETRY_ACTIONS.has(action)
    ? (opts.retryDelaysMs ?? [1_500]) : [];
  let lastError: ApiError | null = null;
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    if (attempt > 0) {
      await new Promise((r) => window.setTimeout(r, delays[attempt - 1]));
    }
    try {
      return await callActionOnce<T>(action, args, opts.timeoutMs);
    } catch (e) {
      lastError = e instanceof ApiError ? e : new ApiError(String(e));
      const transient = lastError.status === 0 || isTransientStatus(lastError.status);
      if (!transient || attempt === delays.length) throw lastError;
    }
  }
  throw lastError ?? new ApiError(tr("No se ha podido completar."));
}

async function callActionOnce<T>(action: string, args: Record<string, unknown>, timeoutMs = 90_000): Promise<T> {
  const token = getSessionToken();
  const payload: Record<string, unknown> = { ...args };
  // Token solo por cabecera Authorization (1.0.7), no en el cuerpo.
  delete payload.sessionToken;

  let response: Response;
  const controller = new AbortController();
  // El servidor gratuito de Render se duerme: la primera petición puede
  // tardar ~1 minuto en despertar. Damos margen de sobra.
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    response = await fetch(SERVER_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ action, args: payload, lang: getLang() }),
      signal: controller.signal,
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") {
      throw new ApiError(tr("Está tardando mucho en responder (puede estar abriendo). Espera un poco y vuelve a intentarlo."));
    }
    throw new ApiError(tr("No se ha podido conectar. Comprueba tu conexión y vuelve a intentarlo en un momento."));
  } finally {
    window.clearTimeout(timer);
  }

  let body: unknown = null;
  const text = await response.text().catch(() => "");
  if (text) {
    try { body = JSON.parse(text) as unknown; } catch { body = null; }
  }

  if (!response.ok || errorMessage(body)) {
    const serverMsg = errorMessage(body);
    const code = errorCode(body);
    if (isConfirmedSessionExpired(action, response.status, code, serverMsg, Boolean(token))) {
      setSessionToken(null);
      try { window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT)); } catch { /* nada */ }
      throw new ApiError(tr("Tu sesión ha caducado. Entra otra vez, por favor."), 401, "session_expired");
    }
    if (response.status === 401 && serverMsg) {
      throw new ApiError(sanitizeServerMessage(code, 401, serverMsg, tr("Esos datos no son correctos. Revisa el correo y la contraseña.")),
        401, code || "invalid_credentials");
    }
    if (response.status === 404 || code === "unknown_action" || code === "not_found") {
      throw new ApiError(
        serverMsg && !/unknown|not found/i.test(serverMsg)
          ? sanitizeServerMessage(code, response.status, serverMsg,
              tr("Esta parte todavía no está lista. Inténtalo más tarde; tus datos están a salvo."))
          : tr("Esta parte todavía no está lista en el servidor. Inténtalo más tarde; tus datos están a salvo."),
        response.status, code || "unknown_action",
      );
    }
    if (isTransientStatus(response.status)) {
      throw new ApiError(
        serverMsg ? sanitizeServerMessage(code, response.status, serverMsg,
          tr("La app está tardando en abrir. Tu sesión sigue guardada; vuelve a intentarlo en un momento."))
          : tr("La app está tardando en abrir. Tu sesión sigue guardada; vuelve a intentarlo en un momento."),
        response.status, code,
      );
    }
    throw new ApiError(serverMsg
      ? sanitizeServerMessage(code, response.status, serverMsg,
          tr("No se ha podido completar. Revisa los datos y vuelve a intentarlo."))
      : tr("No se ha podido completar. Revisa los datos y vuelve a intentarlo."),
      response.status, code);
  }

  const result = unwrap(body);
  // Caducidad absoluta: solo de respuestas de sesión (auth/me), para
  // no confundirla con la caducidad de un código de invitación.
  if (["register", "login", "me", "verifyEmailCode", "resetPassword"].includes(action)) {
    const expiresAt = readSessionExpiry(result);
    if (expiresAt) {
      storeSessionExpiry(expiresAt);
      const current = getSessionToken();
      if (current && !isSessionExpiredAt(expiresAt, Date.now())) {
        writeTokenCookie(current, expiresAt);
      }
    }
  }
  return result as T;
}

// ---- Acciones de finanzas ----

/** Acción 1.0.1 con el nombre real del servidor primero y el que el
 *  cliente esperaba al principio como tolerancia si un servidor
 *  viejo aún no la conoce (unknown_action = no se ejecutó,
 *  reintentar con el otro nombre es seguro). */
async function callTolerant<T>(
  primary: string, fallback: string, args: Record<string, unknown>,
  fallbackArgs: Record<string, unknown> = args,
): Promise<T> {
  try {
    return await callAction<T>(primary, args);
  } catch (e) {
    if (e instanceof ApiError
      && (e.code === "unknown_action" || e.status === 404)) {
      return callAction<T>(fallback, fallbackArgs);
    }
    throw e;
  }
}

export const api = {
  listHouseholds: () => callAction<unknown>("listHouseholds", {}),
  // 1.0.32: el panel no puede quedarse colgado minutos (90 s ×
  // reintento interno × reintentos de React Query). Tope 30 s por
  // intento y sin reintento interno: reintenta la pantalla una
  // vez y, si no, Reintentar/automático con señal visible.
  getDashboard: (args: { year?: number; forceSheetRefresh?: boolean } = {}) =>
    callAction<Dashboard>("getDashboard", { ...args },
      { retryDelaysMs: [], timeoutMs: 30_000 }),
  addEntry: (args: { categoryId: number; amountCents: number; date: string;
    note?: string; idempotencyKey: string; allowAppOnly?: boolean }) =>
    callAction<{ entry: Dashboard["entries"][number]; duplicated: boolean }>(
      "addEntry", { ...args }),
  updatePickerPrefs: (args: { prefs: import("./types").PickerPrefs }) =>
    callAction<{ pickerPrefs: import("./types").PickerPrefs }>(
      "updatePickerPrefs", { ...args }),
  undoEntry: (args: { entryId: number }) =>
    callAction<{ entry: Dashboard["entries"][number] }>("undoEntry", { ...args }),
  /** Historial completo 1.0.2: buscador + paginación, con
   *  createdByName («quién apuntó») en cada apunte. */
  listEntries: (args: { query?: string; limit?: number; offset?: number;
    year?: number; month?: number; categoryId?: number } = {}) =>
    callAction<{ entries: Dashboard["entries"]; total?: number;
      hasMore?: boolean }>("listEntries", { ...args }),
  editEntry: (args: { entryId: number; categoryId?: number;
    amountCents?: number; date?: string; note?: string;
    allowAppOnly?: boolean }) =>
    callAction<{ entry: Dashboard["entries"][number] }>(
      "editEntry", { ...args, id: args.entryId }),
  redoEntry: (args: { entryId: number }) =>
    callAction<{ entry: Dashboard["entries"][number] }>(
      "redoEntry", { ...args, id: args.entryId }),
  deleteEntry: (args: { entryId: number }) =>
    callAction<{ ok: boolean }>("deleteEntry", { ...args, id: args.entryId }),
  restoreCategory: (args: { categoryId: number }) =>
    callAction<{ ok: boolean; category?: Category; message?: string }>(
      "restoreCategory", { ...args, id: args.categoryId }),
  restoreBackup: (args: { backup: unknown; householdId?: number;
    mode?: "replace" | "newHousehold"; confirmReplace?: boolean;
    confirmWord?: string }) =>
    callAction<{ ok: boolean; message?: string; complete?: boolean }>(
      "restoreBackup", { ...args }),
  /** Ajustes por usuario 1.0.2 (secciones visibles solo para ti);
   *  si el servidor aún no la conoce, quien llama degrada con aviso. */
  updateUserSettings: (args: { visibleSections?: Tab[];
    currency?: FinSettings["currency"]; leisurePct?: number }) =>
    callAction<{ settings: FinSettings }>("updateUserSettings", { ...args }),
  createCategory: (args: { name: string; kind: FinKind; group: string;
    color: string; icon: string; confirmInherited?: boolean;
    budgetCents?: number | null; countMode?: CountMode;
    idempotencyKey?: string }) =>
    // Servidor 1.0.1: inheritExistingMoney. confirmInherited queda
    // como tolerancia (el servidor real lo ignora).
    callAction<{ category: Category | null; warning: string | null;
      inheritedCents?: number | null; needsConfirmation?: boolean;
      existingCents?: number | null }>(
      "createCategory", { ...args,
        inheritExistingMoney: args.confirmInherited === true }),
  /** Asignar la fila «Otro» libre (mismo grupo/tipo) a una categoría
   *  sin fila: el servidor 1.0.1 elige la fila, no el cliente. Si la
   *  fila ya tiene dinero y no se confirma la herencia, error
   *  no_free_sheet_row con el importe en el mensaje. */
  assignCategorySheetRow: (args: { categoryId: number;
    inheritExistingMoney?: boolean }) =>
    callTolerant<{ ok: boolean; sheetRow?: number;
      alreadyAssigned?: boolean; inheritedCents?: number;
      category?: Category; warning?: string | null }>(
      "assignCategorySheetRow", "assignSheetRow", { ...args }),
  /** Nivel de un miembro: «puede apuntar» / «solo mirar» (dueño).
   *  Servidor 1.0.1: setMemberLevel con level editor/viewer. */
  setMemberAccess: (args: { householdId: number; userId: number;
    accessLevel: AccessLevel }) =>
    callTolerant<unknown>("setMemberLevel", "setMemberAccess",
      { householdId: args.householdId, userId: args.userId,
        level: args.accessLevel === "read" ? "viewer" : "editor" },
      { ...args, role: args.accessLevel === "read" ? "viewer" : "member",
        canWrite: args.accessLevel === "write" }),
  /** Crear la pestaña del año siguiente en la hoja.
   *  Servidor 1.0.1: createNextYearSheet (idempotente). */
  createSheetYearTab: (args: { year: number }) =>
    callTolerant<{ ok: boolean; created?: boolean;
      alreadyExists?: boolean; fromYear?: number; title?: string;
      message?: string; year?: number }>(
      "createNextYearSheet", "createSheetYearTab", { ...args }),
  updateCategory: (args: { id: number; name?: string; color?: string;
    icon?: string; kind?: FinKind; group?: string;
    budgetCents?: number | null; countMode?: CountMode;
    sheetCategory?: { name: string; kind: FinKind; group: string } }) =>
    callAction<{ ok: boolean; id?: number; countMode?: CountMode }>(
      "updateCategory", { ...args }),
  deleteCategory: (args: { id: number }) =>
    callAction<{ ok: boolean }>("deleteCategory", { ...args }),
  setBudget: (args: { categoryId: number; monthlyCents: number | null }) =>
    callAction<{ ok: boolean }>("setBudget", { ...args }),
  createGoal: (args: { name: string; targetCents: number; savedCents?: number;
    color?: string; icon?: string; deadline?: string | null;
    idempotencyKey?: string }) =>
    callAction<{ goal: Goal }>("createGoal", { ...args }),
  updateGoal: (args: { id: number; name?: string; targetCents?: number;
    savedCents?: number; addCents?: number; color?: string; icon?: string;
    deadline?: string | null }) =>
    callAction<{ goal: Goal }>("updateGoal", { ...args }),
  deleteGoal: (args: { id: number }) =>
    callAction<{ ok: boolean }>("deleteGoal", { ...args }),
  updateFinSettings: (args: { currency?: FinSettings["currency"];
    leisurePct?: number; visibleSections?: Tab[] }) =>
    callAction<{ settings: FinSettings }>("updateFinSettings", { ...args }),
  setLastAccountsAt: (args: { at: number | null }) =>
    callAction<{ ok: boolean; lastAccountsAt: number | null }>(
      "setLastAccountsAt", { ...args }),
  sheetStatus: () => callAction<SheetStatus>("sheetStatus", {}),
  connectSheet: (args: { urlOrId: string; year?: number;
    replace?: boolean; moveSheet?: boolean }) =>
    callAction<{ status: string; serviceEmail: string; message: string;
      replacing?: boolean }>(
      "connectSheet", { ...args }),
  verifySheetConnection: (args: { code: string }) =>
    callAction<{ status: string; message: string }>(
      "verifySheetConnection", { ...args }),
  confirmSheetInterpretation: (args: { signature: string; year?: number }) =>
    callAction<{ ok: boolean; message: string }>(
      "confirmSheetInterpretation", { ...args }),
  approveSheetConnection: (args: { requesterUserId?: number } = {}) =>
    callAction<{ ok: boolean; status: string; message?: string }>(
      "approveSheetConnection", { ...args }),
  rejectSheetConnection: (args: { requesterUserId?: number } = {}) =>
    callAction<{ ok: boolean; status: string; message?: string }>(
      "rejectSheetConnection", { ...args }),
  disconnectSheet: (args: { userId?: number } = {}) =>
    callAction<{ ok: boolean; message?: string;
      alreadyDisconnected?: boolean }>("disconnectSheet", { ...args }),
  exportFinanzas: (args: { year?: number; allYears?: boolean;
    includeEntries?: boolean; confirmWord?: string } = {}) =>
    // Servidor 1.0.1: copia completa siempre (complete + years);
    // allYears/includeEntries quedan como tolerancia ignorada.
    callAction<{ backup: string; complete?: boolean; scope?: string;
      years?: number[]; message?: string }>(
      "exportFinanzas", { ...args }),
};

/** Lee un archivo como base64 (antes lo hacía el SDK de Muse). */
export async function fileToBase64(file: File): Promise<{ dataBase64: string; mimeType: string }> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return { dataBase64: window.btoa(binary), mimeType: file.type || "application/octet-stream" };
}
