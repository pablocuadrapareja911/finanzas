// Arranque instantáneo (patrón Suscripciones 1.0.11): pinta la
// última copia del panel guardada en el móvil, atada a la cuenta
// dueña, mientras el servidor gratuito despierta. Solo un 401
// confirmado expulsa (api.ts).
import type { Dashboard, Tab, User } from "./types";

export const STARTUP_CACHE_KEY = "finanzas-cache-v1";
export const HOUSEHOLD_CHANGED_EVENT = "finanzas:household-changed";

export type StartupSnapshot = {
  dashboard: Dashboard;
  ownerKey?: string;
  savedAt?: number;
};

export const ownerKeyFor = (user: Pick<User, "id" | "email"> | null | undefined): string | null => {
  if (!user) return null;
  const email = user.email?.trim().toLowerCase();
  if (email) return email;
  return user.id !== "" && user.id != null ? String(user.id) : null;
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export function parseStartupSnapshot(
  raw: string | null | undefined, ownerKey: string | null,
): StartupSnapshot | null {
  if (!raw) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(raw) as unknown; } catch { return null; }
  if (!isRecord(parsed) || !isRecord(parsed.dashboard)) return null;
  const owner = typeof parsed.ownerKey === "string" && parsed.ownerKey
    ? parsed.ownerKey : undefined;
  if (owner && owner !== ownerKey) return null;
  return {
    dashboard: parsed.dashboard as Dashboard, ownerKey: owner,
    savedAt: typeof parsed.savedAt === "number" ? parsed.savedAt : undefined,
  };
}

export function readStartupSnapshot(
  storage: Pick<Storage, "getItem">, ownerKey: string | null,
): StartupSnapshot | null {
  try { return parseStartupSnapshot(storage.getItem(STARTUP_CACHE_KEY), ownerKey); }
  catch { return null; }
}

export function writeStartupSnapshot(
  storage: Pick<Storage, "setItem">, snapshot: StartupSnapshot,
): void {
  try { storage.setItem(STARTUP_CACHE_KEY, JSON.stringify(snapshot)); }
  catch { /* sin espacio: la sesión manda */ }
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
