// Idiomas (1.0.11): ningún texto envuelto con tr() puede faltar
// en inglés ni en noruego, y los mensajes del servidor se mapean.
import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { EN, NO } from "./i18n-dict";
import {
  fmtDateKey, getLang, localeTag, setLang, tr, trGroup, trServer,
  untranslate,
} from "./i18n";
import { fmtFor, MONTHS, MONTHS_SHORT } from "./lib";

function trKeysInSource(): Set<string> {
  const keys = new Set<string>();
  const dir = new URL(".", import.meta.url).pathname;
  for (const file of readdirSync(dir)) {
    if (!/\.(ts|tsx)$/.test(file) || file.endsWith(".test.ts")
        || file === "i18n-dict.ts" || file === "i18n-en.ts"
        || file === "i18n-no.ts") continue;
    const src = readFileSync(dir + file, "utf-8");
    for (const m of src.matchAll(/\btr\(("(?:[^"\\]|\\.)*")/g)) {
      keys.add(JSON.parse(m[1]!) as string);
    }
  }
  return keys;
}

describe("diccionario completo", () => {
  test("todo tr() literal tiene inglés y noruego", async () => {
    const missingEn: string[] = [];
    const missingNo: string[] = [];
    for (const key of trKeysInSource()) {
      if (!(key in EN)) missingEn.push(key);
      if (!(key in NO)) missingNo.push(key);
    }
    expect(missingEn).toEqual([]);
    expect(missingNo).toEqual([]);
  });

  test("meses y grupos conocidos están traducidos", async () => {
    for (const name of [...MONTHS, ...MONTHS_SHORT]) {
      expect(EN[name]).toBeTruthy();
      expect(NO[name]).toBeTruthy();
    }
    for (const group of [
      "Ingresos", "Ingresos X", "Ahorros", "Casa", "Transporte",
      "Salud", "Vida diaria", "Ocio", "Personal y Familiar",
      "Donación", "Otros",
    ]) {
      expect(EN[group]).toBeTruthy();
      expect(NO[group]).toBeTruthy();
    }
  });

  test("las variables {0} coinciden en los tres idiomas", async () => {
    const vars = (s: string) =>
      [...s.matchAll(/\{(\d+)\}/g)].map((m) => m[1]).sort();
    for (const [es, en] of Object.entries(EN)) {
      expect(vars(en)).toEqual(vars(es));
      expect(vars(NO[es] ?? "")).toEqual(vars(es));
    }
  });
});

describe("traducción en uso", () => {
  test("español intacto, inglés y noruego al elegirlos", async () => {
    await setLang("es");
    expect(getLang()).toBe("es");
    expect(tr("Guardar")).toBe("Guardar");
    expect(localeTag()).toBe("es-ES");
    await setLang("en");
    expect(tr("Guardar")).toBe("Save");
    expect(tr("Idioma")).toBe("Language");
    expect(localeTag()).toBe("en-GB");
    await setLang("no");
    expect(tr("Guardar")).toBe("Lagre");
    expect(tr("Idioma")).toBe("Språk");
    expect(localeTag()).toBe("nb-NO");
    await setLang("es");
  });

  test("variables y grupo propio sin tocar", async () => {
    await setLang("en");
    expect(tr("Ya estás en «{0}». Ahora veis las mismas finanzas. Tu hogar de antes sigue arriba, en «Tus hogares».", ["Casa"])).toContain("“Casa”");
    expect(trGroup("Casa")).toBe("Home");
    expect(trGroup("Mi grupo inventado")).toBe("Mi grupo inventado");
    await setLang("es");
    expect(trGroup("Casa")).toBe("Casa");
  });

  test("mensajes del servidor: exactos, patrones y fragmentos", async () => {
    await setLang("en");
    expect(trServer("Correo o contraseña incorrectos."))
      .toBe("Incorrect email or password.");
    expect(trServer("Categoría «Comida» recuperada."))
      .toBe("Category “Comida” restored.");
    expect(trServer("El importe no puede pasar de 100.000 €."))
      .toBe("The amount can't go over 100.000 €.");
    expect(trServer("Una pestaña por mes (enero, febrero); junto las categorías de cada mes."))
      .toBe("One tab per month (january, february); I put together each month's categories.");
    expect(trServer("No estoy seguro de si «X» es ingreso, gasto o ahorro; de momento lo cuento como gasto. ¿Es así?"))
      .toContain("count it as expense");
    await setLang("no");
    expect(trServer("Correo o contraseña incorrectos."))
      .toBe("Feil e-post eller passord.");
    expect(trServer("Ya tienes una categoría llamada «Comida» en este hogar. Usa esa o ponle otro nombre."))
      .toContain("«Comida»");
    await setLang("es");
    expect(trServer("Correo o contraseña incorrectos."))
      .toBe("Correo o contraseña incorrectos.");
  });

  test("untranslate recupera el español para patrones internos", async () => {
    await setLang("en");
    expect(untranslate("Incorrect email or password."))
      .toBe("Correo o contraseña incorrectos.");
    await setLang("es");
  });

  test("fechas y moneda según idioma, sin cambiar importes", async () => {
    await setLang("es");
    expect(fmtDateKey("2026-12-31")).toBe("31/12/2026");
    expect(fmtFor("EUR")(150000)).toBe("1.500,00 €");
    await setLang("en");
    expect(fmtDateKey("2026-12-31")).toBe("31/12/2026");
    expect(fmtFor("EUR")(150000)).toBe("€1,500.00");
    await setLang("no");
    expect(fmtDateKey("2026-12-31")).toBe("31.12.2026");
    expect(fmtFor("EUR")(150000)).toBe("1 500,00 €");
    await setLang("es");
  });
});
