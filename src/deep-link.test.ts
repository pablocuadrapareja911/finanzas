import { describe, expect, test } from "bun:test";
import { joinCodeFromDeepLink } from "./deep-link";

describe("joinCodeFromDeepLink", () => {
  test("esquema propio con código en la ruta o en la query", () => {
    expect(joinCodeFromDeepLink("finanzas://join/abc123")).toBe("ABC123");
    expect(joinCodeFromDeepLink("finanzas://abrir?join=xyz789")).toBe("XYZ789");
  });
  test("enlace https de la web oficial", () => {
    expect(
      joinCodeFromDeepLink(
        "https://pablocuadrapareja911.github.io/finanzas/?join=casa42",
      ),
    ).toBe("CASA42");
  });
  test("otros orígenes o sin código: nada", () => {
    expect(joinCodeFromDeepLink("https://ejemplo.com/finanzas/?join=ABC")).toBeNull();
    expect(joinCodeFromDeepLink("finanzas://abrir")).toBeNull();
    expect(joinCodeFromDeepLink("no es una url")).toBeNull();
  });
});
