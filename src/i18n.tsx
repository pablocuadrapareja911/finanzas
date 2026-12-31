// Idiomas de MoneyFlow (1.0.11): español, inglés y noruego (bokmål).
//
// Método: el texto en español es la clave. `tr("Guardar")` devuelve
// el texto en el idioma elegido; con {0}, {1}… se meten valores.
// Así el español de siempre no cambia ni una coma (los tests y el
// caso de Pablo/Rocío siguen igual) y ningún texto visible queda
// en español al elegir inglés o noruego, salvo nombres propios y
// datos del usuario (categorías y grupos de su hoja se quedan).
//
// La elección se guarda en este dispositivo (localStorage) y viaja
// al servidor en cada llamada (`lang`) solo para que los correos
// salgan en ese idioma. No toca cuentas ni datos.
import {
  createContext, useCallback, useContext, useEffect, useState,
  type ReactNode,
} from "react";
import { EN, NO, SERVER_FRAGMENTS, SERVER_PATTERNS } from "./i18n-dict";

export type Lang = "es" | "en" | "no";
export const LANGS: Array<{ id: Lang; label: string }> = [
  { id: "es", label: "Español" },
  { id: "en", label: "English" },
  { id: "no", label: "Norsk" },
];
const LANG_KEY = "moneyflow-lang";

const isLang = (v: unknown): v is Lang =>
  v === "es" || v === "en" || v === "no";

function readStoredLang(): Lang {
  try {
    const raw = window.localStorage.getItem(LANG_KEY);
    if (isLang(raw)) return raw;
  } catch { /* sin almacenamiento: español */ }
  return "es";
}

let currentLang: Lang = readStoredLang();
const listeners = new Set<() => void>();

export const getLang = (): Lang => currentLang;

/** Locale para fechas y números según el idioma elegido. */
export const localeTag = (lang: Lang = currentLang): string =>
  lang === "en" ? "en-GB" : lang === "no" ? "nb-NO" : "es-ES";

export function setLang(lang: Lang): void {
  if (!isLang(lang) || lang === currentLang) {
    if (isLang(lang)) {
      try { window.localStorage.setItem(LANG_KEY, lang); } catch { /* nada */ }
    }
    return;
  }
  currentLang = lang;
  try { window.localStorage.setItem(LANG_KEY, lang); } catch { /* nada */ }
  try {
    document.documentElement.lang = lang === "no" ? "nb" : lang;
    document.querySelector('meta[name="description"]')
      ?.setAttribute("content", META_DESCRIPTION[lang]);
  } catch { /* nada */ }
  for (const fn of listeners) fn();
}

const META_DESCRIPTION: Record<Lang, string> = {
  es: "Tu dinero claro: ingresos, gastos, ahorros y ocio. Apunta un gasto en dos toques, sin hoja o con tu Google Sheet.",
  en: "Your money made clear: income, expenses, savings and leisure. Enter an expense in two taps, without a sheet or with your Google Sheet.",
  no: "Pengene dine gjort klare: inntekter, utgifter, sparing og fritid. Registrer en utgift med to trykk, uten regneark eller med Google-regnearket ditt.",
};

const DICTS: Record<Exclude<Lang, "es">, Record<string, string>> = {
  en: EN, no: NO,
};

/**
 * Traduce un texto de la app. La clave es el español tal cual, con
 * {0}, {1}… para los valores. Si falta una traducción se enseña el
 * español (nunca un hueco ni una clave rara).
 */
export function tr(
  es: string, vars?: Array<string | number | null | undefined>,
): string {
  let text = es;
  if (currentLang !== "es") {
    text = DICTS[currentLang][es] ?? es;
  }
  if (vars && vars.length > 0) {
    text = text.replace(/\{(\d+)\}/g, (_m, i: string) => {
      const v = vars[Number(i)];
      return v === undefined || v === null ? "" : String(v);
    });
  }
  return text;
}

/**
 * Traduce un mensaje que viene del servidor en español: primero por
 * texto exacto (el mismo diccionario) y después por patrones con
 * valores dentro (nombres, importes, años). Lo que no se conoce se
 * deja tal cual: mejor el mensaje real que inventar otro.
 */
const MONTHS_ES = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio", "julio",
  "agosto", "septiembre", "octubre", "noviembre", "diciembre",
];
/**
 * Traduce los fragmentos que el servidor genera dentro de un valor
 * (lista de meses, tipo ingreso/gasto, avisos de hoja…). Lo que va
 * entre «comillas» es nombre del usuario o de su hoja y no se toca.
 */
function translateCapture(value: string): string {
  if (currentLang === "es") return value;
  const dict = DICTS[currentLang];
  if (KNOWN_GROUPS.has(value)) return dict[value] ?? value;
  const monthParts = value.split(", ").map((x) => x.trim().toLowerCase());
  if (monthParts.length > 0
      && monthParts.every((x) => MONTHS_ES.includes(x))) {
    return monthParts.map((x) => {
      const name = x[0]!.toUpperCase() + x.slice(1);
      return (dict[name] ?? name).toLowerCase();
    }).join(", ");
  }
  return value.split(/(«[^»]*»)/g).map((part) => {
    if (part.startsWith("«")) return part;
    let out = part;
    for (const [re, en, no] of SERVER_FRAGMENTS) {
      const template = currentLang === "en" ? en : no;
      out = out.replace(re, (_m, ...groups: unknown[]) =>
        template.replace(/\{(\d+)\}/g, (whole, i: string) =>
          String(groups[Number(i)] ?? whole)));
    }
    return out;
  }).join("");
}

export function trServer(message: string): string {
  if (currentLang === "es" || !message) return message;
  const exact = DICTS[currentLang][message];
  if (exact !== undefined) return exact;
  for (const [re, en, no] of SERVER_PATTERNS) {
    const m = re.exec(message);
    if (m) {
      const template = currentLang === "en" ? en : no;
      return template.replace(/\{(\d+)\}/g, (whole, i: string) => {
        const captured = m[Number(i) + 1];
        return captured === undefined ? whole : translateCapture(captured);
      });
    }
  }
  return message;
}

/** Fecha guardada como AAAA-MM-DD, enseñada según el idioma. */
export function fmtDateKey(dateKey: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return dateKey;
  const date = new Date(`${dateKey}T00:00:00`);
  if (Number.isNaN(date.getTime())) return dateKey;
  return date.toLocaleDateString(localeTag(), {
    day: "numeric", month: "numeric", year: "numeric",
  });
}

/**
 * Al revés: si un mensaje ya traducido vuelve a pasar por una
 * función que busca patrones en español (friendlyErrorMessage),
 * se recupera el español original para que los patrones sigan
 * funcionando igual en los tres idiomas.
 */
let reverseCache: Map<string, string> | null = null;
export function untranslate(message: string): string {
  if (currentLang === "es" || !message) return message;
  if (!reverseCache) {
    reverseCache = new Map();
    for (const dict of [EN, NO]) {
      for (const [es, translated] of Object.entries(dict)) {
        if (!reverseCache.has(translated)) {
          reverseCache.set(translated, es);
        }
      }
    }
  }
  return reverseCache.get(message) ?? message;
}

/** Grupos de categoría de la plantilla: se traducen solo si son
 *  los de siempre; un grupo propio o de la hoja se queda como está. */
const KNOWN_GROUPS = new Set([
  "Ingresos", "Ingresos X", "Ahorros", "Casa", "Transporte", "Salud",
  "Vida diaria", "Ocio", "Personal y Familiar", "Donación", "Otros",
]);
export const trGroup = (group: string): string =>
  KNOWN_GROUPS.has(group) ? tr(group) : group;

// ---------- React: proveedor y selector ----------

const LangContext = createContext<{
  lang: Lang; setLang: (l: Lang) => void;
}>({ lang: "es", setLang });

export function LangProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(currentLang);
  useEffect(() => {
    const fn = () => setLangState(currentLang);
    listeners.add(fn);
    try {
      document.documentElement.lang = currentLang === "no" ? "nb" : currentLang;
      document.querySelector('meta[name="description"]')
        ?.setAttribute("content", META_DESCRIPTION[currentLang]);
    } catch { /* nada */ }
    return () => { listeners.delete(fn); };
  }, []);
  const choose = useCallback((l: Lang) => setLang(l), []);
  return (
    <LangContext.Provider value={{ lang, setLang: choose }}>
      {children}
    </LangContext.Provider>
  );
}

/** Suscribe el componente al idioma: al cambiarlo se repinta solo. */
export function useLang(): { lang: Lang; setLang: (l: Lang) => void } {
  return useContext(LangContext);
}

/** Selector claro de idioma: Español / English / Norsk. */
export function LanguageSelector({ compact = false }: {
  compact?: boolean;
}) {
  const { lang, setLang: choose } = useLang();
  return (
    <div>
      {!compact && (
        <span className="mb-1.5 block text-sm font-bold text-[var(--dim)]">
          {tr("Idioma")}
        </span>
      )}
      <div className="flex gap-2" role="group" aria-label={tr("Idioma")}>
        {LANGS.map((l) => (
          <button key={l.id} type="button" aria-pressed={lang === l.id}
            onClick={() => choose(l.id)}
            className="spring flex-1 rounded-2xl py-3 font-extrabold"
            style={lang === l.id
              ? { background: "#ea580c", color: "#fff" }
              : { background: "var(--surface-2)", color: "var(--text)" }}>
            {l.label}
          </button>
        ))}
      </div>
    </div>
  );
}
