// Selector de categorías de «+ Apuntar» muy personalizable
// (Pablo, 2027-01-02): títulos propios, orden arriba/abajo o
// arrastrando, cuadrícula / lista vertical / horizontal, ocultar
// las que no se usan y favoritas arriba. Se guarda por persona y
// hogar en el servidor (updatePickerPrefs) y se sincroniza.
import { useEffect, useRef, useState } from "react";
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
  // Solo-hoja (id<0) también: se puede apuntar en ellas (M2).
  const usable = categories.filter((c) => !c.archived);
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

/** Soltar el arrastre: la categoría pasa a la sección `toSec` en la
 * posición `toIdx` de esa sección sin contarla a ella (así puede
 * cambiar de título arrastrando). Las flechas siguen como alternativa. */
export function commitDragMove(
  sections: PickerPrefs["sections"], catId: number,
  toSec: number, toIdx: number,
): PickerPrefs["sections"] {
  const fromSec = sections.findIndex((s) => s.categoryIds.includes(catId));
  if (fromSec < 0 || toSec < 0 || toSec >= sections.length) return sections;
  return sections.map((s, j) => {
    const without = s.categoryIds.filter((id) => id !== catId);
    if (j !== toSec) return { ...s, categoryIds: without };
    const at = Math.max(0, Math.min(toIdx, without.length));
    return { ...s, categoryIds: [...without.slice(0, at), catId,
      ...without.slice(at)] };
  });
}

interface DragGeom {
  catId: number; fromSec: number; fromIdx: number;
  origTop: number; height: number; startContentY: number;
  sections: Array<{ top: number; bottom: number;
    rows: Array<{ top: number; mid: number; bottom: number }> }>;
}
interface DragState {
  catId: number; fromSec: number; fromIdx: number;
  toSec: number; toIdx: number; dy: number; step: number;
}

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
  const [saveError, setSaveError] = useState("");
  const [dragState, setDragState] = useState<DragState | null>(null);
  // Espejo síncrono: soltar justo tras mover confirma la última
  // posición aunque React aún no haya repintado.
  const dragStateRef = useRef<DragState | null>(null);
  const applyDragState = (next: DragState | null) => {
    dragStateRef.current = next;
    setDragState(next);
  };
  const wrapRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef(new Map<number, HTMLLIElement>());
  const secRefs = useRef(new Map<number, HTMLDivElement>());
  const geomRef = useRef<DragGeom | null>(null);
  const lastClientY = useRef(0);
  const scrollRaf = useRef(0);
  // M3: al desmontar no queda ningún rAF de auto-scroll vivo.
  useEffect(() => () => {
    cancelAnimationFrame(scrollRaf.current);
    geomRef.current = null;
    dragStateRef.current = null;
  }, []);
  const current = customizing ? draft : prefs;
  const found = search.trim()
    ? searchCategories(categories.filter((c) => !c.archived),
      search)
    : null;
  const sections = pickerSections(categories, current, customizing);

  const startCustomize = () => {
    setSaveError("");
    setDraft(materializePrefs(categories, prefs));
    setCustomizing(true);
  };
  const save = async () => {
    setSaving(true);
    setSaveError("");
    try {
      await onSave(draft);
      setCustomizing(false);
    } catch {
      // M1: si guardar falla se dice en llano y se sigue
      // personalizando, nunca en silencio.
      setSaveError(tr(
        "No se ha podido guardar tu orden. Comprueba tu conexión y vuelve a intentarlo."));
    } finally { setSaving(false); }
  };
  const patchSection = (i: number, fn: (ids: number[]) => number[]) =>
    setDraft((d) => ({ ...d, sections: d.sections.map((s, j) =>
      j === i ? { ...s, categoryIds: fn(s.categoryIds) } : s) }));
  const toggleIn = (key: "hidden" | "favorites", id: number) =>
    setDraft((d) => ({ ...d, [key]: d[key].includes(id)
      ? d[key].filter((x) => x !== id) : [...d[key], id] }));

  // Arrastre fluido con el asa ⠿ (Pablo, 2027-01-02, como IronBlaze):
  // mantener pulsado y mover arriba/abajo, también entre títulos.
  // La fila sigue el dedo, las vecinas se apartan deslizando y al
  // soltar encaja. Pointer Events: vale iPhone, Android y web.
  const contentY = (clientY: number) => {
    const wrap = wrapRef.current;
    return wrap ? clientY - wrap.getBoundingClientRect().top : clientY;
  };
  const updateDrag = (clientY: number) => {
    const g = geomRef.current;
    if (!g) return;
    const dy = contentY(clientY) - g.startContentY;
    const center = g.origTop + g.height / 2 + dy;
    let toSec = g.sections.findIndex(
      (s) => center >= s.top && center <= s.bottom);
    if (toSec < 0) {
      toSec = center < g.sections[0]!.top ? 0 : g.sections.length - 1;
      let best = Infinity;
      g.sections.forEach((s, j) => {
        const d = center < s.top ? s.top - center : center - s.bottom;
        if (d < best) { best = d; toSec = j; }
      });
    }
    const rows = g.sections[toSec]!.rows;
    let toIdx = 0;
    rows.forEach((r, i) => {
      if (toSec === g.fromSec && i === g.fromIdx) return;
      if (r.mid < center) toIdx++;
    });
    const prev = dragStateRef.current;
    if (prev && (prev.toSec !== toSec || prev.toIdx !== toIdx)) {
      navigator.vibrate?.(8);
    }
    applyDragState({ catId: g.catId, fromSec: g.fromSec,
      fromIdx: g.fromIdx, toSec, toIdx, dy, step: g.height + 6 });
  };
  const scrollerOf = (el: HTMLElement): HTMLElement | null => {
    let node: HTMLElement | null = el.parentElement;
    while (node) {
      const oy = getComputedStyle(node).overflowY;
      if ((oy === "auto" || oy === "scroll")
        && node.scrollHeight > node.clientHeight + 4) return node;
      node = node.parentElement;
    }
    return null;
  };
  const autoScroll = (handle: HTMLElement) => {
    cancelAnimationFrame(scrollRaf.current);
    const tick = () => {
      if (!geomRef.current) return;
      const sc = scrollerOf(handle);
      const view = sc ? sc.getBoundingClientRect()
        : { top: 0, bottom: innerHeight };
      const y = lastClientY.current;
      let delta = 0;
      if (y < view.top + 72) delta = -Math.ceil((view.top + 72 - y) / 6);
      else if (y > view.bottom - 72) {
        delta = Math.ceil((y - (view.bottom - 72)) / 6);
      }
      if (delta !== 0) {
        if (sc) sc.scrollTop += delta; else scrollBy(0, delta);
        updateDrag(y);
      }
      scrollRaf.current = requestAnimationFrame(tick);
    };
    scrollRaf.current = requestAnimationFrame(tick);
  };
  const startDrag = (e: React.PointerEvent<HTMLElement>,
    si: number, ci: number, catId: number,
    draftSections: PickerSection[]) => {
    if (e.button !== undefined && e.button !== 0) return;
    const wrap = wrapRef.current;
    const row = rowRefs.current.get(catId);
    if (!wrap || !row) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const wrapTop = wrap.getBoundingClientRect().top;
    const sections = draftSections.map((sec, j) => {
      const box = secRefs.current.get(j);
      const rect = box?.getBoundingClientRect();
      return {
        top: rect ? rect.top - wrapTop : 0,
        bottom: rect ? rect.bottom - wrapTop : 0,
        rows: sec.cats.map((c) => {
          const r = rowRefs.current.get(c.id)?.getBoundingClientRect();
          const top = r ? r.top - wrapTop : 0;
          const h = r ? r.height : 0;
          return { top, mid: top + h / 2, bottom: top + h };
        }),
      };
    });
    const rect = row.getBoundingClientRect();
    geomRef.current = {
      catId, fromSec: si, fromIdx: ci,
      origTop: rect.top - wrapTop, height: rect.height,
      startContentY: contentY(e.clientY), sections,
    };
    lastClientY.current = e.clientY;
    navigator.vibrate?.(12);
    applyDragState({ catId, fromSec: si, fromIdx: ci, toSec: si,
      toIdx: ci, dy: 0, step: rect.height + 6 });
    autoScroll(e.currentTarget);
  };
  const endDrag = (commit: boolean) => {
    cancelAnimationFrame(scrollRaf.current);
    const g = geomRef.current;
    geomRef.current = null;
    const prev = dragStateRef.current;
    if (!g || !commit || !prev) { applyDragState(null); return; }
    // M3: el movimiento se confirma en el borrador ANTES de
    // animar el encaje. Antes se animaba primero y se confirmaba
    // 160 ms después con un temporizador: si la pantalla se
    // cerraba en ese hueco, el movimiento se perdía.
    setDraft((d) => ({ ...d, sections: commitDragMove(
      d.sections, g.catId, prev.toSec, prev.toIdx) }));
    applyDragState(null);
  };
  const rowShift = (si: number, ci: number, catId: number): number => {
    const d = dragState;
    if (!d || d.catId === catId) return 0;
    if (d.fromSec === d.toSec) {
      if (si !== d.fromSec) return 0;
      if (d.toIdx > d.fromIdx && ci > d.fromIdx && ci <= d.toIdx) {
        return -d.step;
      }
      if (d.toIdx < d.fromIdx && ci >= d.toIdx && ci < d.fromIdx) {
        return d.step;
      }
      return 0;
    }
    if (si === d.fromSec && ci > d.fromIdx) return -d.step;
    if (si === d.toSec && ci >= d.toIdx) return d.step;
    return 0;
  };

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
    <div className="relative space-y-5" ref={wrapRef}>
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
        {tr("Mantén pulsado ⠿ y arrastra cada categoría arriba o abajo, también a otro título. O usa las flechas, márcala con ⭐ para verla arriba del todo y ocúltala con el ojo.")}</p>
      {draftSections.map((sec, si) => (
        <div key={sec.id} ref={(el) => {
            if (el) secRefs.current.set(si, el);
            else secRefs.current.delete(si);
          }}
          className="rounded-3xl bg-[var(--surface-2)]/60 p-3">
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
              const dragging = dragState?.catId === c.id;
              const shift = dragging ? dragState.dy
                : rowShift(si, ci, c.id);
              return (
                <li key={c.id} ref={(el) => {
                    if (el) rowRefs.current.set(c.id, el);
                    else rowRefs.current.delete(c.id);
                  }}
                  style={{
                    transform: shift
                      ? `translateY(${shift}px)${dragging ? " scale(1.02)" : ""}`
                      : undefined,
                    transition: dragging
                      ? "none" : "transform 160ms ease",
                    zIndex: dragging ? 20 : undefined,
                    position: dragging ? "relative" : undefined,
                    boxShadow: dragging
                      ? "0 12px 28px rgba(0,0,0,.28)" : undefined,
                  }}
                  className={`flex items-center gap-1.5 rounded-2xl bg-[var(--surface)] px-2 py-1.5 ${
                    isHidden && !dragging ? "opacity-45" : ""}`}>
                  <span role="button" aria-label={tr("Arrastrar para mover")}
                    onPointerDown={(e) =>
                      startDrag(e, si, ci, c.id, draftSections)}
                    onPointerMove={(e) => {
                      if (!geomRef.current) return;
                      lastClientY.current = e.clientY;
                      updateDrag(e.clientY);
                    }}
                    onPointerUp={() => endDrag(true)}
                    onPointerCancel={() => endDrag(false)}
                    className="-my-1.5 cursor-grab touch-none select-none px-2 py-2.5 text-lg text-[var(--dim)] active:cursor-grabbing">
                    ⠿</span>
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
      {saveError && (
        <p role="alert" className="rounded-2xl bg-[#db2777]/10 p-3 font-bold text-[#db2777]">
          {saveError}</p>
      )}
      <div className="flex gap-2">
        <button type="button" onClick={() => setCustomizing(false)}
          className="spring flex-1 rounded-2xl bg-[var(--surface-2)] py-3.5 font-extrabold">
          {tr("Cancelar")}</button>
        <button type="button" disabled={saving} onClick={() => void save()}
          className="spring flex-[2] rounded-2xl bg-[#6366f1] py-3.5 font-extrabold text-white disabled:opacity-50">
          {saving ? tr("Guardando…") : tr("Guardar a mi gusto ✓")}</button>
      </div>
      <button type="button"
        onClick={() => {
          // M1: materializar el borrador por defecto para que
          // títulos, flechas y «Mover» sigan funcionando tras
          // volver a como venía (con sections: [] no había
          // sección real que tocar).
          setSaveError("");
          setDraft(materializePrefs(categories, { ...DEFAULT_PICKER }));
        }}
        className="spring w-full rounded-2xl py-2 font-bold text-[var(--dim)]">
        {tr("Volver a como venía")}</button>
    </div>
  );
}
