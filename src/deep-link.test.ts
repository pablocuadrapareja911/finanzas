import { describe, expect, test } from "bun:test";
import { googleAuthFromDeepLink, joinCodeFromDeepLink } from "./deep-link";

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

describe("googleAuthFromDeepLink (1.0.3)", () => {
  test("vuelta de Google a la APK", () => {
    expect(googleAuthFromDeepLink(
      "finanzas://google-auth?code=codigo-largo-de-un-solo-uso&state=estado-1"))
      .toEqual({ code: "codigo-largo-de-un-solo-uso", state: "estado-1" });
    expect(googleAuthFromDeepLink("finanzas://google-auth?code=corto&state=x"))
      .toBeNull();
    expect(googleAuthFromDeepLink(
      "https://pablocuadrapareja911.github.io/finanzas/?code=codigo-largo-de-un-solo-uso&state=x"))
      .toBeNull();
  });
});
