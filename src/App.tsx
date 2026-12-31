// MoneyFlow: Inicio / Meses / Categorías / Gráficas / Ajustes.
// Bonita, clara y sencilla: números grandes, un color vivo por
// sección (paleta Home Stuff), pocas cosas por pantalla y apuntar
// un gasto en dos toques (categoría en Inicio -> importe -> Guardar).
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError, APP_VERSION } from "./api";
import { AccountSection, useAuth } from "./auth";
import type { Category, Dashboard, Entry, FinKind, Goal, Tab } from "./types";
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
  canUndoEntry, canWriteDashboard, categoryAmountDisplay,
  DELETE_CATEGORY_WARNING, entryDisplay, inheritedMoneyFromWarning,
  isArchivedCategory, isMissingYearTabError, missingSheetYear,
  serverBackupLooksComplete, sheetRowMessage, validateBudgetText,
  validateEntryDate,
} from "./fin101";
import {
  amountPreviewText, backupDownloadMessage, budgetWarningOnEntry,
  budgetsSummary, canExportBackup, connectSheetWarning102,
  CURRENCY_HOUSEHOLD_WARNING, disconnectSheetWarning102,
  entryAuthorLabel, exportFailureMessage, friendlyErrorMessage,
  GOALS_EXPLANATION, groupForKind, householdDisplayName,
  isFreshStart, isGoalAchieved, largeAmountWarning,
  needsLargeAmountConfirmation, otherYearWarning, parseBackupFile,
  quickCategories, RESTORE_BACKUP_WARNING, SAVINGS_EXPLANATION,
  searchCategories, searchEntries, SETTINGS_SCOPE_TEXT,
  sheetOtherHouseholdName,
  sheetResultMessage, validateAmountText, validateCategoryDraft,
  validateGoalDraft, validateGoalMoveText, VIEWER_NO_EXPORT_MESSAGE,
  WELCOME_TEXT,
} from "./fin102";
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
    flashTimer.current = window.setTimeout(() => setFlash(""), 6500);
  };

  const ownerKey = ownerKeyFor(user);
  const [activeHouseholdId, setActiveHouseholdId] = useState<string | null>(
    () => readActiveHouseholdId(window.localStorage, ownerKey));
  const cachedSnapshot = useMemo(
    () => readStartupSnapshot(
      window.localStorage, ownerKey, activeHouseholdId),
    [ownerKey, activeHouseholdId]);
  const cached = cachedSnapshot?.dashboard;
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
    // Solo se guarda lo recién traído del servidor: reescribir la
    // copia inicial renovaría su fecha sin datos nuevos (1.0.7).
    if (query.data && ownerKey && query.dataUpdatedAt > 0
      && query.data !== cached) {
      writeStartupSnapshot(window.localStorage, {
        dashboard: query.data, ownerKey,
        householdId: query.data.householdId, savedAt: query.dataUpdatedAt,
      });
    }
  }, [query.data, query.dataUpdatedAt, ownerKey, cached]);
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
  const sheetInterp = data?.sheetInterpretation ?? null;
  const sheetNeedsConfirm = sheetInterp?.needsConfirmation === true;
  const sheetReadOnly = sheetInterp?.readOnly === true;
  const entryCanWrite = canWrite && !sheetReadOnly && !sheetNeedsConfirm;
  const availableYears = data?.availableYears ?? data?.sheet?.availableYears
    ?? data?.sheet?.years ?? [];
  const currentYear = new Date().getFullYear();
  const minYear = availableYears.length
    ? Math.min(...availableYears) - 1 : currentYear - 5;
  const maxYear = availableYears.length
    ? Math.max(...availableYears, currentYear) + 1 : currentYear + 1;
  const showingCached = Boolean(data && cached && data === cached
    && (query.isError || query.dataUpdatedAt === 0));
  const sectionProps = {
    nowMonth, fmt, onFlash: showFlash, invalidate,
    canWrite: entryCanWrite, meId: user?.id ?? null,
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
          <h1 className="text-xl font-extrabold leading-tight tracking-tight">MoneyFlow</h1>
          <p className="text-xs font-semibold text-[var(--dim)]">
            {data?.mode === "sheet"
              ? "Conectada a tu hoja de Google"
              : "Sin hoja: apuntando en la app"}
          </p>
        </div>
        <div className="flex items-center gap-1 rounded-full bg-[var(--surface-2)] p-1">
          <button type="button" aria-label="Año anterior"
            disabled={year <= minYear}
            className="spring h-9 w-9 rounded-full font-extrabold disabled:opacity-30"
            onClick={() => setYear((y) => Math.max(minYear, y - 1))}>‹</button>
          <span className="min-w-12 text-center font-extrabold">{year}</span>
          <button type="button" aria-label="Año siguiente"
            disabled={year >= maxYear}
            className="spring h-9 w-9 rounded-full font-extrabold disabled:opacity-30"
            onClick={() => setYear((y) => Math.min(maxYear, y + 1))}>›</button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl space-y-4 px-4 pb-32 pt-2">
        {query.isLoading && !data && (
          <Card><p className="py-8 text-center text-lg font-bold">
            Abriendo tus finanzas…</p>
            <p className="text-center text-sm text-[var(--dim)]">
              Puede tardar un poco en abrir la primera vez.</p></Card>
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
            {showingCached && cachedSnapshot?.savedAt && (
              <div role="status" className="rounded-[22px] bg-[#d97706]/14 p-4 text-sm font-semibold">
                Sin conexión o actualizando: datos de{" "}
                {new Date(cachedSnapshot.savedAt).toLocaleString("es-ES")}.
                En cuanto el servidor responda se refrescan solos.
              </div>
            )}
            {activeTab === "inicio" && data.warnings
              .filter((w) => w !== data.sheetError?.message)
              .map((w) => (
              <div key={w} role="alert"
                className="anim-rise rounded-[22px] bg-[#d97706]/12 p-4 text-sm font-semibold">
                ⚠️ {w}
              </div>
            ))}
            {sheetNeedsConfirm && activeTab !== "ajustes" ? (
              <SheetInterpretationCard data={data} canWrite={canWrite}
                onFlash={showFlash} invalidate={invalidate}
                onAjustes={() => setTab("ajustes")} />
            ) : (<>
            {activeTab === "inicio" && sheetInterp && (
              <SheetInterpretationCard data={data} canWrite={canWrite}
                onFlash={showFlash} invalidate={invalidate}
                onAjustes={() => setTab("ajustes")} compact />
            )}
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
            </>)}
            {activeTab === "ajustes" && (
              <Ajustes key={`${data.householdId}-${data.year}`}
                data={data} fmt={fmt} onFlash={showFlash}
                invalidate={invalidate} canWrite={canWrite}
                entryCanWrite={entryCanWrite} />
            )}
          </div>
        )}
      </main>

      {entryCanWrite && data && (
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

      {addFor !== null && data && entryCanWrite && (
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

function SheetInterpretationCard({ data, canWrite, onFlash, invalidate,
  onAjustes, compact = false }: {
  data: Dashboard; canWrite: boolean; onFlash: (m: string) => void;
  invalidate: () => Promise<unknown>; onAjustes: () => void;
  compact?: boolean;
}) {
  const interp = data.sheetInterpretation;
  const confirm = useMutation({
    mutationFn: () => api.confirmSheetInterpretation(
      { signature: interp!.signature }),
    onSuccess: (res) => { onFlash(res.message); void invalidate(); },
    onError: (e) => onFlash(friendlyErrorMessage(
      e instanceof Error ? e.message : "",
      "No se ha podido confirmar. Vuelve a abrir Inicio e inténtalo otra vez.")),
  });
  if (!interp) return null;
  if (compact && interp.layout === "plantilla-pablo") return null;
  return (
    <Card color={interp.needsConfirmation ? "#d97706" : "#0284c7"}>
      <SectionTitle color={interp.needsConfirmation ? "#d97706" : "#0284c7"}>
        {interp.needsConfirmation
          ? "Antes de enseñarte números: así he entendido tu hoja"
          : "Así he entendido tu hoja"}
      </SectionTitle>
      <ul className="list-disc space-y-1 pl-5 font-semibold">
        {interp.understood.map((line) => <li key={line}>{line}</li>)}
      </ul>
      {interp.questions.length > 0 && (
        <div className="mt-3 rounded-2xl bg-[#d97706]/12 p-3 font-semibold">
          {interp.questions.map((q) => <p key={q}>❓ {q}</p>)}
        </div>
      )}
      {interp.needsConfirmation && interp.canConfirm && canWrite && (
        <button type="button" disabled={confirm.isPending}
          onClick={() => confirm.mutate()}
          className="spring mt-4 w-full rounded-2xl py-3.5 font-extrabold text-white disabled:opacity-50"
          style={{ background: "#059669" }}>
          {confirm.isPending ? "Confirmando…" : "Sí, así es mi hoja"}
        </button>
      )}
      {interp.needsConfirmation && interp.canConfirm && !canWrite && (
        <p className="mt-3 font-semibold">
          Pide a quien puede apuntar en este hogar que confirme cómo se lee la hoja.</p>
      )}
      {interp.needsConfirmation && !interp.canConfirm && (
        <button type="button" onClick={onAjustes}
          className="spring mt-4 w-full rounded-2xl bg-[var(--surface-2)] py-3.5 font-extrabold">
          Ir a Ajustes
        </button>
      )}
    </Card>
  );
}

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
    && sheetError?.code === "sheet_year_missing"
    && sheetError.canCreateYearTab;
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
          MoneyFlow v{APP_VERSION}</p>
      </Card>
      <AccountSection onFlash={onFlash} />
    </>
  );
}

function EntryRow({ entry, fmt, canWrite, meId, isOwner, onFlash, invalidate, onEdit }: {
  entry: Entry; fmt: Fmt; canWrite: boolean;
  meId: number | string | null; isOwner: boolean;
  onFlash: (m: string) => void; invalidate: () => Promise<unknown>;
  onEdit: (e: Entry) => void;
}) {
  const [confirmUndo, setConfirmUndo] = useState(false);
  const undo = useMutation({
    mutationFn: () => api.undoEntry({ entryId: entry.id }),
    onSuccess: () => { onFlash("Apunte deshecho. Puedes rehacerlo desde el historial."); void invalidate(); },
    onError: (e) => onFlash(friendlyErrorMessage(
      e instanceof Error ? e.message : "", "No se ha podido deshacer")),
  });
  const redo = useMutation({
    mutationFn: () => api.redoEntry({ entryId: entry.id }),
    onSuccess: () => { onFlash("Apunte rehecho ✓"); void invalidate(); },
    onError: (e) => onFlash(friendlyErrorMessage(
      e instanceof Error ? e.message : "",
      "Todavía no se puede rehacer este apunte. Vuelve a apuntarlo si lo necesitas.")),
  });
  const d = entryDisplay(entry.kind, entry.amountCents);
  const author = entryAuthorLabel(entry, meId);
  const mineOrOwner = isOwner || (meId != null && entry.createdBy != null
    && String(entry.createdBy) === String(meId));
  return (
    <li className="py-3">
      <div className="flex items-center gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl text-lg"
          style={{ background: `${entry.categoryColor ?? "#6366f1"}22` }}>
          {entry.categoryIcon ?? "•"}</span>
        <div className="min-w-0 flex-1">
          <p className={`line-clamp-2 break-words font-bold ${entry.undone ? "line-through opacity-50" : ""}`}>
            {entry.categoryName ?? "Apunte"}{entry.note ? ` · ${entry.note}` : ""}</p>
          <p className="text-xs text-[var(--dim)]">
            {entry.date}{author ? ` · ${author}` : ""}
            {entry.undone ? " · deshecho" : ""}</p>
        </div>
        <span className="font-extrabold" style={{ color: d.color }}>
          {d.sign}{fmt(d.absCents)}{d.isRefund ? " devolución" : ""}</span>
      </div>
      {canWrite && (mineOrOwner || entry.createdBy == null) && (
        <div className="mt-2 flex flex-wrap gap-2 pl-[52px]">
          {!entry.undone && (
            <>
              <button type="button" onClick={() => onEdit(entry)}
                className="spring rounded-full bg-[var(--surface-2)] px-3 py-1.5 text-xs font-bold">
                Editar</button>
              {!confirmUndo ? (
                <button type="button" onClick={() => setConfirmUndo(true)}
                  className="spring rounded-full bg-[var(--surface-2)] px-3 py-1.5 text-xs font-bold">
                  Deshacer</button>
              ) : (
                <>
                  <span className="text-xs font-bold">¿Deshacer este apunte?</span>
                  <button type="button" disabled={undo.isPending}
                    onClick={() => undo.mutate()}
                    className="spring rounded-full px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
                    style={{ background: "#db2777" }}>
                    {undo.isPending ? "Deshaciendo…" : "Sí, deshacer"}</button>
                  <button type="button" onClick={() => setConfirmUndo(false)}
                    className="spring rounded-full bg-[var(--surface-2)] px-3 py-1.5 text-xs font-bold">
                    Mejor no</button>
                </>
              )}
            </>
          )}
          {entry.undone && (
            <button type="button" disabled={redo.isPending}
              onClick={() => redo.mutate()}
              className="spring rounded-full px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
              style={{ background: "#059669" }}>
              {redo.isPending ? "Rehaciendo…" : "Rehacer"}</button>
          )}
        </div>
      )}
      {canWrite && !mineOrOwner && entry.createdBy != null && !entry.undone
        && canUndoEntry(entry, { id: meId, isOwner, canWrite }) === false && (
        <p className="mt-1 pl-[52px] text-xs text-[var(--dim)]">
          Solo quien lo apuntó (o quien creó el hogar) puede editarlo o deshacerlo.</p>
      )}
    </li>
  );
}

function HistoryCard({ data, fmt, onFlash, invalidate, canWrite, meId, isOwner }: {
  data: Dashboard; fmt: Fmt; onFlash: (m: string) => void;
  invalidate: () => Promise<unknown>; canWrite: boolean;
  meId: number | string | null; isOwner: boolean;
}) {
  const [query, setQuery] = useState("");
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState<Entry | null>(null);
  const shown = entries ?? data.entries;
  const load = async (offset: number, q: string) => {
    setLoading(true);
    try {
      const res = await api.listEntries({
        query: q.trim() || undefined, limit: 50, offset });
      setEntries((prev) => offset === 0 ? res.entries
        : [...(prev ?? []), ...res.entries]);
      setHasMore(res.hasMore ?? res.entries.length >= 50);
    } catch (e) {
      // Degradación: buscar en lo ya cargado, sin romper la pantalla.
      setEntries(searchEntries(data.entries, q));
      setHasMore(false);
      onFlash(friendlyErrorMessage(e instanceof Error ? e.message : "",
        "No se ha podido cargar todo el historial; te enseño los apuntes recientes."));
    } finally { setLoading(false); }
  };
  return (
    <Card color="#0284c7" delay={360}>
      <SectionTitle color="#0284c7">Historial completo</SectionTitle>
      <div className="flex gap-2">
        <label className="sr-only" htmlFor="history-search">Buscar en el historial</label>
        <input id="history-search" value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") void load(0, query); }}
          placeholder="Buscar: comida, nota, quién apuntó…"
          className={`${inputCls} min-w-0 flex-1`} />
        <button type="button" disabled={loading}
          onClick={() => void load(0, query)}
          className="spring shrink-0 rounded-2xl px-5 font-extrabold text-white disabled:opacity-50"
          style={{ background: "#0284c7" }}>
          {loading ? "Buscando…" : "Buscar"}</button>
      </div>
      {entries === null && (
        <button type="button" disabled={loading}
          onClick={() => void load(0, "")}
          className="spring mt-2 w-full rounded-2xl bg-[var(--surface-2)] py-2.5 font-bold disabled:opacity-50">
          Ver todos los apuntes</button>
      )}
      {shown.length === 0 ? (
        <p className="mt-3 text-[var(--dim)]">
          {query ? "Ningún apunte coincide con esa búsqueda."
            : data.mode === "sheet"
              ? "Tu hoja ya cuenta en los totales de arriba. Aquí saldrán los apuntes que hagas desde la app."
              : "Aún no hay apuntes."}</p>
      ) : (
        <ul className="mt-1 divide-y divide-[var(--border)]">
          {shown.map((e) => (
            <EntryRow key={e.id} entry={e} fmt={fmt} canWrite={canWrite}
              meId={meId} isOwner={isOwner} onFlash={onFlash}
              invalidate={async () => {
                setEntries(null); await invalidate();
              }}
              onEdit={setEditing} />
          ))}
        </ul>
      )}
      {hasMore && (
        <button type="button" disabled={loading}
          onClick={() => void load(shown.length, query)}
          className="spring mt-2 w-full rounded-2xl bg-[var(--surface-2)] py-2.5 font-bold disabled:opacity-50">
          {loading ? "Cargando…" : "Ver apuntes más antiguos"}</button>
      )}
      {editing && (
        <AddEntrySheet data={data} entry={editing}
          initial={data.categories.find((c) => c.id === editing.categoryId) ?? null}
          onClose={() => setEditing(null)}
          onDone={(msg) => {
            setEditing(null); setEntries(null);
            onFlash(msg); void invalidate();
          }} />
      )}
    </Card>
  );
}

function Inicio({ data, nowMonth, fmt, onAdd, onFlash, invalidate, canWrite, meId, isOwner }: SectionProps) {
  const s = data.summary;
  const month = data.months[nowMonth - 1]!;
  const currency = data.settings.currency;
  const quick = quickCategories(data.categories);
  const budgets = budgetsSummary(data.categories, nowMonth - 1);
  // Nombre del hogar: del panel si viene; si no, de la lista de
  // hogares (degradación silenciosa a «Tu hogar»).
  const householdsQuery = useQuery({
    queryKey: ["households-name", data.householdId],
    queryFn: () => api.listHouseholds(),
    enabled: !householdDisplayName(data),
    staleTime: 60_000, retry: false,
  });
  const homeName = householdDisplayName(data) ?? (() => {
    const res = householdsQuery.data as
      { households?: Array<{ id?: unknown; name?: unknown }> } | undefined;
    const found = res?.households?.find(
      (h) => String(h.id) === String(data.householdId));
    return typeof found?.name === "string" && found.name ? found.name : null;
  })();
  return (
    <>
      <section className="anim-rise overflow-hidden rounded-[28px] p-6 text-white shadow-[0_16px_40px_rgba(99,102,241,0.35)]"
        style={{ background: "linear-gradient(140deg,#6366f1,#7c3aed 70%)" }}>
        <p className="font-extrabold text-white/90">
          🏠 {homeName ?? "Tu hogar"}</p>
        <p className="mt-2 font-bold text-white/80">Ahorrado en {data.year}</p>
        <AnimatedMoney cents={s.savingsCents} currency={currency}
          className="block text-5xl font-extrabold tracking-tight" />
        <p className="mt-2 text-sm font-semibold text-white/85">
          {SAVINGS_EXPLANATION}</p>
        <p className="mt-2 font-semibold text-white/85">
          {MONTHS[nowMonth - 1]}: {fmt(month.balanceCents)} de balance
        </p>
      </section>

      {isFreshStart(data) && (
        <Card color="#059669" delay={40}>
          <SectionTitle color="#059669">¡Bienvenido/a! 👋</SectionTitle>
          <p className="font-semibold leading-relaxed">{WELCOME_TEXT}</p>
        </Card>
      )}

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
          Ocio {data.settings.leisurePct}%: {fmt(s.leisureBudgetCents)} ·
          Consumido {fmt(s.leisureSpentCents)} de {fmt(s.leisureBudgetCents + s.incomeXCents)} permitidos
          ({data.settings.leisurePct}% + Ingresos X {fmt(s.incomeXCents)})
        </p>
      </Card>

      {budgets.length > 0 && (
        <Card color="#db2777" delay={210}>
          <SectionTitle color="#db2777">
            Presupuestos de {MONTHS[nowMonth - 1]}</SectionTitle>
          <ul className="space-y-3">
            {budgets.map((b) => (
              <li key={b.category.id}>
                <div className="flex items-center gap-2 text-sm font-bold">
                  <span>{b.category.icon}</span>
                  <span className="min-w-0 flex-1 line-clamp-2 break-words">{b.category.name}</span>
                  <span style={{ color: b.over ? "#db2777" : "#059669" }}>
                    {b.over
                      ? `te pasas por ${fmt(-b.leftCents)}`
                      : `te quedan ${fmt(b.leftCents)}`}</span>
                </div>
                <ProgressBar height={9}
                  color={b.over ? "#db2777" : b.category.color}
                  pct={b.budgetCents > 0
                    ? (b.spentCents / b.budgetCents) * 100 : 0} />
                <p className="text-xs font-semibold text-[var(--dim)]">
                  {fmt(b.spentCents)} de {fmt(b.budgetCents)} este mes</p>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {canWrite && quick.length > 0 && (
      <Card color="#6366f1" delay={240}>
        <SectionTitle color="#6366f1">Apuntar en dos toques</SectionTitle>
        <div className="grid grid-cols-4 gap-2">
          {quick.map((c, i) => (
            <button key={c.id} type="button" onClick={() => onAdd(c)}
              className="spring anim-pop flex flex-col items-center gap-1 rounded-3xl bg-[var(--surface-2)] px-1 py-3"
              style={{ animationDelay: `${i * 50}ms` }}
              aria-label={`Apuntar en ${c.name}`}>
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
          <p className="mb-3 text-sm font-semibold text-[var(--dim)]">
            {GOALS_EXPLANATION}</p>
          <div className="space-y-4">
            {data.goals.map((g) => <GoalRow key={g.id} goal={g} fmt={fmt} />)}
          </div>
        </Card>
      )}

      <HistoryCard key={`${data.householdId}-${data.year}`} data={data} fmt={fmt} onFlash={onFlash}
        invalidate={invalidate} canWrite={canWrite} meId={meId}
        isOwner={isOwner} />
    </>
  );
}

function GoalRow({ goal, fmt }: { goal: Goal; fmt: Fmt }) {
  const pct = goal.targetCents > 0 ? (goal.savedCents / goal.targetCents) * 100 : 0;
  const achieved = isGoalAchieved(goal) || goal.achieved === true
    || goal.completed === true;
  return (
    <div>
      <div className="mb-1.5 flex items-center gap-2">
        <span className="text-xl">{goal.icon}</span>
        <span className="flex-1 font-bold">{goal.name}
          {achieved && (
            <span className="ml-2 rounded-full bg-[#059669] px-2.5 py-0.5 text-xs font-extrabold text-white">
              🎉 conseguida</span>)}</span>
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
                  <p className={`line-clamp-2 break-words font-bold ${isArchivedCategory(c) ? "opacity-60" : ""}`}>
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
  const restore = useMutation({
    mutationFn: (c: Category) => api.restoreCategory({ categoryId: c.id }),
    onSuccess: (res, c) => {
      onFlash(res.message ?? `«${c.name}» recuperada${c.budgetCents !== null ? ` con su presupuesto de ${fmt(c.budgetCents)}/mes` : ""} ✓`);
      void invalidate();
    },
    onError: (e) => onFlash(friendlyErrorMessage(
      e instanceof Error ? e.message : "",
      "Todavía no se puede recuperar esta categoría. Inténtalo más tarde.")),
  });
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
                        <p className="line-clamp-2 break-words font-bold">{c.name}</p>
                        <p className="text-xs text-[var(--dim)]">
                          {MONTHS[nowMonth - 1]}: {fmt(monthAmount)}
                          {data.mode === "sheet"
                            ? c.sheetRow || c.inSheet ? " · en tu hoja"
                              : " · sin sitio en tu hoja (solo en la app)"
                            : " · solo en la app"}
                        </p>
                      </div>
                      {(() => { const d = categoryAmountDisplay(c.kind, c.annualCents); return (
                      <span className="font-extrabold" style={{ color: d.color }}>
                        {d.sign}{fmt(d.absCents)}</span>); })()}
                      {canWrite && data.mode === "sheet" && !c.sheetRow && !c.inSheet && c.id > 0 && (
                        <button type="button" onClick={() => setAssigning(c)}
                          className="spring rounded-full px-3 py-1.5 text-xs font-bold text-white"
                          style={{ background: "#059669" }}>
                          Poner en mi hoja</button>
                      )}
                      {canWrite && c.id > 0 && (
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
            sigue contando en tus totales. Puedes recuperarlas con su
            presupuesto tal como estaba.</p>
          <ul className="divide-y divide-[var(--border)]">
            {deletedCats.map((c) => (
              <li key={`del-${c.id}`} className="flex items-center gap-3 py-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl opacity-60"
                  style={{ background: `${c.color}22` }}>{c.icon}</span>
                <span className="min-w-0 flex-1 line-clamp-2 break-words font-bold opacity-70">
                  {c.name} · archivada
                  {c.budgetCents !== null
                    ? ` · presupuesto ${fmt(c.budgetCents)}/mes` : ""}</span>
                <span className="font-extrabold">{fmt(c.annualCents)}</span>
                {canWrite && (
                  <button type="button" disabled={restore.isPending}
                    onClick={() => restore.mutate(c)}
                    className="spring shrink-0 rounded-full px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
                    style={{ background: "#059669" }}>
                    Recuperar</button>
                )}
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
        ? `«${category.name}» ya estaba en tu hoja ✓`
        : `«${category.name}» ya apunta a tu hoja ✓`)),
    onError: (e) => {
      const cents = e instanceof ApiError
        && e.code === "no_free_sheet_row"
        ? inheritedMoneyFromWarning(e.message) : null;
      if (cents !== null) { setInheritedCents(cents); setError(""); return; }
      setError(e instanceof Error ? e.message
        : "No se ha podido poner en tu hoja");
    },
  });
  return (
    <SheetShell title={`Poner «${category.name}» en tu hoja`} color="#059669"
      onClose={onClose}>
      <div className="space-y-4">
        <p className="font-semibold">
          Esta categoría está solo en la app porque no tenía sitio en tu
          hoja. La app buscará un sitio «Otro» libre de{" "}
          {category.group} / {KIND_LABEL[category.kind]} y sus apuntes
          irán a tu hoja. Si ese sitio ya tuviera dinero, te avisaremos
          antes de quedártelo.</p>
        {inheritedCents !== null && (
          <div role="alert" className="rounded-[22px] bg-[#d97706]/14 p-4">
            <p className="font-bold">⚠️ Ese sitio de tu hoja ya tenía dinero</p>
            <p className="mt-1 text-sm font-semibold">
              El sitio «Otro» libre de {category.group} /{" "}
              {KIND_LABEL[category.kind]} ya tenía {fmt(inheritedCents)}{" "}
              apuntados en tu hoja este año. Si se lo asignas a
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
                  setError("Vale: no se ha tocado tu hoja y ese dinero sigue como estaba.");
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
          {save.isPending ? "Buscando sitio…" : "Buscar sitio libre en mi hoja"}</button>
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

function AddEntrySheet({ data, initial, entry, onClose, onDone }: {
  data: Dashboard; initial: Category | null; entry?: Entry | null;
  onClose: () => void; onDone: (msg: string) => void;
}) {
  const editing = entry ?? null;
  const [category, setCategory] = useState<Category | null>(initial);
  const [amount, setAmount] = useState(editing
    ? String(editing.amountCents / 100).replace(".", ",") : "");
  const [date, setDate] = useState(editing?.date ?? todayKey());
  const [note, setNote] = useState(editing?.note ?? "");
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [confirmedWarnings, setConfirmedWarnings] = useState(false);
  const idem = useRef(newIdempotencyKey());
  const currency = data.settings.currency;
  const fmt = fmtFor(currency);
  const cents = parseAmount(amount);
  const preview = amountPreviewText(amount, currency);
  const monthIndex = (() => {
    const m = /^\d{4}-(\d{2})-\d{2}$/.exec(date);
    return m ? Number(m[1]) - 1 : new Date().getMonth();
  })();
  const warnings: string[] = [];
  if (category && Number.isFinite(cents)) {
    if (needsLargeAmountConfirmation(cents)) {
      warnings.push(largeAmountWarning(cents, currency));
    }
    const bw = budgetWarningOnEntry({
      category, cents: editing ? cents - editing.amountCents : cents,
      monthIndex, currency });
    if (bw) warnings.push(bw);
  }
  const yearWarning = otherYearWarning(date, data.year);
  if (yearWarning) warnings.push(yearWarning);

  const save = useMutation({
    mutationFn: () => editing
      ? api.editEntry({
          entryId: editing.id, categoryId: category!.id,
          amountCents: parseAmount(amount), date, note: note.trim() })
        .then((r) => ({ entry: r.entry, duplicated: false }))
      : api.addEntry({
          categoryId: category!.id, amountCents: parseAmount(amount),
          date, note: note.trim(), idempotencyKey: idem.current }),
    onSuccess: (res) => onDone(editing
      ? "Apunte corregido ✓"
      : res.duplicated
        ? "Ya estaba apuntado (no se ha duplicado)"
        : data.mode === "sheet" ? "Apuntado en tu hoja ✓" : "Apuntado ✓"),
    onError: (e) => setError(friendlyErrorMessage(
      e instanceof Error ? e.message : "",
      editing ? "No se ha podido corregir el apunte. Vuelve a intentarlo."
        : "No se ha podido apuntar. Vuelve a intentarlo.", currency)),
  });
  const submit = () => {
    // Validar TODO en el cliente antes de crear/guardar nada.
    if (!category) { setError("Elige una categoría."); return; }
    const v = validateAmountText(amount, category.kind, currency);
    if (v.error) { setError(v.error); return; }
    const dateError = validateEntryDate(date);
    if (dateError) { setError(dateError); return; }
    if (warnings.length > 0 && !confirmedWarnings) {
      setConfirmedWarnings(true);
      setError("");
      return;
    }
    setError(""); save.mutate();
  };
  const isRefund = category?.kind === "expense" && cents < 0;
  const found = searchCategories(data.categories, search);
  return (
    <SheetShell title={editing
        ? `Editar apunte${category ? ` · ${category.icon} ${category.name}` : ""}`
        : category ? `${category.icon} ${category.name}` : "Apuntar"}
      color={category?.color ?? "#6366f1"} onClose={onClose}>
      {!category ? (
        <div className="space-y-5">
          <div>
            <label className={labelCls} htmlFor="cat-search">
              Buscar categoría</label>
            <input id="cat-search" autoFocus value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Comida, salario, ocio…"
              className={inputCls} />
          </div>
          {found.length === 0 && (
            <p className="font-semibold text-[var(--dim)]">
              Ninguna categoría se llama así. Prueba con otra palabra o
              crea una en Categorías.</p>
          )}
          {(["expense", "income", "income_x", "saving"] as FinKind[]).map((kind) => {
            const cats = found.filter((c) => c.kind === kind);
            if (cats.length === 0) return null;
            return (
            <div key={kind}>
              <p className="mb-2 font-extrabold">{KIND_LABEL[kind]}s</p>
              <div className="grid grid-cols-3 gap-2">
                {cats.map((c) => (
                  <button key={c.id} type="button" onClick={() => setCategory(c)}
                    className="spring flex flex-col items-center gap-1 rounded-3xl bg-[var(--surface-2)] px-1 py-3">
                    <span className="text-2xl">{c.icon}</span>
                    <span className="line-clamp-2 text-center text-[11px] font-bold leading-tight">
                      {c.name}</span>
                  </button>
                ))}
              </div>
            </div>
            );
          })}
        </div>
      ) : (
        <div className="space-y-4">
          <button type="button" onClick={() => setCategory(null)}
            className="spring text-sm font-bold text-[#6366f1]">
            ‹ Cambiar de categoría ({category.group})</button>
          <div>
            <label className={labelCls} htmlFor="fin-amount">
              Importe * <span className="font-semibold">(obligatorio)</span></label>
            <input id="fin-amount" autoFocus inputMode="decimal" value={amount}
              required aria-required="true"
              onChange={(e) => { setAmount(e.target.value); setConfirmedWarnings(false); }}
              onKeyDown={(e) => { if (e.key === "Enter") submit(); }}
              placeholder="0,00" className={`${inputCls} text-center !text-5xl font-extrabold`} />
            {preview && (
              <p role="status" className="mt-2 text-center text-2xl font-extrabold"
                style={{ color: category.color }}>
                {preview}</p>
            )}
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
              <label className={labelCls} htmlFor="fin-date">Fecha *</label>
              <input id="fin-date" type="date" value={date} required
                aria-required="true"
                onChange={(e) => { setDate(e.target.value); setConfirmedWarnings(false); }}
                className={inputCls} />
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
              Se sumará a «{category.name}» en tu hoja, en el mes de la
              fecha. Las fórmulas de tu hoja no se tocan.</p>
          )}
          {warnings.length > 0 && (
            <div role="alert" className="space-y-1 rounded-[22px] bg-[#d97706]/14 p-4">
              {warnings.map((w) => (
                <p key={w} className="text-sm font-bold">{w}</p>))}
              <p className="text-sm font-semibold">
                {confirmedWarnings
                  ? "Toca «Guardar igualmente» si está bien así."
                  : "Revisa el importe y la fecha antes de guardar."}</p>
            </div>
          )}
          {error && <p role="alert" className="rounded-2xl bg-[#db2777]/10 p-3 font-bold text-[#db2777]">{error}</p>}
          <button type="button" disabled={save.isPending} onClick={submit}
            className="spring w-full rounded-[22px] py-4 text-xl font-extrabold text-white shadow-lg disabled:opacity-50"
            style={{ background: `linear-gradient(140deg, ${category.color}, ${category.color}bb)` }}>
            {save.isPending ? "Guardando…"
              : warnings.length > 0 && !confirmedWarnings
                ? "Revisar y guardar"
                : warnings.length > 0 ? "Guardar igualmente"
                : editing ? "Guardar corrección"
                : preview ? `Guardar ${fmt(Math.abs(cents))}` : "Guardar"}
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
  const [group, setGroup] = useState(category?.group ?? "Vida diaria");
  const [allowDuplicate, setAllowDuplicate] = useState(false);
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
    // Validar TODO antes de crear nada (nombre, duplicada,
    // presupuesto y grupo según el tipo): a medias no se crea.
    const draft = validateCategoryDraft({
      name, kind, group, budgetText: budget,
      categories: data.categories, editingId: category?.id ?? null,
      currency: data.settings.currency, allowDuplicate });
    if (draft.error) throw new Error(draft.error);
    const cents = draft.budgetCents;
    const saveGroup = draft.group;
    let id = category?.id ?? createdId.current;
    let message = "Categoría guardada ✓";
    if (category) {
      await api.updateCategory({ id: category.id, name: name.trim(), color, icon,
        budgetCents: cents });
    } else if (id === null || confirmInherited) {
      const res = await api.createCategory({
        name: name.trim(), kind, group: saveGroup, color, icon: icon || "⭐",
        // Presupuesto en la misma llamada: si algo falla después,
        // la categoría no queda creada a medias sin presupuesto.
        budgetCents: cents,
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
        throw new Error(friendlyErrorMessage(res.warning, "No se ha creado la categoría. Vuelve a intentarlo."));
      }
      id = res.category.id;
      createdId.current = id;
      message = data.mode === "sheet"
        ? sheetRowMessage({ categoryName: name.trim(), group: saveGroup,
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
        return `Categoría creada con los ${fmt(inherited.cents)} que ya había en tu hoja ✓`;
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
        return "Categoría creada solo en la app: no se ha quedado con ese dinero de tu hoja. Podrás ponerla en tu hoja después desde Categorías.";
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
      setError("No se ha quedado con ese dinero: la categoría no se ha creado (o se ha deshecho). Elige otro grupo.");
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
            <label className={labelCls} htmlFor="cat-name">Nombre * <span className="font-semibold">(obligatorio)</span></label>
            <input id="cat-name" value={name} maxLength={60} autoFocus={!category}
              required aria-required="true"
              onChange={(e) => { setName(e.target.value); setAllowDuplicate(false); }}
              className={inputCls} />
          </div>
        </div>
        {!category && (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls} htmlFor="cat-kind">Tipo</label>
              <select id="cat-kind" value={kind} className={inputCls}
                onChange={(e) => {
                  const next = e.target.value as FinKind;
                  setKind(next);
                  setGroup((g) => groupForKind(next, g));
                }}>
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
            En modo hoja, la categoría usará un sitio «Otro» libre de
            ese grupo y tipo en tu hoja. Si no queda ninguna de ese
            grupo/tipo, quedará solo en la app y podrás ponerla en tu hoja
            después desde Categorías. Si ese sitio ya tenía dinero,
            te avisaremos antes de quedártelo.</p>
        )}
        {inherited && (
          <div role="alert" className="rounded-[22px] bg-[#d97706]/14 p-4">
            <p className="font-bold">⚠️ Ese sitio de tu hoja ya tenía dinero</p>
            <p className="mt-1 text-sm font-semibold">
              El sitio «Otro» de {group} / {KIND_LABEL[kind]} ya tenía{" "}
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
        {(() => {
          const draft = validateCategoryDraft({
            name, kind, group, budgetText: budget,
            categories: data.categories,
            editingId: category?.id ?? null,
            currency: data.settings.currency, allowDuplicate });
          return draft.duplicate && !allowDuplicate ? (
            <div role="alert" className="rounded-[22px] bg-[#d97706]/14 p-4">
              <p className="text-sm font-bold">{draft.error}</p>
              <button type="button" onClick={() => setAllowDuplicate(true)}
                className="spring mt-2 rounded-full bg-[var(--surface)] px-4 py-2 text-sm font-bold">
                Crear otra igual igualmente</button>
            </div>) : null;
        })()}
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

function GoalManager({ goal, fmt, currency, onFlash, invalidate }: {
  goal: Goal; fmt: Fmt; currency: Dashboard["settings"]["currency"];
  onFlash: (m: string) => void; invalidate: () => Promise<unknown>;
}) {
  const [moveText, setMoveText] = useState("");
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(goal.name);
  const [target, setTarget] = useState(
    String(goal.targetCents / 100).replace(".", ","));
  const [deadline, setDeadline] = useState(goal.deadline ?? "");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const move = useMutation({
    mutationFn: (direction: "add" | "subtract") => {
      const v = validateGoalMoveText(moveText, direction, goal, currency);
      if (v.error) throw new Error(v.error);
      return api.updateGoal({ id: goal.id, addCents: v.addCents });
    },
    onSuccess: (_r, direction) => {
      setMoveText("");
      onFlash(direction === "add"
        ? "Sumado a la meta 🎯 (no se resta otra vez de tu ahorro)"
        : "Quitado de la meta");
      void invalidate();
    },
    onError: (e) => onFlash(friendlyErrorMessage(
      e instanceof Error ? e.message : "", "No se ha podido mover la meta")),
  });
  const saveEdit = useMutation({
    mutationFn: () => {
      const v = validateGoalDraft({ name, targetText: target, currency });
      if (v.error) throw new Error(v.error);
      return api.updateGoal({ id: goal.id, name: name.trim(),
        targetCents: v.cents, deadline: deadline || null });
    },
    onSuccess: () => { setEditing(false); onFlash("Meta guardada ✓"); void invalidate(); },
    onError: (e) => onFlash(friendlyErrorMessage(
      e instanceof Error ? e.message : "", "No se ha podido guardar la meta")),
  });
  const remove = useMutation({
    mutationFn: () => api.deleteGoal({ id: goal.id }),
    onSuccess: () => { onFlash("Meta borrada"); void invalidate(); },
    onError: (e) => onFlash(friendlyErrorMessage(
      e instanceof Error ? e.message : "", "No se ha podido borrar la meta")),
  });
  return (
    <div className="rounded-[22px] bg-[var(--surface-2)] p-4">
      <GoalRow goal={goal} fmt={fmt} />
      <div className="mt-3 flex gap-2">
        <label className="sr-only" htmlFor={`goal-move-${goal.id}`}>
          Importe libre para la meta {goal.name}</label>
        <input id={`goal-move-${goal.id}`} value={moveText}
          inputMode="decimal" placeholder="Importe, p. ej. 25"
          onChange={(e) => setMoveText(e.target.value)}
          className={`${inputCls} min-w-0 flex-1`} />
        <button type="button" disabled={move.isPending}
          onClick={() => move.mutate("add")}
          className="spring shrink-0 rounded-2xl px-4 font-extrabold text-white disabled:opacity-50"
          style={{ background: goal.color }}>Sumar</button>
        <button type="button" disabled={move.isPending}
          onClick={() => move.mutate("subtract")}
          className="spring shrink-0 rounded-2xl bg-[var(--surface)] px-4 font-extrabold disabled:opacity-50">
          Restar</button>
      </div>
      <div className="mt-2 flex gap-2">
        <button type="button" onClick={() => setEditing((v) => !v)}
          className="spring rounded-full bg-[var(--surface)] px-3 py-1.5 text-xs font-bold">
          Editar meta</button>
        {!confirmDelete ? (
          <button type="button" onClick={() => setConfirmDelete(true)}
            className="spring rounded-full bg-[var(--surface)] px-3 py-1.5 text-xs font-bold text-[#db2777]">
            Borrar meta</button>
        ) : (
          <>
            <span className="text-xs font-bold">¿Borrar «{goal.name}»?</span>
            <button type="button" disabled={remove.isPending}
              onClick={() => remove.mutate()}
              className="spring rounded-full px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
              style={{ background: "#db2777" }}>Sí, borrar</button>
            <button type="button" onClick={() => setConfirmDelete(false)}
              className="spring rounded-full bg-[var(--surface)] px-3 py-1.5 text-xs font-bold">
              Mejor no</button>
          </>
        )}
      </div>
      {editing && (
        <div className="mt-3 space-y-2">
          <label className={labelCls} htmlFor={`goal-name-${goal.id}`}>
            Nombre *</label>
          <input id={`goal-name-${goal.id}`} value={name} maxLength={60}
            onChange={(e) => setName(e.target.value)} className={inputCls} />
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className={labelCls} htmlFor={`goal-target-${goal.id}`}>
                Objetivo *</label>
              <input id={`goal-target-${goal.id}`} value={target}
                inputMode="decimal"
                onChange={(e) => setTarget(e.target.value)}
                className={inputCls} />
            </div>
            <div>
              <label className={labelCls} htmlFor={`goal-deadline-${goal.id}`}>
                Fecha (opcional)</label>
              <input id={`goal-deadline-${goal.id}`} type="date"
                value={deadline}
                onChange={(e) => setDeadline(e.target.value)}
                className={inputCls} />
            </div>
          </div>
          <button type="button" disabled={saveEdit.isPending}
            onClick={() => saveEdit.mutate()}
            className="spring w-full rounded-2xl py-3 font-extrabold text-white disabled:opacity-50"
            style={{ background: goal.color }}>
            {saveEdit.isPending ? "Guardando…" : "Guardar meta"}</button>
        </div>
      )}
    </div>
  );
}

function Ajustes({ data, fmt, onFlash, invalidate, canWrite, entryCanWrite }: {
  data: Dashboard; fmt: Fmt; onFlash: (m: string) => void;
  invalidate: () => Promise<unknown>; canWrite: boolean;
  entryCanWrite: boolean;
}) {
  const settings = data.settings;
  const update = useMutation({
    mutationFn: api.updateFinSettings,
    onSuccess: () => { void invalidate(); },
    onError: (e) => onFlash(friendlyErrorMessage(
      e instanceof Error ? e.message : "", "No se ha podido guardar")),
  });
  // Secciones visibles: ajuste por usuario 1.0.2; si aún no está,
  // se guarda como antes avisando de que es del hogar.
  const updateSections = useMutation({
    mutationFn: async (visibleSections: Tab[]) => {
      try {
        await api.updateUserSettings({ visibleSections });
        return "solo para ti";
      } catch (e) {
        if (e instanceof ApiError
          && (e.code === "unknown_action" || e.status === 404)) {
          await api.updateFinSettings({ visibleSections });
          return "del hogar (tu ajuste personal aún no está listo)";
        }
        throw e;
      }
    },
    onSuccess: (scope) => {
      onFlash(`Secciones guardadas: ${scope} ✓`); void invalidate();
    },
    onError: (e) => onFlash(friendlyErrorMessage(
      e instanceof Error ? e.message : "", "No se ha podido guardar")),
  });
  const [pendingCurrency, setPendingCurrency] =
    useState<Dashboard["settings"]["currency"] | null>(null);
  const [leisureLocal, setLeisureLocal] = useState<number | null>(null);
  const [themeChoice, setThemeChoice] = useState<string>(() => {
    try { return window.localStorage.getItem("finanzas-theme") ?? "auto"; }
    catch { return "auto"; }
  });
  const [sheetUrl, setSheetUrl] = useState("");
  const [sheetCode, setSheetCode] = useState("");
  const [sheetMsg, setSheetMsg] = useState("");
  const [sheetPendingLocal, setSheetPendingLocal] = useState(false);
  const [confirmSheet, setConfirmSheet] = useState<"connect" | "disconnect" | null>(null);
  const [goalName, setGoalName] = useState("");
  const [goalTarget, setGoalTarget] = useState("");
  const connect = useMutation({
    mutationFn: () => api.connectSheet({
      urlOrId: sheetUrl.trim(), year: data.year,
      // Si estaba en otro hogar, el aviso ya se enseñó: se mueve
      // (moveSheet; replace es sustituir la hoja de ESTE hogar).
      moveSheet: Boolean(sheetOtherHouseholdName(data.sheet)) || undefined }),
    onSuccess: (res) => {
      setSheetPendingLocal(res.status === "pending");
      setSheetMsg(sheetResultMessage(res,
        "Hoja conectada: la app ya enseña los números de tu hoja ✓"));
      void invalidate();
    },
    onError: (e) => {
      // 1.0.4 (caso Pablo): si conectar falla NO se enseña la caja
      // del código como si la pestaña ya existiera en su hoja.
      setSheetPendingLocal(false);
      void invalidate();
      setSheetMsg(friendlyErrorMessage(
        e instanceof Error ? e.message : "",
        "No se ha podido conectar la hoja. Comprueba que la compartiste como Editor con el correo de arriba y vuelve a intentarlo."));
    },
  });
  const verify = useMutation({
    mutationFn: () => api.verifySheetConnection({ code: sheetCode.trim() }),
    onSuccess: (res) => {
      setSheetPendingLocal(false);
      setSheetMsg(sheetResultMessage(res, "Hoja conectada ✓"));
      setSheetCode(""); void invalidate();
    },
    onError: (e) => setSheetMsg(friendlyErrorMessage(
      e instanceof Error ? e.message : "",
      "Ese código no vale o ha caducado. Revisa el código de tu hoja.")),
  });
  const disconnect = useMutation({
    mutationFn: () => api.disconnectSheet(),
    onSuccess: (res) => {
      setSheetMsg(sheetResultMessage(res,
        "Hoja desconectada: vuelves a ver lo apuntado sin hoja."));
      void invalidate();
    },
    onError: (e) => setSheetMsg(friendlyErrorMessage(
      e instanceof Error ? e.message : "", "No se ha podido desconectar la hoja")),
  });
  const refreshSheet = useMutation({
    mutationFn: () => api.getDashboard({ year: data.year, forceSheetRefresh: true }),
    onSuccess: () => { onFlash("Hoja releída ✓"); void invalidate(); },
    onError: (e) => onFlash(friendlyErrorMessage(e instanceof Error ? e.message : "", "No se ha podido leer la hoja")),
  });
  const createGoal = useMutation({
    mutationFn: () => {
      const v = validateGoalDraft({
        name: goalName, targetText: goalTarget,
        currency: data.settings.currency });
      if (v.error) throw new Error(v.error);
      return api.createGoal({ name: goalName.trim(), targetCents: v.cents,
        idempotencyKey: crypto.randomUUID() });
    },
    onSuccess: () => {
      setGoalName(""); setGoalTarget(""); onFlash("Meta creada 🎯"); void invalidate();
    },
    onError: (e) => onFlash(friendlyErrorMessage(e instanceof Error ? e.message : "", "No se ha podido crear la meta")),
  });
  const exportData = useMutation({
    mutationFn: async (): Promise<{ text: string; complete: boolean }> => {
      if (!canExportBackup(canWrite)) {
        throw new Error(VIEWER_NO_EXPORT_MESSAGE);
      }
      // Solo la copia que da la app. Si se bloquea (solo mirar) o
      // falla, NO se fabrica una copia de reserva en el móvil.
      const res = await api.exportFinanzas({
        allYears: true, includeEntries: true });
      const complete = res.complete === true
        || serverBackupLooksComplete(res.backup) || res.scope === "all";
      return {
        text: typeof res.backup === "string"
          ? res.backup : JSON.stringify(res.backup, null, 2),
        complete };
    },
    onSuccess: ({ text, complete }) => {
      const blob = new Blob([text], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = complete
        ? "moneyflow-copia-completa.json" : "moneyflow-copia.json";
      a.click();
      URL.revokeObjectURL(url);
      onFlash(backupDownloadMessage(complete));
    },
    onError: (e) => onFlash(exportFailureMessage(
      e instanceof ApiError ? e : null, canWrite)),
  });
  const [restoreFile, setRestoreFile] = useState<{
    name: string; backup: unknown; complete: boolean } | null>(null);
  const restoreData = useMutation({
    // La pantalla promete sustituir ESTE hogar: hay que decirlo
    // (sin mode/confirmReplace el servidor crearía un hogar nuevo).
    mutationFn: () => api.restoreBackup({ backup: restoreFile!.backup,
      householdId: data.householdId, mode: "replace",
      confirmReplace: true }),
    onSuccess: (res) => {
      setRestoreFile(null);
      onFlash(res.message ?? "Copia restaurada ✓");
      void invalidate();
    },
    onError: (e) => onFlash(e instanceof ApiError
      && (e.code === "unknown_action" || e.status === 404)
      ? "Restaurar copias todavía no está listo: tu copia sigue guardada en tu archivo y no se ha tocado nada."
      : friendlyErrorMessage(e instanceof Error ? e.message : "",
          "No se ha podido restaurar la copia. No se ha tocado nada.")),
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
            Modo «solo mirar»: la moneda y el ocio los cambia quien
            puede apuntar; tus secciones visibles sí son tuyas.</p>
        )}
        <p className="mb-3 text-sm font-semibold text-[var(--dim)]">
          {SETTINGS_SCOPE_TEXT}</p>
        <div className="space-y-5">
          <div>
            <span className={labelCls}>Moneda</span>
            <div className="flex gap-2">
              {(["EUR", "USD", "GBP", "NOK"] as const).map((c) => (
                <button key={c} type="button"
                  disabled={!entryCanWrite || settings.currency === c}
                  onClick={() => setPendingCurrency(c)}
                  className="spring flex-1 rounded-2xl py-3 font-extrabold"
                  style={settings.currency === c
                    ? { background: "#ea580c", color: "#fff" }
                    : { background: "var(--surface-2)" }}>{c}</button>
              ))}
            </div>
            <p className="mt-2 text-xs font-semibold text-[var(--dim)]">
              {CURRENCY_HOUSEHOLD_WARNING}</p>
            {pendingCurrency && (
              <div role="alert" className="mt-2 rounded-[22px] bg-[#d97706]/14 p-4">
                <p className="text-sm font-bold">
                  ¿Cambiar la moneda del hogar a {pendingCurrency}?
                  Los importes no se convierten: solo cambia el símbolo
                  para todo el hogar.</p>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <button type="button"
                    onClick={() => {
                      update.mutate({ currency: pendingCurrency });
                      setPendingCurrency(null);
                    }}
                    className="spring rounded-2xl py-2.5 font-extrabold text-white"
                    style={{ background: "#ea580c" }}>Sí, cambiar</button>
                  <button type="button" onClick={() => setPendingCurrency(null)}
                    className="spring rounded-2xl bg-[var(--surface)] py-2.5 font-bold">
                    Mejor no</button>
                </div>
              </div>
            )}
          </div>
          <div>
            <label className={labelCls} htmlFor="leisure-pct">
              Ocio: {leisureLocal ?? settings.leisurePct}% de tus ingresos de trabajo
              (más ingresos X)</label>
            <input id="leisure-pct" type="range" min={0} max={50} step={1}
              value={leisureLocal ?? settings.leisurePct}
              disabled={!entryCanWrite} className="w-full accent-[#d97706]"
              onChange={(e) => setLeisureLocal(Number(e.target.value))}
              onPointerUp={() => {
                if (leisureLocal !== null
                  && leisureLocal !== settings.leisurePct) {
                  update.mutate({ leisurePct: leisureLocal });
                }
                setLeisureLocal(null);
              }}
              onBlur={() => {
                if (leisureLocal !== null
                  && leisureLocal !== settings.leisurePct) {
                  update.mutate({ leisurePct: leisureLocal });
                }
                setLeisureLocal(null);
              }} />
            <div className="flex justify-between text-xs font-bold text-[var(--dim)]">
              <span>0%</span><span>20% (tu hoja)</span><span>50%</span></div>
          </div>
          <div>
            <span className={labelCls}>Tema</span>
            <div className="flex gap-2">
              {([["auto", "Automático"], ["light", "Claro"],
                ["dark", "Oscuro"]] as const).map(([value, label]) => (
                <button key={value} type="button" aria-pressed={themeChoice === value}
                  onClick={() => {
                    setThemeChoice(value);
                    try {
                      window.localStorage.setItem("finanzas-theme", value);
                      if (value === "auto") {
                        document.documentElement.removeAttribute("data-theme");
                      } else {
                        document.documentElement.setAttribute("data-theme", value);
                      }
                    } catch { /* nada */ }
                  }}
                  className="spring flex-1 rounded-2xl py-3 font-extrabold"
                  style={themeChoice === value
                    ? { background: "#ea580c", color: "#fff" }
                    : { background: "var(--surface-2)" }}>{label}</button>
              ))}
            </div>
          </div>
          <div>
            <span className={labelCls}>Secciones visibles</span>
            <div className="flex flex-wrap gap-2">
              {TABS.map((t) => {
                const on = settings.visibleSections.includes(t.id);
                return (
                  <button key={t.id} type="button" aria-pressed={on}
                    disabled={t.id === "ajustes"}
                    onClick={() => updateSections.mutate(on
                      ? settings.visibleSections.filter((s) => s !== t.id)
                      : [...settings.visibleSections, t.id])}
                    className="spring rounded-full px-4 py-2.5 font-bold disabled:opacity-60"
                    style={on
                      ? { background: SECTION_COLORS[t.id], color: "#fff" }
                      : { background: "var(--surface-2)", color: "var(--dim)" }}>
                    {t.label}</button>
                );
              })}
            </div>
            <p className="mt-2 text-xs text-[var(--dim)]">
              Ajustes siempre se queda, para poder volver a encender el
              resto. Esto es solo para ti, no cambia lo que ve el resto
              del hogar.</p>
          </div>
        </div>
      </Card>

      <Card color="#059669" delay={80}>
        <SectionTitle color="#059669">Tu Google Sheet</SectionTitle>
        {data.mode === "sheet" ? (
          <div className="space-y-3">
            <p className="font-semibold">
              ✅ Conectada{sheet.year ? ` (año ${sheet.year})` : ""}. La app enseña
              lo que dice tu hoja y cada apunte se suma en su mes,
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
            tus datos se guardan en la app y va igual de bien. Conectar
            tu hoja de Google todavía no está activado; cuando lo esté,
            podrás conectarla aquí y la app enseñará sus números tal cual.</p>
        ) : (
          <div className="space-y-4">
            {!canWrite ? (
              <p className="font-semibold">Modo «solo mirar»: conectar la hoja
                lo hace quien puede apuntar en este hogar.</p>
            ) : (<>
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
            </>)}
            {(sheet.pending || sheetPendingLocal) && canWrite && (
              <div className="space-y-3 rounded-[22px] bg-[var(--surface-2)] p-4">
                <p className="font-semibold">
                  En tu hoja ha aparecido una pestaña nueva,
                  «_conexion_app», con un código. Escríbelo aquí:</p>
                <div className="flex gap-2">
                  <input value={sheetCode} maxLength={12}
                    onChange={(e) => setSheetCode(e.target.value.toUpperCase())}
                    placeholder="CÓDIGO" aria-label="Código de conexión de tu hoja"
                    className={`${inputCls} text-center !text-2xl font-extrabold tracking-[0.3em]`} />
                  <button type="button" disabled={verify.isPending || sheetCode.trim().length < 4 || !canWrite}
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
                ? connectSheetWarning102({
                    otherHouseholdName: sheetOtherHouseholdName(sheet),
                    pendingCancelled: sheet.pending })
                : disconnectSheetWarning102({
                    pendingCancelled: sheet.pending })}</p>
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
        {data.mode === "sheet" && entryCanWrite && data.sheetError?.code === "sheet_year_missing" && (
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
        <p className="mb-3 text-sm font-semibold text-[var(--dim)]">
          {GOALS_EXPLANATION}</p>
        <div className="space-y-4">
          {data.goals.map((g) => entryCanWrite ? (
            <GoalManager key={g.id} goal={g} fmt={fmt}
              currency={data.settings.currency} onFlash={onFlash}
              invalidate={invalidate} />
          ) : (
            <GoalRow key={g.id} goal={g} fmt={fmt} />
          ))}
          {entryCanWrite && (<>
          <div className="grid grid-cols-[1fr_8rem] gap-2">
            <input value={goalName} onChange={(e) => setGoalName(e.target.value)}
              placeholder="Nombre *, p. ej. Viaje" maxLength={60}
              aria-label="Nombre de la meta (obligatorio)" className={inputCls} />
            <input value={goalTarget} onChange={(e) => setGoalTarget(e.target.value)}
              placeholder="Objetivo *" inputMode="decimal"
              aria-label="Objetivo de la meta (obligatorio)" className={inputCls} />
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
        {canExportBackup(canWrite) ? (<>
        <button type="button" disabled={exportData.isPending}
          onClick={() => exportData.mutate()}
          className="spring w-full rounded-[22px] py-3.5 font-extrabold text-white disabled:opacity-50"
          style={{ background: "#7c3aed" }}>
          {exportData.isPending ? "Preparando copia…"
            : "Descargar copia de seguridad"}</button>
        <p className="mt-2 text-xs font-semibold text-[var(--dim)]">
          Guarda el archivo en un sitio seguro. Si la copia no pudiera
          incluirlo todo, te lo diremos: nunca la llamaremos completa
          si salió incompleta.</p>
        <div className="mt-4 border-t border-[var(--border)] pt-4">
          <p className="font-extrabold">Restaurar una copia</p>
          <p className="mt-1 text-sm font-semibold text-[var(--dim)]">
            Elige el archivo de copia que descargaste de la app.</p>
          <label className="spring mt-2 block cursor-pointer rounded-[22px] bg-[var(--surface-2)] py-3.5 text-center font-extrabold">
            Elegir archivo de copia
            <input type="file" accept="application/json,.json"
              className="hidden" aria-label="Elegir archivo de copia para restaurar"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file) return;
                if (file.size > 10 * 1024 * 1024) {
                  onFlash("Esa copia pesa más de 10 MB y no la puedo restaurar.");
                  return;
                }
                const parsed = parseBackupFile(await file.text());
                if (!parsed.ok) { onFlash(parsed.error!); return; }
                setRestoreFile({ name: file.name,
                  backup: parsed.backup, complete: parsed.complete });
              }} />
          </label>
          {restoreFile && (
            <div role="alert" className="mt-3 rounded-[22px] bg-[#d97706]/14 p-4">
              <p className="text-sm font-bold">
                Copia «{restoreFile.name}»
                {restoreFile.complete ? "" : " (puede estar incompleta)"}.
                {" "}{RESTORE_BACKUP_WARNING}</p>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <button type="button" disabled={restoreData.isPending || !entryCanWrite}
                  onClick={() => restoreData.mutate()}
                  className="spring rounded-2xl py-2.5 font-extrabold text-white disabled:opacity-50"
                  style={{ background: "#db2777" }}>
                  {restoreData.isPending ? "Restaurando…" : "Sí, restaurar"}</button>
                <button type="button" onClick={() => setRestoreFile(null)}
                  className="spring rounded-2xl bg-[var(--surface)] py-2.5 font-bold">
                  Mejor no</button>
              </div>
            </div>
          )}
        </div>
        </>) : (
          <p className="font-semibold">{VIEWER_NO_EXPORT_MESSAGE}</p>
        )}
        <p className="mt-3 text-center text-xs text-[var(--dim)]">
          MoneyFlow v{APP_VERSION} · app y web al unísono · todo gratis</p>
      </Card>

      <AccountSection onFlash={onFlash} />
    </>
  );
}
