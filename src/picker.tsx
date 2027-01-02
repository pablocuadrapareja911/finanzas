// Selector de categorías de «+ Apuntar» muy personalizable
// (Pablo, 2027-01-02): títulos propios, orden arriba/abajo o
// arrastrando, cuadrícula / lista vertical / horizontal, ocultar
// las que no se usan y favoritas arriba. Se guarda por persona y
// hogar en el servidor (updatePickerPrefs) y se sincroniza.
import { useState } from "react";
import type { Category, FinKind, PickerPrefs } from "./types";
import { tr, trGroup, useLang } from "./i18n";
import { searchCategories } from "./fin102";

export const DEFAULT_PICKER: PickerPrefs = {
  layout: "grid", sections: [], hidden: [], favorites: [],
};
const KIND_ORDER: FinKind[] = ["expense", "income", "income_x", "saving"];
const KIND_PLURAL: Record<FinKind, string> = {
  income: "Ingresos", income_x: "Ingresos X", expense: "Gastos",
  saving: "Ahorros",
};

export interface PickerSection {
  id: string; title: string; cats: Category[]; custom: boolean;
  /** Tipo cuando el título es el apartado de la hoja (Casa…),
   * para que se sepa si es gasto, ingreso o ahorro. */
  kind?: FinKind;
}

/** Secciones a enseñar: favoritas, títulos propios en su orden y
 * el resto por tipo. Ocultas fuera (salvo personalizando). */
export function pickerSections(
  categories: Category[], prefs: PickerPrefs, includeHidden = false,
): PickerSection[] {
  const usable = categories.filter((c) => !c.archived && c.id > 0);
  const byId = new Map(usable.map((c) => [c.id, c]));
  const hidden = new Set(prefs.hidden);
  const visible = (c: Category) => includeHidden || !hidden.has(c.id);
  const placed = new Set<number>();
  const out: PickerSection[] = [];
  const favs = prefs.favorites
    .map((id) => byId.get(id)).filter((c): c is Category => Boolean(c))
    .filter(visible);
  if (favs.length) {
    out.push({ id: "__fav", title: "Favoritas", cats: favs, custom: false });
  }
  for (const sec of prefs.sections) {
    const cats = sec.categoryIds
      .map((id) => byId.get(id)).filter((c): c is Category => Boolean(c))
      .filter((c) => visible(c) && !placed.has(c.id));
    cats.forEach((c) => placed.add(c.id));
    if (cats.length || includeHidden) {
      out.push({ id: sec.id, title: sec.title, cats, custom: true });
    }
  }
  // Por defecto, como la hoja de cada persona (Rocío, 2027-01-02):
  // dentro de cada tipo, el apartado principal de la hoja (Casa,
  // Transporte, Salud…) como título y sus subcategorías debajo, en
  // el orden en que vienen de la hoja. Lo personalizado ya salió
  // arriba y no se pisa; esto es solo lo que quede sin colocar.
  for (const kind of KIND_ORDER) {
    const rest = usable.filter((c) =>
      c.kind === kind && visible(c) && !placed.has(c.id));
    const groups = new Map<string, Category[]>();
    for (const c of rest) {
      const group = c.group?.trim() || KIND_PLURAL[kind];
      const list = groups.get(group) ?? [];
      list.push(c); groups.set(group, list);
    }
    for (const [group, cats] of groups) {
      out.push({ id: `__grp_${kind}_${group}`, title: group,
        cats, custom: false, kind });
    }
  }
  return out;
}

/** Al personalizar, las secciones por tipo se materializan como
 * títulos propios para poder reordenarlas y renombrarlas. */
export function materializePrefs(
  categories: Category[], prefs: PickerPrefs,
): PickerPrefs {
  const sections = pickerSections(categories, prefs, true)
    .filter((s) => s.id !== "__fav")
    .map((s) => ({ id: s.custom ? s.id : `sec-${s.id}`,
      title: s.title, categoryIds: s.cats.map((c) => c.id) }));
  return { ...prefs, sections };
}

const move = <T,>(arr: T[], from: number, to: number): T[] => {
  if (to < 0 || to >= arr.length || from === to) return arr;
  const next = [...arr];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
};

export function CategoryPicker({ categories, prefs, onSelect, onSave }: {
  categories: Category[]; prefs: PickerPrefs;
  onSelect: (c: Category) => void;
  onSave: (p: PickerPrefs) => Promise<void>;
}) {
  useLang();
  const [search, setSearch] = useState("");
  const [customizing, setCustomizing] = useState(false);
  const [draft, setDraft] = useState<PickerPrefs>(prefs);
  const [newTitle, setNewTitle] = useState("");
  const [saving, setSaving] = useState(false);
  const [drag, setDrag] = useState<{ sec: number; idx: number } | null>(null);
  const current = customizing ? draft : prefs;
  const found = search.trim()
    ? searchCategories(categories.filter((c) => !c.archived && c.id > 0),
      search)
    : null;
  const sections = pickerSections(categories, current, customizing);

  const startCustomize = () => {
    setDraft(materializePrefs(categories, prefs));
    setCustomizing(true);
  };
  const save = async () => {
    setSaving(true);
    try {
      await onSave(draft);
      setCustomizing(false);
    } finally { setSaving(false); }
  };
  const patchSection = (i: number, fn: (ids: number[]) => number[]) =>
    setDraft((d) => ({ ...d, sections: d.sections.map((s, j) =>
      j === i ? { ...s, categoryIds: fn(s.categoryIds) } : s) }));
  const toggleIn = (key: "hidden" | "favorites", id: number) =>
    setDraft((d) => ({ ...d, [key]: d[key].includes(id)
      ? d[key].filter((x) => x !== id) : [...d[key], id] }));

  const catButton = (c: Category) => {
    if (current.layout === "list") {
      return (
        <button key={c.id} type="button" onClick={() => onSelect(c)}
          className="spring flex w-full items-center gap-3 rounded-2xl bg-[var(--surface-2)] px-4 py-3 text-left">
          <span className="text-2xl">{c.icon}</span>
          <span className="flex-1 font-bold">{c.name}</span>
          <span className="text-sm font-semibold text-[var(--dim)]">
            {trGroup(c.group)}</span>
        </button>
      );
    }
    return (
      <button key={c.id} type="button" onClick={() => onSelect(c)}
        className={`spring flex flex-col items-center gap-1 rounded-3xl bg-[var(--surface-2)] px-1 py-3 ${
          current.layout === "horizontal"
            ? "w-24 shrink-0 snap-start" : ""}`}>
        <span className="text-2xl">{c.icon}</span>
        <span className="line-clamp-2 text-center text-[13px] font-bold leading-tight">
          {c.name}</span>
      </button>
    );
  };
  const sectionCats = (cats: Category[]) => {
    if (current.layout === "list") {
      return <div className="space-y-2">{cats.map(catButton)}</div>;
    }
    if (current.layout === "horizontal") {
      return (
        <div className="flex snap-x gap-2 overflow-x-auto pb-1">
          {cats.map(catButton)}
        </div>
      );
    }
    return <div className="grid grid-cols-3 gap-2">{cats.map(catButton)}</div>;
  };

  if (!customizing) {
    return (
      <div className="space-y-5">
        <div className="flex gap-2">
          <div className="min-w-0 flex-1">
            <label className="sr-only" htmlFor="cat-search">
              {tr("Buscar categoría")}</label>
            <input id="cat-search" autoFocus value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={tr("Comida, salario, ocio…")}
              className="w-full rounded-2xl border border-[var(--border)] bg-[var(--surface-2)] px-4 py-3 font-semibold outline-none focus:border-[#6366f1]" />
          </div>
          <button type="button" onClick={startCustomize}
            className="spring shrink-0 rounded-2xl bg-[#6366f1]/12 px-4 font-extrabold text-[#6366f1]">
            {tr("Personalizar")}</button>
        </div>
        {found ? (
          found.length === 0 ? (
            <p className="font-semibold text-[var(--dim)]">
              {tr("Ninguna categoría se llama así. Prueba con otra palabra o crea una en Categorías.")}</p>
          ) : sectionCats(found)
        ) : sections.map((sec) => (
          <div key={sec.id}>
            <p className="mb-2 font-extrabold">
              {sec.id === "__fav" ? `⭐ ${tr("Favoritas")}`
                : sec.custom ? sec.title : trGroup(sec.title)}
              {!sec.custom && sec.kind && sec.title !== KIND_PLURAL[sec.kind] && (
                <span className="ml-2 text-sm font-bold text-[var(--dim)]">
                  {tr(KIND_PLURAL[sec.kind])}</span>
              )}</p>
            {sectionCats(sec.cats)}
          </div>
        ))}
        {!found && prefs.hidden.length > 0 && (
          <p className="text-center text-sm font-semibold text-[var(--dim)]">
            {tr("Tienes categorías ocultas. En «Personalizar» puedes volver a enseñarlas.")}</p>
        )}
      </div>
    );
  }

  // ---- Personalizar: sencillo, botones grandes ----
  const draftSections = pickerSections(categories, draft, true)
    .filter((s) => s.id !== "__fav");
  return (
    <div className="space-y-5">
      <p className="font-extrabold">{tr("Ponlo a tu gusto")}</p>
      <div>
        <p className="mb-2 text-sm font-bold text-[var(--dim)]">
          {tr("¿Cómo se ven las categorías?")}</p>
        <div className="grid grid-cols-3 gap-2">
          {([["grid", "Cuadrícula"], ["list", "Lista vertical"],
            ["horizontal", "Horizontal"]] as const).map(([layout, label]) => (
            <button key={layout} type="button" aria-pressed={draft.layout === layout}
              onClick={() => setDraft((d) => ({ ...d, layout }))}
              className="spring rounded-2xl px-2 py-3 font-extrabold"
              style={draft.layout === layout
                ? { background: "#6366f1", color: "#fff" }
                : { background: "var(--surface-2)" }}>
              {tr(label)}</button>
          ))}
        </div>
      </div>
      <div className="flex gap-2">
        <input value={newTitle} onChange={(e) => setNewTitle(e.target.value)}
          placeholder={tr("Título nuevo, p. ej. Lo de cada día")}
          aria-label={tr("Título nuevo")}
          className="min-w-0 flex-1 rounded-2xl border border-[var(--border)] bg-[var(--surface-2)] px-4 py-3 font-semibold outline-none focus:border-[#6366f1]" />
        <button type="button" disabled={!newTitle.trim()}
          onClick={() => {
            setDraft((d) => ({ ...d, sections: [...d.sections,
              { id: `sec-${Date.now()}`, title: newTitle.trim(),
                categoryIds: [] }] }));
            setNewTitle("");
          }}
          className="spring shrink-0 rounded-2xl bg-[#059669] px-4 font-extrabold text-white disabled:opacity-40">
          {tr("Añadir título")}</button>
      </div>
      <p className="text-sm font-semibold text-[var(--dim)]">
        {tr("Sube o baja cada categoría con las flechas, márcala con ⭐ para verla arriba del todo, ocúltala con el ojo o muévela a otro título.")}</p>
      {draftSections.map((sec, si) => (
        <div key={sec.id} className="rounded-3xl bg-[var(--surface-2)]/60 p-3">
          <div className="mb-2 flex items-center gap-2">
            <input value={draft.sections[si]?.title ?? sec.title}
              aria-label={tr("Título de la sección")}
              onChange={(e) => setDraft((d) => ({ ...d,
                sections: d.sections.map((s, j) => j === si
                  ? { ...s, title: e.target.value } : s) }))}
              className="min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-extrabold outline-none focus:border-[#6366f1]" />
            <button type="button" aria-label={tr("Subir título")}
              onClick={() => setDraft((d) => ({ ...d,
                sections: move(d.sections, si, si - 1) }))}
              className="spring h-10 w-10 shrink-0 rounded-xl bg-[var(--surface)] font-extrabold">↑</button>
            <button type="button" aria-label={tr("Bajar título")}
              onClick={() => setDraft((d) => ({ ...d,
                sections: move(d.sections, si, si + 1) }))}
              className="spring h-10 w-10 shrink-0 rounded-xl bg-[var(--surface)] font-extrabold">↓</button>
            <button type="button" aria-label={tr("Quitar título")}
              onClick={() => setDraft((d) => {
                const rest = d.sections.filter((_, j) => j !== si);
                const orphan = d.sections[si]?.categoryIds ?? [];
                if (rest.length && orphan.length) {
                  rest[0] = { ...rest[0]!,
                    categoryIds: [...rest[0]!.categoryIds, ...orphan] };
                }
                return { ...d, sections: rest };
              })}
              className="spring h-10 w-10 shrink-0 rounded-xl bg-[var(--surface)] font-extrabold">✕</button>
          </div>
          <ul className="space-y-1.5">
            {sec.cats.map((c, ci) => {
              const isFav = draft.favorites.includes(c.id);
              const isHidden = draft.hidden.includes(c.id);
              return (
                <li key={c.id} draggable
                  onDragStart={() => setDrag({ sec: si, idx: ci })}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => {
                    if (drag && drag.sec === si) {
                      patchSection(si, (ids) => move(ids, drag.idx, ci));
                    }
                    setDrag(null);
                  }}
                  className={`flex items-center gap-1.5 rounded-2xl bg-[var(--surface)] px-2 py-1.5 ${
                    isHidden ? "opacity-45" : ""}`}>
                  <span className="cursor-grab px-1 text-[var(--dim)]"
                    aria-hidden="true">⠿</span>
                  <span className="text-xl">{c.icon}</span>
                  <span className="min-w-0 flex-1 truncate font-bold">
                    {c.name}</span>
                  <button type="button" aria-label={tr("Subir")}
                    onClick={() => patchSection(si,
                      (ids) => move(ids, ci, ci - 1))}
                    className="spring h-9 w-9 shrink-0 rounded-lg bg-[var(--surface-2)] font-extrabold">↑</button>
                  <button type="button" aria-label={tr("Bajar")}
                    onClick={() => patchSection(si,
                      (ids) => move(ids, ci, ci + 1))}
                    className="spring h-9 w-9 shrink-0 rounded-lg bg-[var(--surface-2)] font-extrabold">↓</button>
                  <button type="button" aria-pressed={isFav}
                    aria-label={tr("Favorita")}
                    onClick={() => toggleIn("favorites", c.id)}
                    className="spring h-9 w-9 shrink-0 rounded-lg bg-[var(--surface-2)]">
                    {isFav ? "⭐" : "☆"}</button>
                  <button type="button" aria-pressed={isHidden}
                    aria-label={isHidden ? tr("Enseñar") : tr("Ocultar")}
                    onClick={() => toggleIn("hidden", c.id)}
                    className="spring h-9 w-9 shrink-0 rounded-lg bg-[var(--surface-2)]">
                    {isHidden ? "🙈" : "👁"}</button>
                  <select aria-label={tr("Mover a otro título")} value=""
                    onChange={(e) => {
                      const to = Number(e.target.value);
                      if (!Number.isInteger(to) || to === si) return;
                      setDraft((d) => ({ ...d, sections: d.sections.map(
                        (s, j) => j === si
                          ? { ...s, categoryIds: s.categoryIds
                              .filter((id) => id !== c.id) }
                          : j === to
                            ? { ...s, categoryIds: [...s.categoryIds, c.id] }
                            : s) }));
                    }}
                    className="h-9 w-14 shrink-0 rounded-lg bg-[var(--surface-2)] font-bold">
                    <option value="">{tr("Mover")}</option>
                    {draft.sections.map((s, j) => j !== si && (
                      <option key={s.id} value={j}>{s.title}</option>
                    ))}
                  </select>
                </li>
              );
            })}
          </ul>
          {sec.cats.length === 0 && (
            <p className="py-2 text-sm font-semibold text-[var(--dim)]">
              {tr("Sin categorías aquí todavía: mueve alguna con «Mover».")}</p>
          )}
        </div>
      ))}
      <div className="flex gap-2">
        <button type="button" onClick={() => setCustomizing(false)}
          className="spring flex-1 rounded-2xl bg-[var(--surface-2)] py-3.5 font-extrabold">
          {tr("Cancelar")}</button>
        <button type="button" disabled={saving} onClick={() => void save()}
          className="spring flex-[2] rounded-2xl bg-[#6366f1] py-3.5 font-extrabold text-white disabled:opacity-50">
          {saving ? tr("Guardando…") : tr("Guardar a mi gusto ✓")}</button>
      </div>
      <button type="button"
        onClick={() => setDraft({ ...DEFAULT_PICKER })}
        className="spring w-full rounded-2xl py-2 font-bold text-[var(--dim)]">
        {tr("Volver a como venía")}</button>
    </div>
  );
}
