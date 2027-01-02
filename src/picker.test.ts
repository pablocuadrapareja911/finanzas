import { describe, expect, test } from "bun:test";
import { commitDragMove, DEFAULT_PICKER, materializePrefs, pickerSections } from "./picker";
import type { Category } from "./types";

const cat = (id: number, name: string, kind: Category["kind"],
  group = ""): Category => ({
  id, name, kind, group, color: "#000", icon: "•", sheetRow: null,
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
  test("sin personalizar: apartados de la hoja como en la de Rocío", () => {
    const rocio = [
      cat(1, "Salario", "income", "Ingresos"),
      cat(2, "Hipoteca / Alquiler", "expense", "Casa"),
      cat(3, "Seguro de hogar", "expense", "Casa"),
      cat(4, "Combustible / Gasolina", "expense", "Transporte"),
      cat(5, "Viajes Extraordinarios", "expense", "Transporte"),
      cat(6, "Gastos médicos", "expense", "Salud"),
      cat(7, "Comida", "expense", "Vida diaria"),
      cat(8, "Salir a comer", "expense", "Ocio"),
      cat(9, "Membresías y suscripciones", "expense",
        "Personal y Familiar"),
      cat(10, "Fondo", "saving", "Ahorros"),
    ];
    const sections = pickerSections(rocio,
      { layout: "grid", sections: [], hidden: [], favorites: [] });
    expect(sections.map((s) => s.title)).toEqual(
      ["Casa", "Transporte", "Salud", "Vida diaria", "Ocio",
        "Personal y Familiar", "Ingresos", "Ahorros"]);
    expect(sections[0]!.kind).toBe("expense");
    expect(sections[0]!.cats.map((c) => c.name))
      .toEqual(["Hipoteca / Alquiler", "Seguro de hogar"]);
    expect(sections[1]!.cats.map((c) => c.name))
      .toEqual(["Combustible / Gasolina", "Viajes Extraordinarios"]);
  });
  test("personalizado no se pisa y el resto sigue por apartado", () => {
    const rocio = [
      cat(2, "Hipoteca / Alquiler", "expense", "Casa"),
      cat(4, "Combustible / Gasolina", "expense", "Transporte"),
      cat(8, "Salir a comer", "expense", "Ocio"),
    ];
    const sections = pickerSections(rocio, {
      layout: "list",
      sections: [{ id: "dia", title: "Lo mío", categoryIds: [8, 2] }],
      hidden: [], favorites: [4],
    });
    expect(sections.map((s) => s.title))
      .toEqual(["Favoritas", "Lo mío", "Transporte"]);
    expect(sections[1]!.cats.map((c) => c.id)).toEqual([8, 2]);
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

describe("lista exacta de Rocío 2027-01-02 en el selector", () => {
  test("las 41 de Gastos, cada una en su apartado, «Otro» distinguibles", () => {
    const gastos: Array<[string, string[]]> = [
      ["Casa", ["Hipoteca / Alquiler", "Seguro de hogar",
        "Impuestos sobre la propiedad",
        "Mantenimiento y reparaciones del hogar",
        "Servicios públicos (electricidad, gas, agua)",
        "Servicios de Internet y Streaming", "Otro (Casa)",
        "Otro 2 (Casa)"]],
      ["Transporte", ["Pagos del coche", "Combustible / Gasolina",
        "Seguro de coche", "Transporte público / Viajes compartidos",
        "Mantenimiento y reparaciones", "Viajes Extraordinarios",
        "Otro (Transporte)"]],
      ["Salud", ["Seguro de salud", "Gastos médicos",
        "Odontología / Visión", "Suplementos", "Otro (Salud)"]],
      ["Vida diaria", ["Comida", "Artículos para el hogar",
        "Ropa y zapatos", "Cuidado de niños / Cuotas escolares",
        "Cuidado y suministros para mascotas"]],
      ["Ocio", ["Salir a comer", "Videojuegos", "Pasatiempos y otros",
        "Viajes / Vacaciones", "Suscripciones"]],
      ["Personal y Familiar", ["Cuidado personal",
        "Regalos y celebraciones", "Educación y desarrollo",
        "Membresías y suscripciones", "Otro (Personal y Familiar)"]],
      ["Donación", ["Contribuciones caritativas",
        "Donaciones religiosas / Diezmos", "Otro (Donación)"]],
      ["Otros", ["Retirada de efectivo", "Deuda", "Otros"]],
    ];
    let id = 0;
    const all = gastos.flatMap(([g, ss]) =>
      ss.map((s) => cat(++id, s, "expense", g)));
    const sections = pickerSections(all,
      { layout: "grid", sections: [], hidden: [], favorites: [] });
    expect(sections.map((s) => s.title)).toEqual(gastos.map(([g]) => g));
    expect(sections.map((s) => s.cats.map((c) => c.name)))
      .toEqual(gastos.map(([, ss]) => ss));
    expect(sections.flatMap((s) => s.cats)).toHaveLength(41);
  });
});

describe("arrastre fluido con el asa 1.0.28", () => {
  const secs = [
    { id: "casa", title: "Casa", categoryIds: [1, 2, 3] },
    { id: "trans", title: "Transporte", categoryIds: [4, 5] },
    { id: "vacio", title: "Lo mío", categoryIds: [] as number[] },
  ];
  test("bajar dentro del mismo título", () => {
    expect(commitDragMove(secs, 1, 0, 2)[0]!.categoryIds)
      .toEqual([2, 3, 1]);
  });
  test("subir dentro del mismo título", () => {
    expect(commitDragMove(secs, 3, 0, 0)[0]!.categoryIds)
      .toEqual([3, 1, 2]);
  });
  test("arrastrar a otro título, en su posición", () => {
    const out = commitDragMove(secs, 2, 1, 1);
    expect(out[0]!.categoryIds).toEqual([1, 3]);
    expect(out[1]!.categoryIds).toEqual([4, 2, 5]);
  });
  test("arrastrar a un título vacío y al final", () => {
    expect(commitDragMove(secs, 5, 2, 0)[2]!.categoryIds).toEqual([5]);
    expect(commitDragMove(secs, 4, 0, 99)[0]!.categoryIds)
      .toEqual([1, 2, 3, 4]);
  });
});

describe("M2/M1: solo-hoja visibles y volver a como venía", () => {
  test("categoría solo-hoja (id<0) sale en el selector", () => {
    const withSheetOnly = [...cats,
      cat(-7, "Hipoteca", "expense", "Casa")];
    const sections = pickerSections(withSheetOnly,
      { layout: "grid", sections: [], hidden: [], favorites: [] });
    expect(sections.flatMap((s) => s.cats.map((c) => c.id)))
      .toContain(-7);
    expect(sections.find((s) => s.title === "Casa")!.cats
      .map((c) => c.name)).toEqual(["Hipoteca"]);
  });
  test("tras «Volver a como venía» el borrador queda materializado", () => {
    const draft = materializePrefs(cats, { ...DEFAULT_PICKER });
    expect(draft.sections.length).toBeGreaterThan(0);
    expect(draft.sections.flatMap((s) => s.categoryIds).sort())
      .toEqual([1, 2, 3, 4]);
    expect(draft.hidden).toEqual([]);
    expect(draft.favorites).toEqual([]);
  });
});
