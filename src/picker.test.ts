import { describe, expect, test } from "bun:test";
import { materializePrefs, pickerSections } from "./picker";
import type { Category } from "./types";

const cat = (id: number, name: string, kind: Category["kind"]): Category => ({
  id, name, kind, group: "", color: "#000", icon: "•", sheetRow: null,
  monthsCents: Array(12).fill(0), annualCents: 0, budgetCents: null,
});
const cats = [cat(1, "Comida", "expense"), cat(2, "Salario", "income"),
  cat(3, "Cine", "expense"), cat(4, "Viajes", "expense")];

describe("selector personalizable 1.0.24", () => {
  test("favoritas arriba, títulos propios en orden y ocultas fuera", () => {
    const sections = pickerSections(cats, {
      layout: "list",
      sections: [{ id: "dia", title: "Lo de cada día", categoryIds: [3, 1] }],
      hidden: [4], favorites: [2],
    });
    expect(sections.map((s) => s.title)).toEqual(
      ["Favoritas", "Lo de cada día", "Ingresos"]);
    expect(sections[1]!.cats.map((c) => c.name)).toEqual(["Cine", "Comida"]);
    expect(sections.flatMap((s) => s.cats.map((c) => c.id)))
      .not.toContain(4);
  });
  test("sin personalizar: por tipo, gastos primero", () => {
    const sections = pickerSections(cats,
      { layout: "grid", sections: [], hidden: [], favorites: [] });
    expect(sections.map((s) => s.title)).toEqual(["Gastos", "Ingresos"]);
  });
  test("materializar convierte tipos en títulos editables", () => {
    const prefs = materializePrefs(cats,
      { layout: "horizontal", sections: [], hidden: [4], favorites: [] });
    expect(prefs.layout).toBe("horizontal");
    expect(prefs.sections.map((s) => s.title)).toEqual(["Gastos", "Ingresos"]);
    expect(prefs.sections[0]!.categoryIds).toEqual([1, 3, 4]);
  });
});
