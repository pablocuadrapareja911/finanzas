// Caso de Pablo (2026-12-31, MoneyFlow 1.0.11): en Categorías,
// habiendo bajado por la lista larga (55 categorías de su hoja),
// al pulsar «Editar» una categoría la pantalla se quedaba en negro
// transparente y no dejaba hacer nada. Causa reproducida en
// navegador: la hoja vivía dentro del contenedor .anim-tab, cuya
// animación retenía el transform final (fill both); un ancestro
// con transform convierte el `fixed` de la hoja en relativo a ese
// contenedor, así que el panel nacía miles de píxeles por debajo
// de la pantalla y solo se veía el fondo oscuro bloqueando.
//
// Regla general: ninguna hoja/modal puede quedarse bloqueando.
// 1. SheetShell se pinta por portal en <body> (inset-0 = pantalla).
// 2. Ninguna animación de contenedor retiene transform (backwards).
// 3. Siempre hay salida visible: botón ✕, fondo oscuro y Escape.
// 4. Si el contenido falla al pintar, aviso en español y cerrar.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("./theme.css", import.meta.url), "utf8");

describe("hojas/modales nunca bloquean en negro", () => {
  test("SheetShell va por portal a document.body", () => {
    expect(app).toContain("createPortal(");
    expect(app).toContain("document.body");
  });

  test("las animaciones de contenedor no retienen transform", () => {
    expect(css).toMatch(/\.anim-tab \{[^}]*backwards/);
    expect(css).toMatch(/\.anim-rise \{[^}]*backwards/);
    expect(css).not.toMatch(/\.anim-tab \{[^}]*both/);
  });

  test("salida siempre visible: ✕, fondo oscuro y Escape", () => {
    expect(app).toContain('aria-label={tr("Cerrar")} onClick={close}');
    // 1.0.19 (C1): mientras guarda no se cierra (error invisible
    // y duplicado al reabrir); al terminar, salida normal.
    expect(app).toContain("busy={save.isPending}");
    expect(app).toContain("if (!busy) onClose()");
    expect(app).toContain("sheet-backdrop");
    expect(app).toContain('e.key === "Escape"');
  });

  test("si el contenido falla, aviso y cerrar, no capa negra", () => {
    expect(app).toContain("SheetErrorBoundary");
    expect(app).toContain("Algo ha fallado al abrir esta pantalla");
  });
});

describe("trampa de foco en modales", () => {
  test("Tab circula, Escape cierra, foco entra y vuelve", () => {
    expect(app).toContain('e.key !== "Tab"');
    expect(app).toContain("nextFocusIndex(current, focusables.length, e.shiftKey)");
    expect(app).toContain("previouslyFocused");
    expect(app).toContain('aria-modal="true"');
    expect(app).toContain("tabIndex={-1}");
  });
});
