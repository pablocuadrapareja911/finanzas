// Finanzas: Inicio / Meses / Categorías / Gráficas / Ajustes.
// Bonita, clara y sencilla: números grandes, un color vivo por
// sección (paleta Home Stuff), pocas cosas por pantalla y apuntar
// un gasto en dos toques (categoría en Inicio -> importe -> Guardar).
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, APP_VERSION } from "./api";
import { AccountSection, useAuth } from "./auth";
import type { Category, Dashboard, FinKind, Goal, Tab } from "./types";
import {
  fmtFor, MONTHS, MONTHS_SHORT, newIdempotencyKey, PALETTE,
  parseAmount, SECTION_COLORS, todayKey,
} from "./lib";
import { AnimatedMoney, Card, Icon, ICONS, ProgressBar, SectionTitle } from "./ui";
import {
  ExpenseDonut, IncomeVsExpense, LeisureChart, SavingsChart,
} from "./charts";
import {
  HOUSEHOLD_CHANGED_EVENT, ownerKeyFor, readStartupSnapshot,
  writeStartupSnapshot,
} from "./startup-cache";
import { useBodyScrollLock } from "./scroll-lock";

const TABS: Array<{ id: Tab; label: string }> = [
  { id: "inicio", label: "Inicio" }, { id: "meses", label: "Meses" },
  { id: "categorias", label: "Categorías" },
  { id: "graficas", label: "Gráficas" }, { id: "ajustes", label: "Ajustes" },
];
const KIND_LABEL: Record<FinKind, string> = {
  income: "Ingreso", income_x: "Ingreso X", expense: "Gasto", saving: "Ahorro",
};
const GROUPS = ["Ingresos", "Ingresos X", "Ahorros", "Casa", "Transporte",
  "Salud", "Vida diaria", "Ocio", "Personal y Familiar", "Donación", "Otros"];

export function App() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>("inicio");
  const [year, setYear] = useState(() => new Date().getFullYear());
  const [flash, setFlash] = useState("");
  const [addFor, setAddFor] = useState<Category | null | "picker">(null);
  const flashTimer = useRef<number | undefined>(undefined);
  const showFlash = (msg: string) => {
    setFlash(msg);
    window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setFlash(""), 4200);
  };

  const ownerKey = ownerKeyFor(user);
  const cached = useMemo(
    () => readStartupSnapshot(window.localStorage, ownerKey)?.dashboard,
    [ownerKey]);
  const query = useQuery({
    queryKey: ["dashboard", year],
    queryFn: () => api.getDashboard({ year }),
    initialData: cached && cached.year === year ? cached : undefined,
    initialDataUpdatedAt: 0,
  });
  const data = query.data;
  useEffect(() => {
    if (query.data && ownerKey) {
      writeStartupSnapshot(window.localStorage, {
        dashboard: query.data, ownerKey, savedAt: Date.now(),
      });
    }
  }, [query.data, ownerKey]);
  useEffect(() => {
    const onChange = () => void queryClient.invalidateQueries();
    window.addEventListener(HOUSEHOLD_CHANGED_EVENT, onChange);
    return () => window.removeEventListener(HOUSEHOLD_CHANGED_EVENT, onChange);
  }, [queryClient]);

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["dashboard"] });
  const visibleTabs = TABS.filter((t) =>
    !data || data.settings.visibleSections.includes(t.id) || t.id === "ajustes");
  const activeTab = visibleTabs.some((t) => t.id === tab) ? tab : (visibleTabs[0]?.id ?? "ajustes");
  const currency = data?.settings.currency ?? "EUR";
  const fmt = fmtFor(currency);
  const nowMonth = year === new Date().getFullYear()
    ? new Date().getMonth() + 1 : 12;

  return (
    <div className="min-h-dvh bg-[var(--bg)] text-[var(--text)]">
      <header className="mx-auto flex w-full max-w-3xl items-center gap-3 px-4 pb-2 pt-[max(1rem,env(safe-area-inset-top))]">
        <div className="flex h-11 w-11 items-center justify-center rounded-2xl text-xl font-extrabold text-white shadow-lg"
          style={{ background: "linear-gradient(145deg,#6366f1,#7c3aed)" }}>€</div>
        <div className="flex-1">
          <h1 className="text-xl font-extrabold leading-tight tracking-tight">Finanzas</h1>
          <p className="text-xs font-semibold text-[var(--dim)]">
            {data?.mode === "sheet"
              ? "Conectada a tu hoja de Google"
              : "Sin hoja: tus datos en el servidor"}
          </p>
        </div>
        <div className="flex items-center gap-1 rounded-full bg-[var(--surface-2)] p-1">
          <button type="button" aria-label="Año anterior"
            className="spring h-9 w-9 rounded-full font-extrabold"
            onClick={() => setYear((y) => y - 1)}>‹</button>
          <span className="min-w-12 text-center font-extrabold">{year}</span>
          <button type="button" aria-label="Año siguiente"
            className="spring h-9 w-9 rounded-full font-extrabold"
            onClick={() => setYear((y) => y + 1)}>›</button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl space-y-4 px-4 pb-32 pt-2">
        {query.isLoading && !data && (
          <Card><p className="py-8 text-center text-lg font-bold">
            Abriendo tus finanzas…</p>
            <p className="text-center text-sm text-[var(--dim)]">
              El servidor gratuito puede tardar un poco en despertar.</p></Card>
        )}
        {query.isError && !data && (
          <Card color="#db2777">
            <p className="font-bold">No he podido cargar tus finanzas.</p>
            <p className="mt-1 text-sm text-[var(--dim)]">
              {query.error instanceof Error ? query.error.message : "Inténtalo otra vez."}</p>
            <button type="button" onClick={() => void query.refetch()}
              className="spring mt-4 w-full rounded-2xl py-3 font-bold text-white"
              style={{ background: "#6366f1" }}>Reintentar</button>
          </Card>
        )}
        {data && (
          <div key={activeTab} className="anim-tab space-y-4">
            {data.warnings.map((w) => (
              <div key={w} role="alert"
                className="anim-rise rounded-[22px] bg-[#d97706]/12 p-4 text-sm font-semibold">
                ⚠️ {w}
              </div>
            ))}
            {activeTab === "inicio" && (
              <Inicio data={data} nowMonth={nowMonth} fmt={fmt}
                onAdd={(c) => setAddFor(c)} onFlash={showFlash}
                invalidate={invalidate} />
            )}
            {activeTab === "meses" && (
              <Meses data={data} nowMonth={nowMonth} fmt={fmt} />
            )}
            {activeTab === "categorias" && (
              <Categorias data={data} nowMonth={nowMonth} fmt={fmt}
                onAdd={(c) => setAddFor(c)} onFlash={showFlash}
                invalidate={invalidate} />
            )}
            {activeTab === "graficas" && (
              <>
                <IncomeVsExpense months={data.months} currency={currency}
                  currentMonth={nowMonth} />
                <ExpenseDonut categories={data.categories} currency={currency} />
                <SavingsChart months={data.months} currency={currency} />
                <LeisureChart budgetCents={data.summary.leisureBudgetCents}
                  spentCents={data.summary.leisureSpentCents}
                  balanceCents={data.summary.leisureBalanceCents}
                  leisurePct={data.settings.leisurePct} currency={currency} />
              </>
            )}
            {activeTab === "ajustes" && (
              <Ajustes data={data} fmt={fmt} onFlash={showFlash}
                invalidate={invalidate} />
            )}
          </div>
        )}
      </main>

      <button type="button" aria-label="Apuntar un gasto o ingreso"
        onClick={() => setAddFor("picker")}
        className="spring fixed bottom-24 right-5 z-40 flex h-16 w-16 items-center justify-center rounded-full text-white shadow-[0_12px_30px_rgba(99,102,241,0.45)]"
        style={{ background: "linear-gradient(145deg,#6366f1,#7c3aed)" }}>
        <Icon path={ICONS.plus} size={30} />
      </button>

      <nav aria-label="Secciones"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-[var(--border)] bg-[var(--surface)]/92 pb-[env(safe-area-inset-bottom)] backdrop-blur">
        <div className="mx-auto flex max-w-3xl">
          {visibleTabs.map((t) => {
            const active = t.id === activeTab;
            const color = SECTION_COLORS[t.id];
            return (
              <button key={t.id} type="button" onClick={() => setTab(t.id)}
                aria-current={active ? "page" : undefined}
                className="spring flex flex-1 flex-col items-center gap-0.5 py-2.5 text-[11px] font-bold"
                style={{ color: active ? color : "var(--dim)" }}>
                <span className={active ? "anim-nav-pop" : ""}>
                  <Icon path={ICONS[t.id]} size={24} /></span>
                {t.label}
                <span className="h-1 w-6 rounded-full"
                  style={{ background: active ? color : "transparent" }} />
              </button>
            );
          })}
        </div>
      </nav>

      {addFor !== null && data && (
        <AddEntrySheet data={data}
          initial={addFor === "picker" ? null : addFor}
          onClose={() => setAddFor(null)}
          onDone={(msg) => { setAddFor(null); showFlash(msg); void invalidate(); }} />
      )}
      {flash && (
        <div role="status"
          className="anim-island fixed inset-x-4 bottom-44 z-50 mx-auto max-w-md rounded-full bg-[#14141c] px-5 py-3.5 text-center font-bold text-white shadow-2xl">
          {flash}
        </div>
      )}
    </div>
  );
}

type Fmt = (cents: number) => string;
type SectionProps = {
  data: Dashboard; nowMonth: number; fmt: Fmt;
  onAdd: (c: Category) => void; onFlash: (m: string) => void;
  invalidate: () => Promise<unknown>;
};

function Inicio({ data, nowMonth, fmt, onAdd, onFlash, invalidate }: SectionProps) {
  const s = data.summary;
  const month = data.months[nowMonth - 1]!;
  const currency = data.settings.currency;
  const quick = data.categories
    .filter((c) => c.kind === "expense")
    .sort((a, b) => b.annualCents - a.annualCents).slice(0, 8);
  const undo = useMutation({
    mutationFn: (entryId: number) => api.undoEntry({ entryId }),
    onSuccess: () => { onFlash("Apunte deshecho"); void invalidate(); },
    onError: (e) => onFlash(e instanceof Error ? e.message : "No se ha podido deshacer"),
  });
  return (
    <>
      <section className="anim-rise overflow-hidden rounded-[28px] p-6 text-white shadow-[0_16px_40px_rgba(99,102,241,0.35)]"
        style={{ background: "linear-gradient(140deg,#6366f1,#7c3aed 70%)" }}>
        <p className="font-bold text-white/80">Ahorrado en {data.year}</p>
        <AnimatedMoney cents={s.savingsCents} currency={currency}
          className="block text-5xl font-extrabold tracking-tight" />
        <p className="mt-2 font-semibold text-white/85">
          {MONTHS[nowMonth - 1]}: {fmt(month.balanceCents)} de balance
        </p>
      </section>

      <div className="grid grid-cols-2 gap-3">
        <Card color="#059669" delay={60} className="!p-4">
          <p className="text-sm font-bold text-[#059669]">Ingresos {data.year}</p>
          <AnimatedMoney cents={s.incomeCents + s.incomeXCents} currency={currency}
            className="block text-2xl font-extrabold" />
          <p className="text-xs text-[var(--dim)]">
            Trabajo {fmt(s.incomeCents)} · X {fmt(s.incomeXCents)}</p>
        </Card>
        <Card color="#db2777" delay={120} className="!p-4">
          <p className="text-sm font-bold text-[#db2777]">Gastos {data.year}</p>
          <AnimatedMoney cents={s.expenseCents} currency={currency}
            className="block text-2xl font-extrabold" />
          <p className="text-xs text-[var(--dim)]">
            {MONTHS[nowMonth - 1]}: {fmt(month.expenseCents)}</p>
        </Card>
      </div>

      <Card color="#d97706" delay={180}>
        <SectionTitle color="#d97706">Tu ocio ({data.settings.leisurePct}%)</SectionTitle>
        <div className="flex items-baseline gap-2">
          <AnimatedMoney cents={s.leisureBalanceCents} currency={currency}
            className="text-4xl font-extrabold tracking-tight" />
          <span className="font-semibold text-[var(--dim)]">
            {s.leisureBalanceCents < 0 ? "por encima" : "te quedan"}</span>
        </div>
        <div className="mt-3">
          <ProgressBar color={s.leisureBalanceCents < 0 ? "#db2777" : "#d97706"}
            height={14}
            pct={(s.leisureBudgetCents + s.incomeXCents) > 0
              ? (s.leisureSpentCents / (s.leisureBudgetCents + s.incomeXCents)) * 100 : 0} />
        </div>
        <p className="mt-2 text-sm text-[var(--dim)]">
          Consumido {fmt(s.leisureSpentCents)} de {fmt(s.leisureBudgetCents + s.incomeXCents)} permitidos
        </p>
      </Card>

      <Card color="#6366f1" delay={240}>
        <SectionTitle color="#6366f1">Apuntar en dos toques</SectionTitle>
        <div className="grid grid-cols-4 gap-2">
          {quick.map((c, i) => (
            <button key={c.id} type="button" onClick={() => onAdd(c)}
              className="spring anim-pop flex flex-col items-center gap-1 rounded-3xl bg-[var(--surface-2)] px-1 py-3"
              style={{ animationDelay: `${i * 50}ms` }}
              aria-label={`Apuntar gasto en ${c.name}`}>
              <span className="flex h-11 w-11 items-center justify-center rounded-2xl text-xl"
                style={{ background: `${c.color}22` }}>{c.icon}</span>
              <span className="line-clamp-2 text-center text-[11px] font-bold leading-tight">
                {c.name}</span>
            </button>
          ))}
        </div>
      </Card>

      {data.goals.length > 0 && (
        <Card color="#059669" delay={300}>
          <SectionTitle color="#059669">Metas de ahorro</SectionTitle>
          <div className="space-y-4">
            {data.goals.map((g) => <GoalRow key={g.id} goal={g} fmt={fmt} />)}
          </div>
        </Card>
      )}

      <Card color="#0284c7" delay={360}>
        <SectionTitle color="#0284c7">Últimos apuntes</SectionTitle>
        {data.entries.length === 0 ? (
          <p className="text-[var(--dim)]">
            Aún no hay apuntes. Toca una categoría de arriba o el botón +.</p>
        ) : (
          <ul className="divide-y divide-[var(--border)]">
            {data.entries.slice(0, 10).map((e) => (
              <li key={e.id} className="flex items-center gap-3 py-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl text-lg"
                  style={{ background: `${e.categoryColor ?? "#6366f1"}22` }}>
                  {e.categoryIcon ?? "•"}</span>
                <div className="min-w-0 flex-1">
                  <p className={`truncate font-bold ${e.undone ? "line-through opacity-50" : ""}`}>
                    {e.categoryName ?? "Apunte"}{e.note ? ` · ${e.note}` : ""}</p>
                  <p className="text-xs text-[var(--dim)]">
                    {e.date}{e.sheetCell ? ` · celda ${e.sheetCell} de tu hoja` : ""}
                    {e.undone ? " · deshecho" : ""}</p>
                </div>
                <span className="font-extrabold"
                  style={{ color: e.kind === "expense" ? "#db2777" : "#059669" }}>
                  {e.kind === "expense" ? "−" : "+"}{fmt(e.amountCents)}</span>
                {!e.undone && (
                  <button type="button" disabled={undo.isPending}
                    onClick={() => undo.mutate(e.id)}
                    className="spring rounded-full bg-[var(--surface-2)] px-3 py-1.5 text-xs font-bold">
                    Deshacer</button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

function GoalRow({ goal, fmt }: { goal: Goal; fmt: Fmt }) {
  const pct = goal.targetCents > 0 ? (goal.savedCents / goal.targetCents) * 100 : 0;
  return (
    <div>
      <div className="mb-1.5 flex items-center gap-2">
        <span className="text-xl">{goal.icon}</span>
        <span className="flex-1 font-bold">{goal.name}</span>
        <span className="font-extrabold" style={{ color: goal.color }}>
          {fmt(goal.savedCents)}</span>
        <span className="text-sm text-[var(--dim)]">de {fmt(goal.targetCents)}</span>
      </div>
      <ProgressBar pct={pct} color={goal.color} />
      {goal.deadline && (
        <p className="mt-1 text-xs text-[var(--dim)]">Para el {goal.deadline}</p>)}
    </div>
  );
}

function Meses({ data, nowMonth, fmt }: { data: Dashboard; nowMonth: number; fmt: Fmt }) {
  const [selected, setSelected] = useState(nowMonth);
  const month = data.months[selected - 1]!;
  const cats = data.categories
    .map((c) => ({ c, amount: c.monthsCents[selected - 1] ?? 0 }))
    .filter((x) => x.amount !== 0)
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
  return (
    <>
      <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4">
        {data.months.map((m, i) => {
          const active = m.month === selected;
          const color = m.balanceCents >= 0 ? "#059669" : "#db2777";
          return (
            <button key={m.month} type="button" onClick={() => setSelected(m.month)}
              aria-pressed={active}
              className="spring anim-rise rounded-[22px] p-3.5 text-left shadow-[0_6px_20px_rgba(20,20,60,0.07)]"
              style={{ animationDelay: `${i * 40}ms`,
                background: active ? color : "var(--surface)",
                color: active ? "#fff" : "var(--text)",
                borderTop: `5px solid ${color}` }}>
              <p className="font-extrabold">{MONTHS_SHORT[i]}
                {m.month === nowMonth ? " ·" : ""}</p>
              <p className="mt-1 text-lg font-extrabold leading-tight">
                {fmt(m.balanceCents)}</p>
              <p className={`text-[11px] font-semibold ${active ? "text-white/85" : "text-[var(--dim)]"}`}>
                ↑{fmt(m.incomeCents + m.incomeXCents)} ↓{fmt(m.expenseCents)}</p>
            </button>
          );
        })}
      </div>
      <Card color="#0284c7" delay={120}>
        <SectionTitle color="#0284c7">
          {MONTHS[selected - 1]} {data.year}</SectionTitle>
        <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          {[
            ["Ingresos", month.incomeCents + month.incomeXCents, "#059669"],
            ["Gastos", month.expenseCents, "#db2777"],
            ["Ocio", month.leisureCents, "#d97706"],
            ["Balance", month.balanceCents, "#6366f1"],
          ].map(([label, value, color]) => (
            <div key={label as string} className="rounded-2xl bg-[var(--surface-2)] p-3">
              <p className="font-bold" style={{ color: color as string }}>{label}</p>
              <p className="text-xl font-extrabold">{fmt(value as number)}</p>
            </div>
          ))}
        </div>
        {cats.length === 0 ? (
          <p className="mt-4 text-[var(--dim)]">Sin movimientos este mes.</p>
        ) : (
          <ul className="mt-4 divide-y divide-[var(--border)]">
            {cats.map(({ c, amount }, i) => (
              <li key={c.id} className="anim-rise flex items-center gap-3 py-2.5"
                style={{ animationDelay: `${i * 35}ms` }}>
                <span className="flex h-9 w-9 items-center justify-center rounded-xl"
                  style={{ background: `${c.color}22` }}>{c.icon}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-bold">{c.name}</p>
                  <p className="text-xs text-[var(--dim)]">{c.group} · {KIND_LABEL[c.kind]}</p>
                </div>
                <span className="font-extrabold"
                  style={{ color: c.kind === "expense" ? "#db2777" : "#059669" }}>
                  {fmt(amount)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

function Categorias({ data, nowMonth, fmt, onAdd, onFlash, invalidate }: SectionProps) {
  const [editing, setEditing] = useState<Category | null>(null);
  const [creating, setCreating] = useState(false);
  const groups = useMemo(() => {
    const map = new Map<string, Category[]>();
    for (const c of data.categories) {
      const list = map.get(c.group) ?? [];
      list.push(c); map.set(c.group, list);
    }
    return [...map.entries()];
  }, [data.categories]);
  return (
    <>
      <button type="button" onClick={() => setCreating(true)}
        className="spring w-full rounded-[22px] py-4 text-lg font-extrabold text-white shadow-lg"
        style={{ background: "linear-gradient(140deg,#db2777,#7c3aed)" }}>
        + Nueva categoría tuya
      </button>
      {groups.map(([group, cats], gi) => {
        const color = cats[0]?.color ?? "#6366f1";
        const total = cats.reduce((s, c) => s + c.annualCents, 0);
        return (
          <Card key={group} color={color} delay={gi * 70}>
            <SectionTitle color={color} action={
              <span className="font-extrabold">{fmt(total)}</span>}>
              {group}</SectionTitle>
            <ul className="divide-y divide-[var(--border)]">
              {cats.map((c) => {
                const monthAmount = c.monthsCents[nowMonth - 1] ?? 0;
                return (
                  <li key={c.id} className="py-3">
                    <div className="flex items-center gap-3">
                      <button type="button" onClick={() => onAdd(c)}
                        aria-label={`Apuntar en ${c.name}`}
                        className="spring flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-xl"
                        style={{ background: `${c.color}22` }}>{c.icon}</button>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-bold">{c.name}</p>
                        <p className="text-xs text-[var(--dim)]">
                          {MONTHS[nowMonth - 1]}: {fmt(monthAmount)}
                          {c.sheetRow ? ` · fila ${c.sheetRow} de tu hoja` : " · solo en la app"}
                        </p>
                      </div>
                      <span className="font-extrabold">{fmt(c.annualCents)}</span>
                      <button type="button" onClick={() => setEditing(c)}
                        className="spring rounded-full bg-[var(--surface-2)] px-3 py-1.5 text-xs font-bold">
                        Editar</button>
                    </div>
                    {c.budgetCents !== null && (
                      <div className="mt-2 pl-14">
                        <ProgressBar color={monthAmount > c.budgetCents ? "#db2777" : c.color}
                          height={9}
                          pct={c.budgetCents > 0 ? (monthAmount / c.budgetCents) * 100 : 0} />
                        <p className="mt-1 text-xs font-semibold text-[var(--dim)]">
                          Presupuesto {fmt(c.budgetCents)}/mes
                          {monthAmount > c.budgetCents
                            ? ` · te pasas por ${fmt(monthAmount - c.budgetCents)}`
                            : ` · te quedan ${fmt(c.budgetCents - monthAmount)}`}
                        </p>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </Card>
        );
      })}
      {(editing || creating) && (
        <CategorySheet data={data} category={editing}
          onClose={() => { setEditing(null); setCreating(false); }}
          onDone={(msg) => {
            setEditing(null); setCreating(false); onFlash(msg); void invalidate();
          }} />
      )}
    </>
  );
}

function SheetShell({ title, color, onClose, children }: {
  title: string; color: string; onClose: () => void;
  children: React.ReactNode;
}) {
  useBodyScrollLock(true);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center">
      <button type="button" aria-label="Cerrar" onClick={onClose}
        className="sheet-backdrop anim-fade absolute inset-0 bg-black/45" />
      <div role="dialog" aria-label={title}
        className="sheet-panel anim-sheet relative max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-[30px] bg-[var(--surface)] p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:rounded-[30px]">
        <div className="mx-auto mb-4 h-1.5 w-12 rounded-full bg-[var(--surface-2)]" />
        <h2 className="mb-4 text-2xl font-extrabold tracking-tight"
          style={{ color }}>{title}</h2>
        {children}
      </div>
    </div>
  );
}

const inputCls = "w-full rounded-2xl border-2 border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-lg font-semibold outline-none focus:border-[#6366f1]";
const labelCls = "mb-1.5 block text-sm font-bold text-[var(--dim)]";

function AddEntrySheet({ data, initial, onClose, onDone }: {
  data: Dashboard; initial: Category | null;
  onClose: () => void; onDone: (msg: string) => void;
}) {
  const [category, setCategory] = useState<Category | null>(initial);
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(todayKey());
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const idem = useRef(newIdempotencyKey());
  const save = useMutation({
    mutationFn: () => api.addEntry({
      categoryId: category!.id, amountCents: parseAmount(amount),
      date, note: note.trim(), idempotencyKey: idem.current,
    }),
    onSuccess: (res) => onDone(res.duplicated
      ? "Ya estaba apuntado (no se ha duplicado)"
      : data.mode === "sheet"
        ? `Apuntado en tu hoja, celda ${res.entry.sheetCell}`
        : "Apuntado ✓"),
    onError: (e) => setError(e instanceof Error ? e.message : "No se ha podido apuntar"),
  });
  const submit = () => {
    if (!category) { setError("Elige una categoría."); return; }
    const cents = parseAmount(amount);
    if (!Number.isFinite(cents) || cents === 0) {
      setError("Pon un importe, por ejemplo 12,50."); return;
    }
    setError(""); save.mutate();
  };
  return (
    <SheetShell title={category ? `${category.icon} ${category.name}` : "Apuntar"}
      color={category?.color ?? "#6366f1"} onClose={onClose}>
      {!category ? (
        <div className="space-y-5">
          {(["expense", "income", "income_x", "saving"] as FinKind[]).map((kind) => (
            <div key={kind}>
              <p className="mb-2 font-extrabold">{KIND_LABEL[kind]}s</p>
              <div className="grid grid-cols-3 gap-2">
                {data.categories.filter((c) => c.kind === kind).map((c) => (
                  <button key={c.id} type="button" onClick={() => setCategory(c)}
                    className="spring flex flex-col items-center gap-1 rounded-3xl bg-[var(--surface-2)] px-1 py-3">
                    <span className="text-2xl">{c.icon}</span>
                    <span className="line-clamp-2 text-center text-[11px] font-bold leading-tight">
                      {c.name}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-4">
          <button type="button" onClick={() => setCategory(null)}
            className="spring text-sm font-bold text-[#6366f1]">
            ‹ Cambiar de categoría ({category.group})</button>
          <div>
            <label className={labelCls} htmlFor="fin-amount">Importe</label>
            <input id="fin-amount" autoFocus inputMode="decimal" value={amount}
              onChange={(e) => setAmount(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") submit(); }}
              placeholder="0,00" className={`${inputCls} text-center !text-5xl font-extrabold`} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls} htmlFor="fin-date">Fecha</label>
              <input id="fin-date" type="date" value={date}
                onChange={(e) => setDate(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label className={labelCls} htmlFor="fin-note">Nota (opcional)</label>
              <input id="fin-note" value={note} maxLength={200}
                onChange={(e) => setNote(e.target.value)}
                placeholder="p. ej. compra semanal" className={inputCls} />
            </div>
          </div>
          {data.mode === "sheet" && (
            <p className="rounded-2xl bg-[var(--surface-2)] p-3 text-sm font-semibold">
              Se sumará a la celda del mes de «{category.name}» en tu hoja.
              Las fórmulas de tu hoja no se tocan.</p>
          )}
          {error && <p role="alert" className="rounded-2xl bg-[#db2777]/10 p-3 font-bold text-[#db2777]">{error}</p>}
          <button type="button" disabled={save.isPending} onClick={submit}
            className="spring w-full rounded-[22px] py-4 text-xl font-extrabold text-white shadow-lg disabled:opacity-50"
            style={{ background: `linear-gradient(140deg, ${category.color}, ${category.color}bb)` }}>
            {save.isPending ? "Apuntando…" : "Guardar"}
          </button>
        </div>
      )}
    </SheetShell>
  );
}

function CategorySheet({ data, category, onClose, onDone }: {
  data: Dashboard; category: Category | null;
  onClose: () => void; onDone: (msg: string) => void;
}) {
  const [name, setName] = useState(category?.name ?? "");
  const [kind, setKind] = useState<FinKind>(category?.kind ?? "expense");
  const [group, setGroup] = useState(category?.group ?? "Ocio");
  const [color, setColor] = useState(category?.color ?? "#db2777");
  const [icon, setIcon] = useState(category?.icon ?? "⭐");
  const [budget, setBudget] = useState(
    category?.budgetCents != null ? String(category.budgetCents / 100).replace(".", ",") : "");
  const [error, setError] = useState("");
  const save = useMutation({
    mutationFn: async () => {
      if (!name.trim()) throw new Error("Pon un nombre a la categoría.");
      let id = category?.id;
      let warning: string | null = null;
      if (category) {
        await api.updateCategory({ id: category.id, name: name.trim(), color, icon });
      } else {
        const res = await api.createCategory({
          name: name.trim(), kind, group, color, icon: icon || "⭐" });
        id = res.category.id; warning = res.warning;
      }
      const cents = budget.trim() ? parseAmount(budget) : null;
      if (budget.trim() && !Number.isFinite(cents)) {
        throw new Error("El presupuesto no parece un importe válido.");
      }
      await api.setBudget({ categoryId: id!, monthlyCents: cents });
      return warning;
    },
    onSuccess: (warning) => onDone(warning ?? "Categoría guardada ✓"),
    onError: (e) => setError(e instanceof Error ? e.message : "No se ha podido guardar"),
  });
  const remove = useMutation({
    mutationFn: () => api.deleteCategory({ id: category!.id }),
    onSuccess: () => onDone("Categoría borrada de la app (tu hoja no se toca)"),
    onError: (e) => setError(e instanceof Error ? e.message : "No se ha podido borrar"),
  });
  return (
    <SheetShell title={category ? "Editar categoría" : "Nueva categoría"}
      color={color} onClose={onClose}>
      <div className="space-y-4">
        <div className="flex gap-3">
          <div className="w-24">
            <label className={labelCls} htmlFor="cat-icon">Icono</label>
            <input id="cat-icon" value={icon} maxLength={8}
              onChange={(e) => setIcon(e.target.value)}
              className={`${inputCls} text-center !text-2xl`} />
          </div>
          <div className="flex-1">
            <label className={labelCls} htmlFor="cat-name">Nombre</label>
            <input id="cat-name" value={name} maxLength={60} autoFocus={!category}
              onChange={(e) => setName(e.target.value)} className={inputCls} />
          </div>
        </div>
        {!category && (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls} htmlFor="cat-kind">Tipo</label>
              <select id="cat-kind" value={kind} className={inputCls}
                onChange={(e) => setKind(e.target.value as FinKind)}>
                {(Object.keys(KIND_LABEL) as FinKind[]).map((k) => (
                  <option key={k} value={k}>{KIND_LABEL[k]}</option>))}
              </select>
            </div>
            <div>
              <label className={labelCls} htmlFor="cat-group">Grupo</label>
              <select id="cat-group" value={group} className={inputCls}
                onChange={(e) => setGroup(e.target.value)}>
                {GROUPS.map((g) => <option key={g} value={g}>{g}</option>)}
              </select>
            </div>
          </div>
        )}
        <div>
          <span className={labelCls}>Color</span>
          <div className="flex flex-wrap gap-2">
            {PALETTE.map((c) => (
              <button key={c} type="button" aria-label={`Color ${c}`}
                onClick={() => setColor(c)}
                className="spring h-11 w-11 rounded-full"
                style={{ background: c,
                  outline: color === c ? "3px solid var(--text)" : "none",
                  outlineOffset: 2 }} />
            ))}
            <input type="color" aria-label="Color a tu gusto" value={color}
              onChange={(e) => setColor(e.target.value)}
              className="h-11 w-11 cursor-pointer rounded-full border-0 bg-transparent" />
          </div>
        </div>
        <div>
          <label className={labelCls} htmlFor="cat-budget">
            Presupuesto al mes (opcional)</label>
          <input id="cat-budget" inputMode="decimal" value={budget}
            onChange={(e) => setBudget(e.target.value)}
            placeholder="Sin presupuesto" className={inputCls} />
        </div>
        {data.mode === "sheet" && !category && (
          <p className="rounded-2xl bg-[var(--surface-2)] p-3 text-sm font-semibold">
            Si en ese grupo queda una fila «Otro» libre en tu hoja, la
            categoría la usará y sus apuntes irán a la hoja.</p>
        )}
        {error && <p role="alert" className="rounded-2xl bg-[#db2777]/10 p-3 font-bold text-[#db2777]">{error}</p>}
        <button type="button" disabled={save.isPending} onClick={() => save.mutate()}
          className="spring w-full rounded-[22px] py-4 text-xl font-extrabold text-white shadow-lg disabled:opacity-50"
          style={{ background: color }}>
          {save.isPending ? "Guardando…" : "Guardar categoría"}</button>
        {category && (
          <button type="button" disabled={remove.isPending}
            onClick={() => remove.mutate()}
            className="spring w-full py-2 font-bold text-[#db2777]">
            Borrar esta categoría de la app</button>
        )}
      </div>
    </SheetShell>
  );
}

function Ajustes({ data, fmt, onFlash, invalidate }: {
  data: Dashboard; fmt: Fmt; onFlash: (m: string) => void;
  invalidate: () => Promise<unknown>;
}) {
  const settings = data.settings;
  const update = useMutation({
    mutationFn: api.updateFinSettings,
    onSuccess: () => { void invalidate(); },
    onError: (e) => onFlash(e instanceof Error ? e.message : "No se ha podido guardar"),
  });
  const [sheetUrl, setSheetUrl] = useState("");
  const [sheetCode, setSheetCode] = useState("");
  const [sheetMsg, setSheetMsg] = useState("");
  const [goalName, setGoalName] = useState("");
  const [goalTarget, setGoalTarget] = useState("");
  const connect = useMutation({
    mutationFn: () => api.connectSheet({ urlOrId: sheetUrl.trim(), year: data.year }),
    onSuccess: (res) => { setSheetMsg(res.message); void invalidate(); },
    onError: (e) => setSheetMsg(e instanceof Error ? e.message : "No se ha podido conectar"),
  });
  const verify = useMutation({
    mutationFn: () => api.verifySheetConnection({ code: sheetCode.trim() }),
    onSuccess: (res) => { setSheetMsg(res.message); setSheetCode(""); void invalidate(); },
    onError: (e) => setSheetMsg(e instanceof Error ? e.message : "Código no válido"),
  });
  const disconnect = useMutation({
    mutationFn: () => api.disconnectSheet(),
    onSuccess: (res) => { setSheetMsg(res.message ?? "Desconectada"); void invalidate(); },
    onError: (e) => setSheetMsg(e instanceof Error ? e.message : "No se ha podido desconectar"),
  });
  const refreshSheet = useMutation({
    mutationFn: () => api.getDashboard({ year: data.year, forceSheetRefresh: true }),
    onSuccess: () => { onFlash("Hoja releída ✓"); void invalidate(); },
    onError: (e) => onFlash(e instanceof Error ? e.message : "No se ha podido leer la hoja"),
  });
  const createGoal = useMutation({
    mutationFn: () => {
      const target = parseAmount(goalTarget);
      if (!goalName.trim() || !Number.isFinite(target) || target <= 0) {
        throw new Error("Pon nombre y objetivo, por ejemplo «Viaje» y 1.000.");
      }
      return api.createGoal({ name: goalName.trim(), targetCents: target });
    },
    onSuccess: () => {
      setGoalName(""); setGoalTarget(""); onFlash("Meta creada 🎯"); void invalidate();
    },
    onError: (e) => onFlash(e instanceof Error ? e.message : "No se ha podido crear la meta"),
  });
  const goalAction = useMutation({
    mutationFn: async (args: { id: number; addCents?: number }): Promise<unknown> =>
      args.addCents !== undefined
        ? api.updateGoal(args) : api.deleteGoal({ id: args.id }),
    onSuccess: () => { void invalidate(); },
    onError: (e) => onFlash(e instanceof Error ? e.message : "No se ha podido"),
  });
  const exportData = useMutation({
    mutationFn: () => api.exportFinanzas({ year: data.year }),
    onSuccess: (res) => {
      const blob = new Blob([res.backup], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = `finanzas-${data.year}.json`; a.click();
      URL.revokeObjectURL(url);
      onFlash("Copia descargada ✓");
    },
    onError: (e) => onFlash(e instanceof Error ? e.message : "No se ha podido exportar"),
  });
  const sheet = data.sheet;
  return (
    <>
      <Card color="#ea580c">
        <SectionTitle color="#ea580c">A tu gusto</SectionTitle>
        <div className="space-y-5">
          <div>
            <span className={labelCls}>Moneda</span>
            <div className="flex gap-2">
              {(["EUR", "USD", "GBP", "NOK"] as const).map((c) => (
                <button key={c} type="button"
                  onClick={() => update.mutate({ currency: c })}
                  className="spring flex-1 rounded-2xl py-3 font-extrabold"
                  style={settings.currency === c
                    ? { background: "#ea580c", color: "#fff" }
                    : { background: "var(--surface-2)" }}>{c}</button>
              ))}
            </div>
          </div>
          <div>
            <label className={labelCls} htmlFor="leisure-pct">
              Ocio: {settings.leisurePct}% de tus ingresos de trabajo
              (más ingresos X)</label>
            <input id="leisure-pct" type="range" min={0} max={50} step={1}
              value={settings.leisurePct} className="w-full accent-[#d97706]"
              onChange={(e) => update.mutate({ leisurePct: Number(e.target.value) })} />
            <div className="flex justify-between text-xs font-bold text-[var(--dim)]">
              <span>0%</span><span>20% (tu hoja)</span><span>50%</span></div>
          </div>
          <div>
            <span className={labelCls}>Secciones visibles</span>
            <div className="flex flex-wrap gap-2">
              {TABS.map((t) => {
                const on = settings.visibleSections.includes(t.id);
                return (
                  <button key={t.id} type="button" aria-pressed={on}
                    disabled={t.id === "ajustes"}
                    onClick={() => update.mutate({
                      visibleSections: on
                        ? settings.visibleSections.filter((s) => s !== t.id)
                        : [...settings.visibleSections, t.id],
                    })}
                    className="spring rounded-full px-4 py-2.5 font-bold disabled:opacity-60"
                    style={on
                      ? { background: SECTION_COLORS[t.id], color: "#fff" }
                      : { background: "var(--surface-2)", color: "var(--dim)" }}>
                    {t.label}</button>
                );
              })}
            </div>
            <p className="mt-2 text-xs text-[var(--dim)]">
              Ajustes siempre se queda, para poder volver a encender el resto.</p>
          </div>
        </div>
      </Card>

      <Card color="#059669" delay={80}>
        <SectionTitle color="#059669">Tu Google Sheet</SectionTitle>
        {data.mode === "sheet" ? (
          <div className="space-y-3">
            <p className="font-semibold">
              ✅ Conectada{sheet.year ? ` (año ${sheet.year})` : ""}. La app enseña
              lo que dice tu hoja y cada apunte se suma en su celda del mes,
              sin tocar tus fórmulas.</p>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" disabled={refreshSheet.isPending}
                onClick={() => refreshSheet.mutate()}
                className="spring rounded-2xl py-3 font-bold text-white disabled:opacity-50"
                style={{ background: "#059669" }}>
                {refreshSheet.isPending ? "Leyendo…" : "Releer mi hoja"}</button>
              <button type="button" disabled={disconnect.isPending}
                onClick={() => disconnect.mutate()}
                className="spring rounded-2xl bg-[var(--surface-2)] py-3 font-bold text-[#db2777]">
                Desconectar</button>
            </div>
          </div>
        ) : !sheet.configured ? (
          <p className="leading-relaxed text-[var(--dim)]">
            Ahora mismo funcionas <strong className="text-[var(--text)]">sin hoja</strong>:
            tus datos se guardan en el servidor y la app va igual de bien.
            La conexión con Google Sheets está preparada y se activa en cuanto
            se ponga la clave de la cuenta de servicio en el servidor
            (pasos en el informe de publicación). Entonces podrás conectar
            tu hoja y la app enseñará sus números tal cual.</p>
        ) : (
          <div className="space-y-4">
            <ol className="list-decimal space-y-2 pl-5 font-semibold leading-relaxed">
              <li>Abre tu hoja de Google → Compartir → añade este correo como
                <strong> Editor</strong> (desmarca «Notificar»):
                <span className="mt-1 flex items-center gap-2">
                  <code className="min-w-0 flex-1 break-all rounded-xl bg-[var(--surface-2)] px-3 py-2 text-sm">
                    {sheet.serviceEmail}</code>
                  <button type="button" className="spring shrink-0 rounded-xl px-3 py-2 font-bold text-white"
                    style={{ background: "#059669" }}
                    onClick={() => {
                      void navigator.clipboard?.writeText(sheet.serviceEmail ?? "")
                        .then(() => onFlash("Correo copiado ✓"))
                        .catch(() => onFlash("No se ha podido copiar"));
                    }}>Copiar</button>
                </span></li>
              <li>Pega aquí el enlace de tu hoja:</li>
            </ol>
            <input value={sheetUrl} onChange={(e) => setSheetUrl(e.target.value)}
              placeholder="https://docs.google.com/spreadsheets/d/…"
              className={inputCls} aria-label="Enlace de tu hoja de Google" />
            <button type="button" disabled={connect.isPending || !sheetUrl.trim()}
              onClick={() => connect.mutate()}
              className="spring w-full rounded-[22px] py-4 text-lg font-extrabold text-white disabled:opacity-50"
              style={{ background: "#059669" }}>
              {connect.isPending ? "Conectando…" : "Conectar mi hoja"}</button>
            {(sheet.pending || sheetMsg) && (
              <div className="space-y-3 rounded-[22px] bg-[var(--surface-2)] p-4">
                <p className="font-semibold">
                  En tu hoja ha aparecido una pestaña nueva,
                  «_conexion_app», con un código. Escríbelo aquí:</p>
                <div className="flex gap-2">
                  <input value={sheetCode} maxLength={12}
                    onChange={(e) => setSheetCode(e.target.value.toUpperCase())}
                    placeholder="CÓDIGO" aria-label="Código de conexión de tu hoja"
                    className={`${inputCls} text-center !text-2xl font-extrabold tracking-[0.3em]`} />
                  <button type="button" disabled={verify.isPending || sheetCode.trim().length < 4}
                    onClick={() => verify.mutate()}
                    className="spring shrink-0 rounded-2xl px-5 font-extrabold text-white disabled:opacity-50"
                    style={{ background: "#6366f1" }}>Vale</button>
                </div>
              </div>
            )}
          </div>
        )}
        {sheetMsg && <p role="status" className="mt-3 rounded-2xl bg-[var(--surface-2)] p-3 font-semibold">{sheetMsg}</p>}
      </Card>

      <Card color="#0284c7" delay={160}>
        <SectionTitle color="#0284c7">Metas de ahorro</SectionTitle>
        <div className="space-y-4">
          {data.goals.map((g) => (
            <div key={g.id}>
              <GoalRow goal={g} fmt={fmt} />
              <div className="mt-2 flex gap-2">
                {[1000, 5000].map((cents) => (
                  <button key={cents} type="button"
                    onClick={() => goalAction.mutate({ id: g.id, addCents: cents })}
                    className="spring rounded-full px-3 py-1.5 text-xs font-bold text-white"
                    style={{ background: g.color }}>
                    + {fmt(cents)}</button>
                ))}
                <button type="button"
                  onClick={() => goalAction.mutate({ id: g.id })}
                  className="spring rounded-full bg-[var(--surface-2)] px-3 py-1.5 text-xs font-bold text-[#db2777]">
                  Borrar meta</button>
              </div>
            </div>
          ))}
          <div className="grid grid-cols-[1fr_8rem] gap-2">
            <input value={goalName} onChange={(e) => setGoalName(e.target.value)}
              placeholder="Nombre, p. ej. Viaje" maxLength={60}
              aria-label="Nombre de la meta" className={inputCls} />
            <input value={goalTarget} onChange={(e) => setGoalTarget(e.target.value)}
              placeholder="1.000" inputMode="decimal"
              aria-label="Objetivo de la meta" className={inputCls} />
          </div>
          <button type="button" disabled={createGoal.isPending}
            onClick={() => createGoal.mutate()}
            className="spring w-full rounded-[22px] py-3.5 font-extrabold text-white disabled:opacity-50"
            style={{ background: "#0284c7" }}>+ Nueva meta</button>
        </div>
      </Card>

      <Card color="#7c3aed" delay={240}>
        <SectionTitle color="#7c3aed">Tus datos</SectionTitle>
        <button type="button" disabled={exportData.isPending}
          onClick={() => exportData.mutate()}
          className="spring w-full rounded-[22px] py-3.5 font-extrabold text-white disabled:opacity-50"
          style={{ background: "#7c3aed" }}>
          Descargar copia de {data.year} (JSON)</button>
        <p className="mt-3 text-center text-xs text-[var(--dim)]">
          Finanzas v{APP_VERSION} · app y web al unísono · todo gratis</p>
      </Card>

      <AccountSection onFlash={onFlash} />
    </>
  );
}
