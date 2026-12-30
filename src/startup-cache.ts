// Arranque instantáneo (patrón Suscripciones 1.0.11): pinta la
// última copia del panel guardada en el móvil, atada a la cuenta
// dueña Y al hogar (1.0.1), mientras el servidor gratuito despierta.
// Tras cambiar de hogar jamás se pinta el panel del hogar anterior:
// la clave lleva usuario+hogar y hay un puntero al hogar activo.
// Solo un 401 confirmado expulsa (api.ts).
import type { Dashboard, Tab, User } from "./types";

export const STARTUP_CACHE_KEY = "finanzas-cache-v1";
export const HOUSEHOLD_CHANGED_EVENT = "finanzas:household-changed";
const ACTIVE_HOUSEHOLD_PREFIX = "finanzas-active-household-";

export type StartupSnapshot = {
  dashboard: Dashboard;
  ownerKey?: string;
  householdId?: number | string;
  savedAt?: number;
};

export const ownerKeyFor = (user: Pick<User, "id" | "email"> | null | undefined): string | null => {
  if (!user) return null;
  const email = user.email?.trim().toLowerCase();
  if (email) return email;
  return user.id !== "" && user.id != null ? String(user.id) : null;
};

/** Clave de copia por usuario+hogar: hogares distintos no se pisan. */
export const startupCacheKeyFor = (
  ownerKey: string | null, householdId: number | string | null | undefined,
): string => householdId === null || householdId === undefined || householdId === ""
  ? STARTUP_CACHE_KEY
  : `${STARTUP_CACHE_KEY}-${encodeURIComponent(ownerKey ?? "")}-${encodeURIComponent(String(householdId))}`;

export const activeHouseholdKeyFor = (ownerKey: string | null): string =>
  `${ACTIVE_HOUSEHOLD_PREFIX}${encodeURIComponent(ownerKey ?? "")}`;

export function readActiveHouseholdId(
  storage: Pick<Storage, "getItem">, ownerKey: string | null,
): string | null {
  try { return storage.getItem(activeHouseholdKeyFor(ownerKey)) || null; }
  catch { return null; }
}
export function writeActiveHouseholdId(
  storage: Pick<Storage, "setItem">, ownerKey: string | null,
  householdId: number | string | null | undefined,
): void {
  if (householdId === null || householdId === undefined || householdId === "") return;
  try { storage.setItem(activeHouseholdKeyFor(ownerKey), String(householdId)); }
  catch { /* nada */ }
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export function parseStartupSnapshot(
  raw: string | null | undefined, ownerKey: string | null,
  householdId?: number | string | null,
): StartupSnapshot | null {
  if (!raw) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(raw) as unknown; } catch { return null; }
  if (!isRecord(parsed) || !isRecord(parsed.dashboard)) return null;
  const owner = typeof parsed.ownerKey === "string" && parsed.ownerKey
    ? parsed.ownerKey : undefined;
  if (owner && owner !== ownerKey) return null;
  const dashHousehold = (parsed.dashboard as Record<string, unknown>).householdId;
  const snapHousehold = typeof parsed.householdId === "number"
    || typeof parsed.householdId === "string" ? parsed.householdId
    : typeof dashHousehold === "number" || typeof dashHousehold === "string"
      ? dashHousehold : undefined;
  // Si sabemos el hogar activo, la copia de otro hogar no se pinta.
  if (householdId !== null && householdId !== undefined && householdId !== ""
    && snapHousehold !== undefined
    && String(snapHousehold) !== String(householdId)) return null;
  return {
    dashboard: parsed.dashboard as Dashboard, ownerKey: owner,
    householdId: snapHousehold,
    savedAt: typeof parsed.savedAt === "number" ? parsed.savedAt : undefined,
  };
}

export function readStartupSnapshot(
  storage: Pick<Storage, "getItem">, ownerKey: string | null,
  householdId?: number | string | null,
): StartupSnapshot | null {
  try {
    if (householdId !== null && householdId !== undefined && householdId !== "") {
      return parseStartupSnapshot(
        storage.getItem(startupCacheKeyFor(ownerKey, householdId)),
        ownerKey, householdId);
    }
    // Sin puntero (primera vez / migración 1.0.0): copia antigua solo
    // si es de esta cuenta; en cuanto haya panel, se guarda por hogar.
    return parseStartupSnapshot(storage.getItem(STARTUP_CACHE_KEY), ownerKey);
  } catch { return null; }
}

export function writeStartupSnapshot(
  storage: Pick<Storage, "setItem">, snapshot: StartupSnapshot,
): void {
  const householdId = snapshot.householdId ?? snapshot.dashboard.householdId;
  try {
    storage.setItem(
      startupCacheKeyFor(snapshot.ownerKey ?? null, householdId),
      JSON.stringify({ ...snapshot, householdId }));
    writeActiveHouseholdId(storage, snapshot.ownerKey ?? null, householdId);
  } catch { /* sin espacio: la sesión manda */ }
}

/** Borra todas las copias de arranque (al cerrar sesión). */
export function clearStartupSnapshots(
  storage: Pick<Storage, "key" | "length" | "removeItem">,
): void {
  try {
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (k && (k.startsWith(STARTUP_CACHE_KEY)
        || k.startsWith(ACTIVE_HOUSEHOLD_PREFIX))) keys.push(k);
    }
    for (const k of keys) storage.removeItem(k);
  } catch {
    try { storage.removeItem(STARTUP_CACHE_KEY); } catch { /* nada */ }
  }
}

export function initialAuthStatus(
  hasToken: boolean, hasCachedUser: boolean,
): "loading" | "out" | "in" {
  if (!hasToken) return "out";
  return hasCachedUser ? "in" : "loading";
}

export function shouldFetchExtras(state: {
  tab: Tab; detailOpen: boolean; homeDataSettled: boolean;
}): boolean {
  return state.homeDataSettled || state.tab === "graficas" || state.detailOpen;
}
export function shouldFetchTrash(_tab: Tab): boolean { return false; }
