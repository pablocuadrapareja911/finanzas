// Finanzas: Inicio / Meses / Categorías / Gráficas / Ajustes.
// Bonita, clara y sencilla: números grandes, un color vivo por
// sección (paleta Home Stuff), pocas cosas por pantalla y apuntar
// un gasto en dos toques (categoría en Inicio -> importe -> Guardar).
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError, APP_VERSION } from "./api";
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
  HOUSEHOLD_CHANGED_EVENT, ownerKeyFor, readActiveHouseholdId,
  readStartupSnapshot, writeStartupSnapshot,
} from "./startup-cache";
import {
  buildClientExport, canUndoEntry, canWriteDashboard,
  categoryAmountDisplay, CONNECT_SHEET_WARNING, DELETE_CATEGORY_WARNING,
  DISCONNECT_SHEET_WARNING, entryDisplay, inheritedMoneyFromWarning,
  isArchivedCategory, isMissingYearTabError,
  knownSheetYears, missingSheetYear, serverBackupLooksComplete,
  sheetRowMessage, validateBudgetText, validateEntryAmount,
  validateEntryDate,
} from "./fin101";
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
  const [activeHouseholdId, setActiveHouseholdId] = useState<string | null>(
    () => readActiveHouseholdId(window.localStorage, ownerKey));
  const cached = useMemo(
    () => readStartupSnapshot(
      window.localStorage, ownerKey, activeHouseholdId)?.dashboard,
    [ownerKey, activeHouseholdId]);
  const query = useQuery({
    queryKey: ["dashboard", ownerKey, activeHouseholdId, year],
    queryFn: () => api.getDashboard({ year }),
    initialData: cached && cached.year === year
      && (activeHouseholdId === null
        || String(cached.householdId) === activeHouseholdId)
      ? cached : undefined,
    initialDataUpdatedAt: 0,
  });
  const data = query.data;
  useEffect(() => {
    if (query.data && ownerKey) {
      writeStartupSnapshot(window.localStorage, {
        dashboard: query.data, ownerKey,
        householdId: query.data.householdId, savedAt: Date.now(),
      });
    }
  }, [query.data, ownerKey]);
  useEffect(() => {
    const onChange = () => {
      // Cambio de hogar: fuera el panel anterior de pantalla y de
      // caché antes de pedir el nuevo (nunca pintar el otro hogar).
      setActiveHouseholdId(readActiveHouseholdId(window.localStorage, ownerKey));
      queryClient.removeQueries({ queryKey: ["dashboard"] });
      void queryClient.invalidateQueries();
    };
    window.addEventListener(HOUSEHOLD_CHANGED_EVENT, onChange);
    return () => window.removeEventListener(HOUSEHOLD_CHANGED_EVENT, onChange);
  }, [queryClient, ownerKey]);

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["dashboard"] });
  const visibleTabs = TABS.filter((t) =>
    !data || data.settings.visibleSections.includes(t.id) || t.id === "ajustes");
  const activeTab = visibleTabs.some((t) => t.id === tab) ? tab : (visibleTabs[0]?.id ?? "ajustes");
  const currency = data?.settings.currency ?? "EUR";
  const fmt = fmtFor(currency);
  const nowMonth = year === new Date().getFullYear()
    ? new Date().getMonth() + 1 : 12;
  const canWrite = canWriteDashboard(data);
  const sectionProps = {
    nowMonth, fmt, onFlash: showFlash, invalidate,
    canWrite, meId: user?.id ?? null,
    isOwner: data?.isOwner === true
      || (data?.ownerId != null && user != null
        && String(data.ownerId) === String(user.id)),
  };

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
        {query.isError && !data && activeTab !== "ajustes" && (
          <Card color="#db2777">
            <p className="font-bold">No he podido cargar tus finanzas.</p>
            <p className="mt-1 text-sm text-[var(--dim)]">
              {query.error instanceof Error ? query.error.message : "Inténtalo otra vez."}</p>
            <button type="button" onClick={() => void query.refetch()}
              className="spring mt-4 w-full rounded-2xl py-3 font-bold text-white"
              style={{ background: "#6366f1" }}>Reintentar</button>
            <button type="button" onClick={() => setTab("ajustes")}
              className="spring mt-2 w-full rounded-2xl bg-[var(--surface-2)] py-3 font-bold">
              Ir a Ajustes</button>
          </Card>
        )}
        {query.isError && !data && activeTab === "ajustes" && (
          <AjustesSinPanel
            error={query.error instanceof Error ? query.error.message : ""}
            year={year} onFlash={showFlash} invalidate={invalidate}
            onRetry={() => void query.refetch()} />
        )}
        {data && (
          <div key={activeTab} className="anim-tab space-y-4">
            <YearTabBanner data={data} onFlash={showFlash}
              invalidate={invalidate} canWrite={canWrite} />
            {!canWrite && (
              <div role="status" className="rounded-[22px] bg-[#0284c7]/12 p-4 text-sm font-semibold">
                Estás en modo «solo mirar» en este hogar: puedes verlo todo,
                pero no apuntar ni borrar. Quien creó el hogar puede
                cambiar tu nivel en Ajustes → Cuenta.
              </div>
            )}
            {data.warnings
              .filter((w) => w !== data.sheetError?.message)
              .map((w) => (
              <div key={w} role="alert"
                className="anim-rise rounded-[22px] bg-[#d97706]/12 p-4 text-sm font-semibold">
                ⚠️ {w}
              </div>
            ))}
            {activeTab === "inicio" && (
              <Inicio data={data} {...sectionProps}
                onAdd={(c) => setAddFor(c)} />
            )}
            {activeTab === "meses" && (
              <Meses data={data} nowMonth={nowMonth} fmt={fmt} />
            )}
            {activeTab === "categorias" && (
              <Categorias data={data} {...sectionProps}
                onAdd={(c) => setAddFor(c)} />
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
                invalidate={invalidate} canWrite={canWrite} />
            )}
          </div>
        )}
      </main>

      {canWrite && data && (
      <button type="button" aria-label="Apuntar un gasto o ingreso"
        onClick={() => setAddFor("picker")}
        className="spring fixed bottom-24 right-5 z-40 flex h-16 w-16 items-center justify-center rounded-full text-white shadow-[0_12px_30px_rgba(99,102,241,0.45)]"
        style={{ background: "linear-gradient(145deg,#6366f1,#7c3aed)" }}>
        <Icon path={ICONS.plus} size={30} />
      </button>
      )}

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
  canWrite: boolean; meId: number | string | null; isOwner: boolean;
};

function YearTabBanner({ data, onFlash, invalidate, canWrite }: {
  data: Dashboard; onFlash: (m: string) => void;
  invalidate: () => Promise<unknown>; canWrite: boolean;
}) {
  const missing = missingSheetYear(data);
  const sheetError = data.sheetError ?? null;
  const create = useMutation({
    mutationFn: () => api.createSheetYearTab({ year: missing! }),
    onSuccess: (res) => {
      onFlash(res.message ?? `Pestaña ${missing} creada en tu hoja ✓`);
      void invalidate();
    },
    onError: (e) => onFlash(e instanceof Error ? e.message
      : "No se ha podido crear la pestaña"),
  });
  const disconnect = useMutation({
    mutationFn: () => api.disconnectSheet(),
    onSuccess: (res) => {
      onFlash(res.message ?? "Hoja desconectada");
      void invalidate();
    },
    onError: (e) => onFlash(e instanceof Error ? e.message
      : "No se ha podido desconectar la hoja"),
  });
  if (missing === null && !sheetError) return null;
  const canCreate = missing !== null
    && (sheetError ? sheetError.canCreateYearTab : true);
  const canDisconnect = sheetError?.canDisconnect === true
    && (data.sheet.canDisconnect ?? canWrite);
  return (
    <div role="alert" className="anim-rise rounded-[22px] bg-[#d97706]/14 p-4">
      <p className="font-bold">
        {missing !== null
          ? `🎉 Año nuevo: falta la pestaña ${missing} en tu hoja`
          : "⚠️ No he podido leer tu hoja"}</p>
      <p className="mt-1 text-sm font-semibold">
        {sheetError?.message
          ?? `Tu hoja todavía no tiene la pestaña de ${missing}. Créala aquí y la app seguirá apuntando en el año nuevo sin tocar tus fórmulas.`}
        {sheetError
          ? " El resto de la app sigue funcionando: metas, ajustes y apuntes están abajo."
          : ""}</p>
      {canCreate && (canWrite ? (
        <button type="button" disabled={create.isPending}
          onClick={() => create.mutate()}
          className="spring mt-3 w-full rounded-2xl py-3 font-extrabold text-white disabled:opacity-50"
          style={{ background: "#059669" }}>
          {create.isPending ? "Creando…" : `Crear pestaña ${missing}`}</button>
      ) : (
        <p className="mt-2 text-sm font-semibold">
          Pide a quien puede apuntar que la cree desde Ajustes.</p>
      ))}
      {canDisconnect && (
        <button type="button" disabled={disconnect.isPending}
          onClick={() => disconnect.mutate()}
          className="spring mt-2 w-full rounded-2xl bg-[var(--surface)] py-3 font-extrabold text-[#db2777] disabled:opacity-50">
          {disconnect.isPending ? "Desconectando…" : "Desconectar hoja"}</button>
      )}
    </div>
  );
}

function AjustesSinPanel({ error, year, onFlash, invalidate, onRetry }: {
  error: string; year: number; onFlash: (m: string) => void;
  invalidate: () => Promise<unknown>; onRetry: () => void;
}) {
  // Ajustes accesible aunque el panel falle (p. ej. año sin pestaña).
  const missing = isMissingYearTabError(error) ?? year + 1;
  const create = useMutation({
    mutationFn: () => api.createSheetYearTab({ year: missing }),
    onSuccess: (res) => {
      onFlash(res.message ?? `Pestaña ${missing} creada en tu hoja ✓`);
      void invalidate(); onRetry();
    },
    onError: (e) => onFlash(e instanceof Error ? e.message
      : "No se ha podido crear la pestaña"),
  });
  return (
    <>
      <Card color="#db2777">
        <SectionTitle color="#db2777">Ajustes</SectionTitle>
        <p className="font-semibold">
          El panel no ha podido cargar{error ? `: ${error}` : "."}</p>
        <p className="mt-1 text-sm text-[var(--dim)]">
          Si es porque falta la pestaña del año nuevo en tu hoja, créala
          aquí. Tu cuenta y tus hogares siguen abajo, en Ajustes.</p>
        <button type="button" disabled={create.isPending}
          onClick={() => create.mutate()}
          className="spring mt-4 w-full rounded-2xl py-3.5 font-extrabold text-white disabled:opacity-50"
          style={{ background: "#059669" }}>
          {create.isPending ? "Creando…" : `Crear pestaña ${missing}`}</button>
        <button type="button" onClick={onRetry}
          className="spring mt-2 w-full rounded-2xl bg-[var(--surface-2)] py-3 font-bold">
          Reintentar cargar el panel</button>
        <p className="mt-3 text-center text-xs text-[var(--dim)]">
          Finanzas v{APP_VERSION}</p>
      </Card>
      <AccountSection onFlash={onFlash} />
    </>
  );
}

function Inicio({ data, nowMonth, fmt, onAdd, onFlash, invalidate, canWrite, meId, isOwner }: SectionProps) {
  const s = data.summary;
  const month = data.months[nowMonth - 1]!;
  const currency = data.settings.currency;
  const quick = data.categories
    .filter((c) => c.kind === "expense" && !isArchivedCategory(c))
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

      {canWrite && (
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

      )}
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
            Aún no hay apuntes.{canWrite ? " Toca una categoría de arriba o el botón +." : ""}</p>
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
                {(() => { const d = entryDisplay(e.kind, e.amountCents); return (
                <span className="font-extrabold" style={{ color: d.color }}>
                  {d.sign}{fmt(d.absCents)}
                  {d.isRefund ? " devolución" : ""}</span>); })()}
                {canUndoEntry(e, { id: meId, isOwner, canWrite }) && (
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
                  <p className={`truncate font-bold ${isArchivedCategory(c) ? "opacity-60" : ""}`}>
                    {c.name}{isArchivedCategory(c) ? " · archivada" : ""}</p>
                  <p className="text-xs text-[var(--dim)]">{c.group} · {KIND_LABEL[c.kind]}</p>
                </div>
                {(() => { const d = categoryAmountDisplay(c.kind, amount); return (
                <span className="font-extrabold" style={{ color: d.color }}>
                  {d.sign}{fmt(d.absCents)}</span>); })()}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

function Categorias({ data, nowMonth, fmt, onAdd, onFlash, invalidate, canWrite }: SectionProps) {
  const [editing, setEditing] = useState<Category | null>(null);
  const [creating, setCreating] = useState(false);
  const [assigning, setAssigning] = useState<Category | null>(null);
  // Servidor 1.0.1: archivadas dentro de categories con archived.
  // deletedCategories/deleted solo tolerancia de un servidor viejo.
  const deletedCats = [...new Map([
    ...(data.deletedCategories ?? []),
    ...data.categories.filter(isArchivedCategory),
  ].map((c) => [c.id, c])).values()];
  const groups = useMemo(() => {
    const map = new Map<string, Category[]>();
    for (const c of data.categories.filter((x) => !isArchivedCategory(x))) {
      const list = map.get(c.group) ?? [];
      list.push(c); map.set(c.group, list);
    }
    return [...map.entries()];
  }, [data.categories]);
  return (
    <>
      {canWrite && (
      <button type="button" onClick={() => setCreating(true)}
        className="spring w-full rounded-[22px] py-4 text-lg font-extrabold text-white shadow-lg"
        style={{ background: "linear-gradient(140deg,#db2777,#7c3aed)" }}>
        + Nueva categoría tuya
      </button>
      )}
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
                      <button type="button" disabled={!canWrite}
                        onClick={() => onAdd(c)}
                        aria-label={`Apuntar en ${c.name}`}
                        className="spring flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-xl"
                        style={{ background: `${c.color}22` }}>{c.icon}</button>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-bold">{c.name}</p>
                        <p className="text-xs text-[var(--dim)]">
                          {MONTHS[nowMonth - 1]}: {fmt(monthAmount)}
                          {data.mode === "sheet"
                            ? c.sheetRow ? ` · fila ${c.sheetRow} de tu hoja`
                              : " · sin fila en tu hoja (solo en la app)"
                            : " · solo en la app"}
                        </p>
                      </div>
                      {(() => { const d = categoryAmountDisplay(c.kind, c.annualCents); return (
                      <span className="font-extrabold" style={{ color: d.color }}>
                        {d.sign}{fmt(d.absCents)}</span>); })()}
                      {canWrite && data.mode === "sheet" && !c.sheetRow && (
                        <button type="button" onClick={() => setAssigning(c)}
                          className="spring rounded-full px-3 py-1.5 text-xs font-bold text-white"
                          style={{ background: "#059669" }}>
                          Asignar fila</button>
                      )}
                      {canWrite && (
                      <button type="button" onClick={() => setEditing(c)}
                        className="spring rounded-full bg-[var(--surface-2)] px-3 py-1.5 text-xs font-bold">
                        Editar</button>
                      )}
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
      {deletedCats.length > 0 && (
        <Card color="#6b7280">
          <SectionTitle color="#6b7280">Categorías archivadas</SectionTitle>
          <p className="mb-2 text-sm font-semibold text-[var(--dim)]">
            Ya no se puede apuntar en ellas, pero su dinero histórico
            sigue contando en tus totales.</p>
          <ul className="divide-y divide-[var(--border)]">
            {deletedCats.map((c) => (
              <li key={`del-${c.id}`} className="flex items-center gap-3 py-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl opacity-60"
                  style={{ background: `${c.color}22` }}>{c.icon}</span>
                <span className="min-w-0 flex-1 truncate font-bold opacity-70">
                  {c.name} · archivada</span>
                <span className="font-extrabold">{fmt(c.annualCents)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {assigning && (
        <AssignRowSheet category={assigning} currency={data.settings.currency}
          onClose={() => setAssigning(null)}
          onDone={(msg) => {
            setAssigning(null); onFlash(msg); void invalidate();
          }} />
      )}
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

function AssignRowSheet({ category, currency, onClose, onDone }: {
  category: Category; currency: Dashboard["settings"]["currency"];
  onClose: () => void; onDone: (msg: string) => void;
}) {
  // Servidor 1.0.1: assignCategorySheetRow elige la fila «Otro» libre
  // del mismo grupo y tipo; el cliente no pide números de fila. Si la
  // fila libre ya tiene dinero, el servidor lo dice (no_free_sheet_row
  // con el importe) y solo se hereda confirmándolo aquí.
  const [error, setError] = useState("");
  const [inheritedCents, setInheritedCents] = useState<number | null>(null);
  const fmt = fmtFor(currency);
  const save = useMutation({
    mutationFn: (inheritExistingMoney: boolean) =>
      api.assignCategorySheetRow({
        categoryId: category.id, inheritExistingMoney }),
    onSuccess: (res) => onDone(res.warning
      ?? (res.alreadyAssigned
        ? `«${category.name}» ya tenía la fila ${res.sheetRow} de tu hoja ✓`
        : `«${category.name}» ya apunta a la fila ${res.sheetRow} de tu hoja ✓`)),
    onError: (e) => {
      const cents = e instanceof ApiError
        && e.code === "no_free_sheet_row"
        ? inheritedMoneyFromWarning(e.message) : null;
      if (cents !== null) { setInheritedCents(cents); setError(""); return; }
      setError(e instanceof Error ? e.message
        : "No se ha podido asignar la fila");
    },
  });
  return (
    <SheetShell title={`Asignar fila a «${category.name}»`} color="#059669"
      onClose={onClose}>
      <div className="space-y-4">
        <p className="font-semibold">
          Esta categoría está solo en la app porque no tenía fila en tu
          hoja. El servidor buscará una fila «Otro» libre de{" "}
          {category.group} / {KIND_LABEL[category.kind]} y sus apuntes
          irán a esa fila. Si esa fila ya tuviera dinero, te avisaremos
          antes de quedártelo.</p>
        {inheritedCents !== null && (
          <div role="alert" className="rounded-[22px] bg-[#d97706]/14 p-4">
            <p className="font-bold">⚠️ Esa fila ya tenía dinero</p>
            <p className="mt-1 text-sm font-semibold">
              La fila «Otro» libre de {category.group} /{" "}
              {KIND_LABEL[category.kind]} ya tenía {fmt(inheritedCents)}{" "}
              apuntados en tu hoja este año. Si se la asignas a
              «{category.name}», ese dinero pasará a contar como de
              esta categoría. ¿Te lo quedas así?</p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button type="button" disabled={save.isPending}
                onClick={() => save.mutate(true)}
                className="spring rounded-2xl py-3 font-extrabold text-white disabled:opacity-50"
                style={{ background: "#059669" }}>
                Sí, quedármelo</button>
              <button type="button" disabled={save.isPending}
                onClick={() => {
                  setInheritedCents(null);
                  setError("Vale: no se ha asignado ninguna fila y ese dinero sigue como estaba en tu hoja.");
                }}
                className="spring rounded-2xl bg-[var(--surface-2)] py-3 font-bold">
                No, mejor no</button>
            </div>
          </div>
        )}
        {error && <p role="alert" className="rounded-2xl bg-[#db2777]/10 p-3 font-bold text-[#db2777]">{error}</p>}
        <button type="button"
          disabled={save.isPending || inheritedCents !== null}
          onClick={() => save.mutate(false)}
          className="spring w-full rounded-[22px] py-4 text-xl font-extrabold text-white disabled:opacity-50"
          style={{ background: "#059669" }}>
          {save.isPending ? "Asignando…" : "Asignar fila libre de mi hoja"}</button>
      </div>
    </SheetShell>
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
    const amountError = validateEntryAmount(category.kind, cents);
    if (amountError) { setError(amountError); return; }
    const dateError = validateEntryDate(date);
    if (dateError) { setError(dateError); return; }
    setError(""); save.mutate();
  };
  const isRefund = category?.kind === "expense"
    && parseAmount(amount) < 0;
  return (
    <SheetShell title={category ? `${category.icon} ${category.name}` : "Apuntar"}
      color={category?.color ?? "#6366f1"} onClose={onClose}>
      {!category ? (
        <div className="space-y-5">
          {(["expense", "income", "income_x", "saving"] as FinKind[]).map((kind) => (
            <div key={kind}>
              <p className="mb-2 font-extrabold">{KIND_LABEL[kind]}s</p>
              <div className="grid grid-cols-3 gap-2">
                {data.categories
                  .filter((c) => c.kind === kind && !isArchivedCategory(c))
                  .map((c) => (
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
            {category.kind === "expense" ? (
              <button type="button" aria-pressed={isRefund}
                onClick={() => setAmount((a) => {
                  const t = a.trim();
                  return t.startsWith("-") || t.startsWith("−")
                    ? t.slice(1) : `-${t || ""}`;
                })}
                className="spring mt-2 w-full rounded-2xl py-2.5 font-bold"
                style={isRefund
                  ? { background: "#059669", color: "#fff" }
                  : { background: "var(--surface-2)", color: "#059669" }}>
                {isRefund ? "✓ Es una devolución (suma a tu favor)"
                  : "Es una devolución (te devuelven dinero)"}</button>
            ) : (
              <p className="mt-2 text-center text-sm font-semibold text-[var(--dim)]">
                En {KIND_LABEL[category.kind].toLowerCase()}s el importe va
                en positivo; el negativo es solo para devoluciones de gasto.</p>
            )}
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
  const [confirmDelete, setConfirmDelete] = useState(false);
  // Si ya se creó y falla el presupuesto, reintentar NO duplica.
  const createdId = useRef<number | null>(null);
  const createKey = useRef(newIdempotencyKey());
  const [inherited, setInherited] = useState<{
    cents: number; categoryId: number | null;
    /** Servidor 1.0.1: creada solo en la app; confirmar = asignarle
     *  la fila heredando. Sin esto, ya nació con el dinero. */
    needsAssign?: boolean;
  } | null>(null);
  const fmt = fmtFor(data.settings.currency);
  const doSave = async (confirmInherited: boolean): Promise<string> => {
    // Validar TODO antes de crear nada (presupuesto incluido).
    if (!name.trim()) throw new Error("Pon un nombre a la categoría.");
    const { cents, error: budgetError } = validateBudgetText(budget);
    if (budgetError) throw new Error(budgetError);
    let id = category?.id ?? createdId.current;
    let message = "Categoría guardada ✓";
    if (category) {
      await api.updateCategory({ id: category.id, name: name.trim(), color, icon });
    } else if (id === null || confirmInherited) {
      const res = await api.createCategory({
        name: name.trim(), kind, group, color, icon: icon || "⭐",
        confirmInherited, idempotencyKey: createKey.current });
      const inheritedCents = res.inheritedCents ?? res.existingCents
        ?? res.category?.inheritedCents ?? null;
      if ((res.needsConfirmation || (inheritedCents !== null
          && inheritedCents !== 0 && !confirmInherited))
        && inheritedCents !== null && inheritedCents !== 0) {
        // Herencia de dinero solo con aviso y confirmación.
        if (res.category) createdId.current = res.category.id;
        setInherited({ cents: inheritedCents,
          categoryId: res.category?.id ?? null });
        throw new Error("__inherited__");
      }
      // Servidor 1.0.1: sin herencia explícita crea la categoría solo
      // en la app y avisa de que la fila «Otro» libre ya tenía dinero.
      // Ofrecer quedárselo: confirmar le asigna esa fila heredando.
      const warningCents = !confirmInherited && res.category
        && !res.category.sheetRow
        ? inheritedMoneyFromWarning(res.warning) : null;
      if (warningCents !== null && res.category) {
        createdId.current = res.category.id;
        setInherited({ cents: warningCents,
          categoryId: res.category.id, needsAssign: true });
        throw new Error("__inherited__");
      }
      if (!res.category) {
        throw new Error(res.warning ?? "El servidor no ha creado la categoría.");
      }
      id = res.category.id;
      createdId.current = id;
      message = data.mode === "sheet"
        ? sheetRowMessage({ categoryName: name.trim(), group,
            kindLabel: KIND_LABEL[kind],
            sheetRow: res.category.sheetRow, warning: res.warning })
        : res.warning ?? "Categoría creada ✓";
    }
    await api.setBudget({ categoryId: id!, monthlyCents: cents });
    return message;
  };
  const save = useMutation({
    mutationFn: () => doSave(false),
    onSuccess: (msg) => onDone(msg),
    onError: (e) => {
      if (e instanceof Error && e.message === "__inherited__") return;
      setError(e instanceof Error ? e.message : "No se ha podido guardar");
    },
  });
  const confirmInheritedSave = useMutation({
    mutationFn: async () => {
      if (inherited?.categoryId) {
        const { cents, error: budgetError } = validateBudgetText(budget);
        if (budgetError) throw new Error(budgetError);
        if (inherited.needsAssign) {
          // Servidor 1.0.1: nació solo en la app; confirmar le asigna
          // la fila «Otro» heredando su dinero, sin crear otra.
          await api.assignCategorySheetRow({
            categoryId: inherited.categoryId,
            inheritExistingMoney: true });
        }
        // Ya creada con el dinero heredado: terminar el presupuesto.
        await api.setBudget({
          categoryId: inherited.categoryId, monthlyCents: cents });
        return `Categoría creada con los ${fmt(inherited.cents)} que ya había en esa fila ✓`;
      }
      return doSave(true);
    },
    onSuccess: (msg) => onDone(msg),
    onError: (e) => {
      if (e instanceof Error && e.message === "__inherited__") return;
      setError(e instanceof Error ? e.message : "No se ha podido guardar");
    },
  });
  const rejectInherited = useMutation({
    mutationFn: async (): Promise<string | null> => {
      if (inherited?.categoryId && inherited.needsAssign) {
        // Servidor 1.0.1: rechazar la herencia no borra la categoría;
        // queda solo en la app y ese dinero sigue como estaba.
        const { cents, error: budgetError } = validateBudgetText(budget);
        if (budgetError) throw new Error(budgetError);
        await api.setBudget({
          categoryId: inherited.categoryId, monthlyCents: cents });
        return "Categoría creada solo en la app: no se ha quedado con el dinero de esa fila. Podrás asignarle una fila después desde Categorías.";
      }
      if (inherited?.categoryId) {
        await api.deleteCategory({ id: inherited.categoryId });
        createdId.current = null;
      }
      return null;
    },
    onSuccess: (msg) => {
      setInherited(null);
      if (msg) { onDone(msg); return; }
      setError("No se ha quedado con ese dinero: la categoría no se ha creado (o se ha deshecho). Elige otro grupo o asigna otra fila.");
    },
    onError: (e) => setError(e instanceof Error ? e.message
      : "No se ha podido deshacer"),
  });
  const remove = useMutation({
    mutationFn: () => api.deleteCategory({ id: category!.id }),
    onSuccess: () => onDone(
      "Categoría borrada de la app; su dinero histórico sigue contando en los totales (tu hoja no se toca)"),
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
            En modo hoja, la categoría usará una fila «Otro» libre de
            ese grupo y tipo en tu hoja. Si no queda ninguna de ese
            grupo/tipo, quedará solo en la app y podrás asignarle una
            fila después desde Categorías. Si esa fila ya tenía dinero,
            te avisaremos antes de quedártelo.</p>
        )}
        {inherited && (
          <div role="alert" className="rounded-[22px] bg-[#d97706]/14 p-4">
            <p className="font-bold">⚠️ Esa fila ya tenía dinero</p>
            <p className="mt-1 text-sm font-semibold">
              La fila «Otro» de {group} / {KIND_LABEL[kind]} ya tenía{" "}
              {fmt(inherited.cents)} apuntados en tu hoja. Si creas la
              categoría ahí, ese dinero pasará a contar como de
              «{name.trim()}». ¿Te lo quedas así?</p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button type="button" disabled={confirmInheritedSave.isPending}
                onClick={() => confirmInheritedSave.mutate()}
                className="spring rounded-2xl py-3 font-extrabold text-white disabled:opacity-50"
                style={{ background: "#059669" }}>
                Sí, quedármelo</button>
              <button type="button" disabled={rejectInherited.isPending}
                onClick={() => rejectInherited.mutate()}
                className="spring rounded-2xl bg-[var(--surface-2)] py-3 font-bold">
                No, mejor no</button>
            </div>
          </div>
        )}
        {error && <p role="alert" className="rounded-2xl bg-[#db2777]/10 p-3 font-bold text-[#db2777]">{error}</p>}
        <button type="button" disabled={save.isPending || inherited !== null} onClick={() => save.mutate()}
          className="spring w-full rounded-[22px] py-4 text-xl font-extrabold text-white shadow-lg disabled:opacity-50"
          style={{ background: color }}>
          {save.isPending ? "Guardando…" : "Guardar categoría"}</button>
        {category && !confirmDelete && (
          <button type="button" onClick={() => setConfirmDelete(true)}
            className="spring w-full py-2 font-bold text-[#db2777]">
            Borrar esta categoría de la app</button>
        )}
        {category && confirmDelete && (
          <div role="alert" className="rounded-[22px] bg-[#db2777]/10 p-4">
            <p className="text-sm font-semibold">
              {DELETE_CATEGORY_WARNING(category.name, fmt(category.annualCents))}</p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button type="button" disabled={remove.isPending}
                onClick={() => remove.mutate()}
                className="spring rounded-2xl py-3 font-extrabold text-white disabled:opacity-50"
                style={{ background: "#db2777" }}>
                {remove.isPending ? "Borrando…" : "Sí, borrar"}</button>
              <button type="button" onClick={() => setConfirmDelete(false)}
                className="spring rounded-2xl bg-[var(--surface-2)] py-3 font-bold">
                Mejor no</button>
            </div>
          </div>
        )}
      </div>
    </SheetShell>
  );
}

function Ajustes({ data, fmt, onFlash, invalidate, canWrite }: {
  data: Dashboard; fmt: Fmt; onFlash: (m: string) => void;
  invalidate: () => Promise<unknown>; canWrite: boolean;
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
  const [confirmSheet, setConfirmSheet] = useState<"connect" | "disconnect" | null>(null);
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
    mutationFn: async (): Promise<string> => {
      // Copia completa: primero la del servidor (todos los años y
      // apuntes); si no dice ser completa, se completa en el cliente
      // con todos los años legibles y todos los apuntes.
      let serverBackup: unknown;
      try {
        const res = await api.exportFinanzas({
          allYears: true, includeEntries: true });
        serverBackup = res.backup;
        // Servidor 1.0.1: complete:true + years. El resto, tolerancia.
        if (res.complete === true || serverBackupLooksComplete(res.backup)
          || res.scope === "all") {
          return typeof res.backup === "string"
            ? res.backup : JSON.stringify(res.backup, null, 2);
        }
      } catch { /* sin copia del servidor: se hace en el cliente */ }
      const years = [...new Set([
        ...knownSheetYears(data), ...(data.availableYears ?? []), data.year,
      ])].sort((a, b) => a - b);
      const dashboards: Dashboard[] = [];
      for (const y of years) {
        try { dashboards.push(await api.getDashboard({ year: y })); }
        catch { /* año sin pestaña o sin datos: no entra en la copia */ }
      }
      if (dashboards.length === 0) dashboards.push(data);
      let entries = data.entries;
      try {
        // El servidor admite hasta 200 por llamada.
        entries = (await api.listEntries({ limit: 200 })).entries;
      } catch { /* quedan los apuntes del panel */ }
      return JSON.stringify(buildClientExport({
        dashboards, entries, serverBackup,
      }), null, 2);
    },
    onSuccess: (backup) => {
      const blob = new Blob([backup], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = "finanzas-copia-completa.json"; a.click();
      URL.revokeObjectURL(url);
      onFlash("Copia completa descargada ✓");
    },
    onError: (e) => onFlash(e instanceof Error ? e.message : "No se ha podido exportar"),
  });
  const nextYear = new Date().getFullYear() + 1;
  const missingYear = missingSheetYear(data);
  const createYearTab = useMutation({
    mutationFn: (year: number) => api.createSheetYearTab({ year }),
    onSuccess: (res, year) => {
      onFlash(res.message ?? `Pestaña ${year} creada en tu hoja ✓`);
      void invalidate();
    },
    onError: (e) => onFlash(e instanceof Error ? e.message
      : "No se ha podido crear la pestaña"),
  });
  const sheet = data.sheet;
  return (
    <>
      <Card color="#ea580c">
        <SectionTitle color="#ea580c">A tu gusto</SectionTitle>
        {!canWrite && (
          <p className="mb-3 rounded-2xl bg-[#0284c7]/12 p-3 text-sm font-semibold">
            Modo «solo mirar»: estos ajustes los cambia quien puede apuntar.</p>
        )}
        <div className="space-y-5">
          <div>
            <span className={labelCls}>Moneda</span>
            <div className="flex gap-2">
              {(["EUR", "USD", "GBP", "NOK"] as const).map((c) => (
                <button key={c} type="button"
                  disabled={!canWrite} onClick={() => update.mutate({ currency: c })}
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
              value={settings.leisurePct} disabled={!canWrite} className="w-full accent-[#d97706]"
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
                    disabled={t.id === "ajustes" || !canWrite}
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
              <button type="button"
                disabled={disconnect.isPending
                  || !(sheet.canDisconnect ?? canWrite)}
                onClick={() => setConfirmSheet("disconnect")}
                className="spring rounded-2xl bg-[var(--surface-2)] py-3 font-bold text-[#db2777] disabled:opacity-50">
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
            <button type="button" disabled={connect.isPending || !sheetUrl.trim() || !canWrite}
              onClick={() => setConfirmSheet("connect")}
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
        {confirmSheet && (
          <div role="alert" className="anim-rise mt-3 rounded-[22px] bg-[#d97706]/14 p-4">
            <p className="text-sm font-semibold">
              {confirmSheet === "connect"
                ? CONNECT_SHEET_WARNING : DISCONNECT_SHEET_WARNING}</p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button type="button"
                disabled={connect.isPending || disconnect.isPending}
                onClick={() => {
                  if (confirmSheet === "connect") connect.mutate();
                  else disconnect.mutate();
                  setConfirmSheet(null);
                }}
                className="spring rounded-2xl py-3 font-extrabold text-white disabled:opacity-50"
                style={{ background: "#059669" }}>
                Sí, {confirmSheet === "connect" ? "conectar" : "desconectar"}</button>
              <button type="button" onClick={() => setConfirmSheet(null)}
                className="spring rounded-2xl bg-[var(--surface)] py-3 font-bold">
                Mejor no</button>
            </div>
          </div>
        )}
        {data.mode === "sheet" && canWrite && (
          <div className="mt-4 rounded-[22px] bg-[var(--surface-2)] p-4">
            <p className="font-bold">🎉 Año nuevo</p>
            <p className="mt-1 text-sm font-semibold text-[var(--dim)]">
              {missingYear !== null
                ? `Falta la pestaña ${missingYear} en tu hoja.`
                : `Cuando llegue ${nextYear}, crea su pestaña aquí para seguir apuntando en el año nuevo.`}</p>
            <button type="button" disabled={createYearTab.isPending}
              onClick={() => createYearTab.mutate(missingYear ?? nextYear)}
              className="spring mt-3 w-full rounded-2xl py-3 font-extrabold text-white disabled:opacity-50"
              style={{ background: "#059669" }}>
              {createYearTab.isPending ? "Creando…"
                : `Crear pestaña ${missingYear ?? nextYear}`}</button>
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
              {canWrite && (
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
              )}
            </div>
          ))}
          {canWrite && (<>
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
          </>)}
        </div>
      </Card>

      <Card color="#7c3aed" delay={240}>
        <SectionTitle color="#7c3aed">Tus datos</SectionTitle>
        <button type="button" disabled={exportData.isPending}
          onClick={() => exportData.mutate()}
          className="spring w-full rounded-[22px] py-3.5 font-extrabold text-white disabled:opacity-50"
          style={{ background: "#7c3aed" }}>
          {exportData.isPending ? "Preparando copia…"
            : "Descargar copia completa: todos los años y apuntes (JSON)"}</button>
        <p className="mt-2 text-xs font-semibold text-[var(--dim)]">
          Incluye todos los años y apuntes que se pueden leer, no solo {data.year}.</p>
        <p className="mt-3 text-center text-xs text-[var(--dim)]">
          Finanzas v{APP_VERSION} · app y web al unísono · todo gratis</p>
      </Card>

      <AccountSection onFlash={onFlash} />
    </>
  );
}
