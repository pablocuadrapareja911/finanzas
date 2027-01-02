import type { Currency } from "./types";
import { getLang, localeTag } from "./i18n";

export const PALETTE = [
  "#6366f1", "#059669", "#0284c7", "#ea580c",
  "#db2777", "#d97706", "#7c3aed",
];
export const SECTION_COLORS: Record<string, string> = {
  inicio: "#6366f1", meses: "#0284c7", categorias: "#db2777",
  graficas: "#7c3aed", ajustes: "#ea580c",
};
export const MONTHS = [
  "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
  "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
];
export const MONTHS_SHORT = ["Ene","Feb","Mar","Abr","May","Jun","Jul","Ago","Sep","Oct","Nov","Dic"];

const SYMBOLS: Record<Currency, string> = { EUR: "€", USD: "$", GBP: "£", NOK: "kr" };
/**
 * Importe según el idioma elegido (1.0.11): es-ES «15.006,84 €»,
 * en-GB «€15,006.84», nb-NO «15 006,84 €». El importe real no
 * cambia, solo cómo se escribe. El signo menos es «−» como siempre.
 */
export const fmtFor = (currency: Currency) => (cents: number): string => {
  const value = Math.round(cents) / 100;
  try {
    return new Intl.NumberFormat(localeTag(), {
      style: "currency", currency,
      minimumFractionDigits: 2, maximumFractionDigits: 2,
      // 1.500 con separador también en español (Intl lo omite en
      // cifras de 4 dígitos en algunos motores y Pablo lo espera).
      useGrouping: "always" as unknown as boolean,
    } as Intl.NumberFormatOptions).format(value).replace(/[\u00a0\u202f]/g, " ").replace(/^-/, "−");
  } catch {
    const neg = cents < 0;
    const abs = Math.abs(Math.round(cents));
    const euros = Math.floor(abs / 100);
    const rest = String(abs % 100).padStart(2, "0");
    const grouped = String(euros).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
    return `${neg ? "−" : ""}${grouped},${rest} ${SYMBOLS[currency] ?? "€"}`;
  }
};
export const fmtShort = (currency: Currency) => (cents: number): string => {
  const v = cents / 100;
  const abs = Math.abs(v);
  const lang = getLang();
  const dec = lang === "en" ? "." : ",";
  const symbol = SYMBOLS[currency] ?? "€";
  if (abs >= 1000) {
    const short = (v / 1000).toFixed(1).replace(".", dec);
    if (lang === "en") return `${symbol}${short}k`;
    if (lang === "no") return `${short} tusen ${symbol}`;
    return `${short} mil ${symbol}`;
  }
  const rounded = Math.round(v);
  return lang === "en" ? `${symbol}${rounded}` : `${rounded} ${symbol}`;
};

/**
 * Importe tecleado -> céntimos (1.0.1, regla de Pablo).
 * «1.500» = 1.500 € (punto + exactamente 3 dígitos = miles, también
 * «1.500.000»); «12.50» = 12,50 € (punto decimal si no son 3 dígitos);
 * «1.500,25» español; «1,500» = 1,50 € (coma decimal). Negativos con
 * «-»/«−» (devoluciones); el contexto decide si valen (fin101.ts).
 * Agrupaciones imposibles («1.23.456», «1.234.56») -> NaN.
 */
export const parseAmount = (value: string): number => {
  let t = value.trim().replace(/[€$£\s\u00a0]/g, "").replace(/−/g, "-");
  if (!t) return NaN;
  let sign = 1;
  if (t.startsWith("-") || t.startsWith("+")) {
    sign = t.startsWith("-") ? -1 : 1;
    t = t.slice(1);
  }
  if (!t || !/^[\d.,]+$/.test(t)) return NaN;
  let normalized: string;
  if (t.includes(",")) {
    // Coma decimal española: una sola; los puntos de antes son miles
    // y tienen que agrupar de 3 en 3 («1.500,25» sí, «1.23,45» no).
    const parts = t.split(",");
    if (parts.length !== 2 || !parts[1]) return NaN;
    const [intPart, decPart] = parts as [string, string];
    if (intPart.includes(".")) {
      const groups = intPart.split(".");
      if (!groups[0] || groups.slice(1).some((g) => g.length !== 3)) return NaN;
      normalized = `${groups.join("")}.${decPart}`;
    } else {
      if (!intPart) return NaN;
      normalized = `${intPart}.${decPart}`;
    }
  } else if (t.includes(".")) {
    const groups = t.split(".");
    if (groups.some((g) => !g)) return NaN;
    if (groups.length > 2) {
      // Varios puntos: solo vale como miles («1.500.000»).
      if (groups.slice(1).some((g) => g.length !== 3)) return NaN;
      normalized = groups.join("");
    } else if (groups[1]!.length === 3) {
      normalized = groups.join(""); // «1.500» = mil quinientos
    } else {
      normalized = t; // «12.50», «1.5», «1.5000»: decimal
    }
  } else {
    normalized = t;
  }
  const n = Number(normalized);
  return Number.isFinite(n) ? sign * Math.round(n * 100) : NaN;
};

/** Fecha «AAAA-MM-DD» real: «2026-02-30» no existe y no se acepta. */
export const isValidDateKey = (value: string): boolean => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1
    && date.getUTCDate() === d;
};

export const todayKey = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
export const newIdempotencyKey = (): string => {
  try {
    const uuid = globalThis.crypto?.randomUUID?.();
    if (uuid) return `fin-${uuid}`;
  } catch { /* contexto no seguro: clave de reserva */ }
  return `fin-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
};

/**
 * Color que viene de datos (categoría, meta…): solo se pinta si es
 * «#rrggbb» tal cual. Cualquier otra cosa (nombre, url(…), vacío)
 * cae al color de reserva y nunca llega al CSS.
 */
export const safeColor = (
  color: string | null | undefined, fallback = "#6366f1",
): string => (typeof color === "string"
  && /^#[0-9a-fA-F]{6}$/.test(color) ? color : fallback);
