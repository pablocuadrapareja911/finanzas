// Diccionarios completos (inglés + noruego) SOLO para los tests:
// la app carga cada idioma por separado y solo si se elige
// (i18n-en.ts / i18n-no.ts, ver i18n.tsx). Nada de la app debe
// importar este archivo o volverían los dos idiomas al arranque.

import { DICT as EN, PATTERNS as EN_PATTERNS, FRAGMENTS as EN_FRAGMENTS } from "./i18n-en";
import { DICT as NO, PATTERNS as NO_PATTERNS, FRAGMENTS as NO_FRAGMENTS } from "./i18n-no";

export { EN, NO };

export const SERVER_PATTERNS: Array<[RegExp, string, string]> =
  EN_PATTERNS.map(([re, en], i) => [re, en, NO_PATTERNS[i]![1]]);

export const SERVER_FRAGMENTS: Array<[RegExp, string, string]> =
  EN_FRAGMENTS.map(([re, en], i) => [re, en, NO_FRAGMENTS[i]![1]]);
