import type { Currency } from "./types";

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
export const fmtFor = (currency: Currency) => (cents: number): string => {
  const neg = cents < 0;
  const abs = Math.abs(Math.round(cents));
  const euros = Math.floor(abs / 100);
  const rest = String(abs % 100).padStart(2, "0");
  const grouped = String(euros).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${neg ? "−" : ""}${grouped},${rest} ${SYMBOLS[currency] ?? "€"}`;
};
export const fmtShort = (currency: Currency) => (cents: number): string => {
  const v = cents / 100;
  const abs = Math.abs(v);
  const text = abs >= 1000
    ? `${(v / 1000).toFixed(1).replace(".", ",")} mil`
    : `${Math.round(v)}`;
  return `${text} ${SYMBOLS[currency] ?? "€"}`;
};

/** «12,50» / «12.50» / «1.234,56» -> céntimos. NaN si no vale. */
export const parseAmount = (value: string): number => {
  let t = value.trim().replace(/[€$£\s]/g, "");
  if (!t) return NaN;
  if (t.includes(",") && t.includes(".")) t = t.replace(/\./g, "").replace(",", ".");
  else t = t.replace(",", ".");
  const n = Number(t);
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
};

export const todayKey = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
export const newIdempotencyKey = (): string =>
  `fin-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
