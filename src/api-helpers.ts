// Ayudas pequeñas que el arranque sí necesita (errores en español,
// caducidad de sesión, argumentos de Google). Viven aparte de
// fin101.ts/fin102.ts para que esos módulos enteros —reglas de la
// app ya dentro— no pesen en el primer pintado ni en la pantalla de
// acceso (velocidad, 2027-01-02). fin101/fin102 las reexportan:
// quien las importaba de allí sigue igual.

import { fmtFor } from "./lib";
import { tr, trServer, untranslate } from "./i18n";
import type { Currency } from "./types";

export const MAX_AMOUNT_CENTS = 100_000 * 100; // 100.000 €

export function amountLimitError(currency: Currency = "EUR"): string {
  return tr("Ese importe es demasiado grande: el máximo por apunte es {0}. Revisa si sobra un cero.", [fmtFor(currency)(MAX_AMOUNT_CENTS)]);
}

export const INVALID_INVITE_MESSAGE = "Ese código no vale o ha caducado";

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

export function googleLoginArgs(
  idToken: string, inviteCode?: string,
): { idToken: string; inviteCode?: string } {
  const code = (inviteCode ?? "").trim().toUpperCase();
  return code ? { idToken, inviteCode: code } : { idToken };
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
