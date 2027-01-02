// MoneyFlow: Inicio / Meses / Categorías / Gráficas / Ajustes.
// Bonita, clara y sencilla: números grandes, un color vivo por
// sección (paleta Home Stuff), pocas cosas por pantalla y apuntar
// un gasto en dos toques (categoría en Inicio -> importe -> Guardar).
import {
  Component, memo, Suspense, useCallback, useEffect, useMemo, useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError, APP_VERSION } from "./api";
import { useAuth } from "./auth";
import type { Category, CountMode, Dashboard, Entry, FinKind, Goal, PickerPrefs, Tab } from "./types";
import { CategoryPicker, DEFAULT_PICKER } from "./picker";
import {
  fmtFor, MONTHS, MONTHS_SHORT, newIdempotencyKey, PALETTE,
  parseAmount, safeColor, SECTION_COLORS, todayKey,
} from "./lib";
import { saveBackupFile } from "./backup-download";
import {
  AnimatedMoney, Card, Icon, ICONS, LazyBoundary, lazyWithRetry,
  ProgressBar, SectionTitle,
} from "./ui";
// Gráficas y sección «Cuenta»: archivos aparte, solo se cargan al
// abrir su pestaña (y en un hueco libre tras arrancar, ver main.tsx).
const IncomeVsExpense = lazyWithRetry(() =>
  import("./charts").then((m) => ({ default: m.IncomeVsExpense })));
const ExpenseDonut = lazyWithRetry(() =>
  import("./charts").then((m) => ({ default: m.ExpenseDonut })));
const SavingsChart = lazyWithRetry(() =>
  import("./charts").then((m) => ({ default: m.SavingsChart })));
const AccountSection = lazyWithRetry(() =>
  import("./account-section").then((m) => ({ default: m.AccountSection })));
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
  budgetsSummary, canExportBackup, CONFIRM_WORDS, confirmWordMatches,
  connectSheetWarning102, entriesForCategory, entriesForMonth,
  CURRENCY_HOUSEHOLD_WARNING, disconnectSheetWarning102,
  entryAuthorLabel, exportFailureMessage, friendlyErrorMessage,
  GOALS_EXPLANATION, groupForKind, householdDisplayName,
  groupSheetWarnings, isFreshStart, isGoalAchieved, isHouseholdOwner,
  largeAmountWarning, nextFocusIndex,
  PLAIN_SUM_WARNING,
  needsLargeAmountConfirmation, otherYearWarning, parseBackupFile,
  clearStableIdempotencyKey, quickCategories, RESTORE_BACKUP_WARNING,
  SAVINGS_EXPLANATION, stableIdempotencyKey, warningConfirmReady,
  searchCategories, searchEntries, SETTINGS_SCOPE_TEXT,
  sheetOtherHouseholdName, showsNumbersWhileSheetPending,
  sheetResultMessage, validateAmountText, validateCategoryDraft,
  validateGoalDraft, validateGoalMoveText, VIEWER_NO_EXPORT_MESSAGE,
  WELCOME_TEXT,
} from "./fin102";
import { useBodyScrollLock } from "./scroll-lock";
import {
  fmtDateKey, LanguageSelector, localeTag, tr, trGroup, trServer, useLang,
} from "./i18n";

// El mini tutorial vive en la web oficial, no dentro del paquete
// OTA: pesaba 597 KB (más de la mitad de cada actualización) y se
// mira una vez. El enlace sigue siendo el mismo tutorial.
const TUTORIAL_URL =
  "https://pablocuadrapareja911.github.io/finanzas/tutorial.html";

const TABS: Array<{ id: Tab; label: string }> = [
  { id: "inicio", label: "Inicio" }, { id: "meses", label: "Meses" },
  { id: "categorias", label: "Categorías" },
  { id: "graficas", label: "Gráficas" }, { id: "ajustes", label: "Ajustes" },
];
const KIND_LABEL: Record<FinKind, string> = {
  income: "Ingreso", income_x: "Ingreso X", expense: "Gasto", saving: "Ahorro",
};
const KIND_PLURAL: Record<FinKind, string> = {
  income: "Ingresos", income_x: "Ingresos X", expense: "Gastos",
  saving: "Ahorros",
};
const GROUPS = ["Ingresos", "Ingresos X", "Ahorros", "Casa", "Transporte",
  "Salud", "Vida diaria", "Ocio", "Personal y Familiar", "Donación", "Otros"];

export function App() {
  const { lang } = useLang();
  const { user, logout } = useAuth();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>("inicio");
  // 1.0.32 (Rocío Android, 2027-01-02 19:26: «Abriendo tus
  // finanzas…» sin cargar): se abre en el año de la copia
  // guardada para pintarla al instante. Antes abría en el año
  // nuevo (2027), la copia era de 2026 y no se pintaba nada
  // mientras el servidor tardaba en responder.
  const ownerKey = ownerKeyFor(user);
  const [activeHouseholdId, setActiveHouseholdId] = useState<string | null>(
    () => readActiveHouseholdId(window.localStorage, ownerKey));
  const cachedSnapshot = useMemo(
    () => readStartupSnapshot(
      window.localStorage, ownerKey, activeHouseholdId),
    [ownerKey, activeHouseholdId]);
  const cached = cachedSnapshot?.dashboard;
  const [year, setYear] = useState(
    () => cached?.year ?? new Date().getFullYear());
  // A2: la copia vieja se pinta provisional en su año, pero al
  // llegar el primer panel fresco se salta al año actual (antes
  // se quedaba atascado en el año de la copia). Si la persona ya
  // cambió el año a mano en esta sesión, manda ella.
  const yearChangedByHand = useRef(false);
  const freshYearJumpDone = useRef(false);
  const changeYearByHand = (next: number) => {
    yearChangedByHand.current = true;
    setYear(next);
  };
  const [flash, setFlash] = useState("");
  const [addFor, setAddFor] = useState<
    { category: Category | null; month?: number } | null>(null);
  const [showApuntarHint, setShowApuntarHint] = useState(() => {
    try { return !window.localStorage.getItem("moneyflow-apuntar-hint"); }
    catch { return false; }
  });
  const dismissApuntarHint = () => {
    setShowApuntarHint(false);
    try { window.localStorage.setItem("moneyflow-apuntar-hint", "1"); }
    catch { /* nada */ }
  };
  const flashTimer = useRef<number | undefined>(undefined);
  const showFlash = useCallback((msg: string) => {
    setFlash(msg);
    window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setFlash(""), 6500);
  }, []);
  const handleAdd = useCallback(
    (c: Category | null, month?: number) => setAddFor({ category: c, month }),
    []);

  // Carga inicial lenta (servidor dormido): salida visible con
  // Reintentar y Cerrar sesión, nunca colgado sin botones.
  const [slowLoad, setSlowLoad] = useState(false);
  // 1.0.32 (Pablo, 2027-01-02 19:25: «Le doy a reintentar y no
  // pasa nada», datos de las 19:00): Reintentar marca este aviso
  // para que la siguiente lectura salte también la caché de hoja
  // del servidor (forceSheetRefresh), no solo la del cliente.
  const forceNextDashboard = useRef(false);
  const query = useQuery({
    queryKey: ["dashboard", ownerKey, activeHouseholdId, year],
    queryFn: () => {
      const force = forceNextDashboard.current;
      forceNextDashboard.current = false;
      return api.getDashboard(
        force ? { year, forceSheetRefresh: true } : { year });
    },
    // Aunque el navegador crea que no hay conexión (en iPhone
    // puede quedarse así), Reintentar intenta de verdad: sin esto
    // la lectura queda «en pausa» y el botón no hace nada visible.
    networkMode: "always",
    // Un solo reintento automático (antes 2, sumados al interno
    // y al tope de 90 s dejaban la carga colgada minutos).
    retry: 1,
    retryDelay: 2_000,
    // 1.0.29 (Pablo, 2027-01-02: el cambio de la hoja tardaba en
    // verse): pinta al instante lo guardado (initialData) y
    // refresca por detrás SIEMPRE al abrir, al volver a primer
    // plano y al recuperar conexión, sin esperar a que caduque
    // una caché larga. El servidor absorbe ráfagas con su caché
    // corta de 5 s y uniendo lecturas simultáneas.
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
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
    if (freshYearJumpDone.current) return;
    // Panel fresco = recién traído del servidor, no la copia.
    if (!query.data || query.dataUpdatedAt === 0
      || query.data === cached) return;
    freshYearJumpDone.current = true;
    const current = new Date().getFullYear();
    if (!yearChangedByHand.current && year !== current) {
      setYear(current);
    }
  }, [query.data, query.dataUpdatedAt, cached, year]);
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

  const invalidate = useCallback(() =>
    queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
  [queryClient]);
  // 1.0.29: en la APK el volver a primer plano no siempre dispara
  // el foco que escucha React Query; se refresca también a mano
  // al hacerse visible o recuperar el foco, como mucho una vez
  // cada 3 s para no machacar el servidor gratis.
  const lastForegroundRefresh = useRef(0);
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      const t = Date.now();
      if (t - lastForegroundRefresh.current < 3_000) return;
      lastForegroundRefresh.current = t;
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    };
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [queryClient]);
  const visibleTabs = TABS.filter((t) =>
    !data || data.settings.visibleSections.includes(t.id) || t.id === "ajustes");
  const activeTab = visibleTabs.some((t) => t.id === tab) ? tab : (visibleTabs[0]?.id ?? "ajustes");
  const currency = data?.settings.currency ?? "EUR";
  // fmt estable entre repintados: las filas memoizadas no se
  // repintan si no cambia moneda ni idioma.
  const fmt = useMemo(() => fmtFor(currency), [currency, lang]);
  const nowMonth = year === new Date().getFullYear()
    ? new Date().getMonth() + 1 : 12;
  const canWrite = canWriteDashboard(data);
  const isOwner = isHouseholdOwner(data, user?.id ?? null);
  useEffect(() => {
    if (!query.isLoading || data) { setSlowLoad(false); return; }
    const id = window.setTimeout(() => setSlowLoad(true), 4000);
    return () => window.clearTimeout(id);
  }, [query.isLoading, data]);
  const sheetInterp = data?.sheetInterpretation ?? null;
  const sheetNeedsConfirm = sheetInterp?.needsConfirmation === true;
  const sheetReadOnly = sheetInterp?.readOnly === true;
  // 1.0.24: apuntar escribe en la hoja de Google también en
  // estructuras flexibles; «+ Apuntar» nunca se esconde.
  const entryCanWrite = canWrite && !sheetNeedsConfirm;
  const availableYears = data?.availableYears ?? data?.sheet?.availableYears
    ?? data?.sheet?.years ?? [];
  const currentYear = new Date().getFullYear();
  const minYear = availableYears.length
    ? Math.min(...availableYears) - 1 : currentYear - 5;
  const maxYear = availableYears.length
    ? Math.max(...availableYears, currentYear) + 1 : currentYear + 1;
  const showingCached = Boolean(data && cached && data === cached
    && (query.isError || query.dataUpdatedAt === 0));
  // Reintentar de verdad (1.0.32): señal visible inmediata
  // («Actualizando…» girando), cancela cualquier lectura colgada
  // —antes el toque se unía a esa petición, que con reintentos
  // podía tardar minutos sin que se viera nada—, refresca
  // saltando cachés y, si falla, lo dice en llano.
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState("");
  const retryDashboard = useCallback(async () => {
    if (retrying) return;
    setRetrying(true);
    setRetryError("");
    forceNextDashboard.current = true;
    try {
      await queryClient.cancelQueries({
        queryKey: ["dashboard", ownerKey, activeHouseholdId, year],
      });
      const result = await query.refetch();
      if (result.isError) {
        setRetryError(friendlyErrorMessage(
          result.error instanceof Error ? result.error.message : "",
          tr("No se ha podido actualizar. Comprueba tu conexión y vuelve a intentarlo.")));
      } else {
        showFlash(tr("Datos actualizados ✓"));
      }
    } catch {
      setRetryError(tr(
        "No se ha podido actualizar. Comprueba tu conexión y vuelve a intentarlo."));
    } finally {
      setRetrying(false);
    }
  }, [retrying, queryClient, ownerKey, activeHouseholdId, year,
    query, showFlash]);
  const retryButtonLabel = retrying || query.isFetching ? (
    <span className="inline-flex items-center gap-2">
      <span aria-hidden="true"
        className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
      {tr("Actualizando…")}
    </span>
  ) : tr("Reintentar");
  // Si la primera lectura falló (p. ej. durante un despliegue) y
  // la app se queda en primer plano, se reintenta sola cada 20 s
  // en vez de quedarse con datos viejos hasta cerrar y abrir.
  const queryIsError = query.isError;
  const queryIsFetching = query.isFetching;
  const refetchDashboard = query.refetch;
  useEffect(() => {
    if (!data || !queryIsError || queryIsFetching) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void refetchDashboard();
    }, 20_000);
    return () => window.clearInterval(id);
  }, [data, queryIsError, queryIsFetching, refetchDashboard]);
  const sectionProps = {
    nowMonth, fmt, onFlash: showFlash, invalidate,
    canWrite: entryCanWrite, meId: user?.id ?? null, isOwner,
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
              ? tr("Conectada a tu hoja de Google")
              : tr("Sin hoja: apuntando en la app")}
          </p>
        </div>
        <div className="flex items-center gap-1 rounded-full bg-[var(--surface-2)] p-1">
          <button type="button" aria-label={tr("Año anterior")}
            disabled={year <= minYear}
            className="spring h-9 w-9 rounded-full font-extrabold disabled:opacity-30"
            onClick={() => changeYearByHand(Math.max(minYear, year - 1))}>‹</button>
          <span className="min-w-16 text-center text-sm font-extrabold">{tr("Año")} {year}</span>
          <button type="button" aria-label={tr("Año siguiente")}
            disabled={year >= maxYear}
            className="spring h-9 w-9 rounded-full font-extrabold disabled:opacity-30"
            onClick={() => changeYearByHand(Math.min(maxYear, year + 1))}>›</button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl space-y-4 px-4 pb-32 pt-2">
        {query.isLoading && !data && (
          <Card><p role="status" className="flex items-center justify-center gap-3 py-8 text-center text-lg font-bold">
            <span aria-hidden="true"
              className="h-6 w-6 animate-spin rounded-full border-[3px] border-current border-t-transparent" />
            {tr("Abriendo tus finanzas…")}</p>
            <p className="text-center text-sm text-[var(--dim)]">
              {tr("Puede tardar un poco en abrir la primera vez.")}</p>
            {slowLoad && (<>
              <p role="status" className="mt-3 text-center text-sm font-semibold">
                {tr("Está tardando más de lo normal. Puedes esperar, reintentarlo o cerrar sesión.")}</p>
              <button type="button" disabled={retrying} aria-live="polite"
                onClick={() => void retryDashboard()}
                className="spring mt-4 w-full rounded-2xl py-3 font-bold text-white disabled:opacity-70"
                style={{ background: "#6366f1" }}>{retryButtonLabel}</button>
              <button type="button" onClick={() => void logout()}
                className="spring mt-2 w-full rounded-2xl bg-[var(--surface-2)] py-3 font-bold">
                {tr("Cerrar sesión")}</button>
            </>)}
          </Card>
        )}
        {query.isError && !data && activeTab !== "ajustes" && (
          <Card color="#db2777">
            <p className="font-bold">{tr("No he podido cargar tus finanzas.")}</p>
            <p className="mt-1 text-sm text-[var(--dim)]">
              {friendlyErrorMessage(
                query.error instanceof Error ? query.error.message : "",
                tr("Inténtalo otra vez."))}</p>
            <button type="button" disabled={retrying} aria-live="polite"
              onClick={() => void retryDashboard()}
              className="spring mt-4 w-full rounded-2xl py-3 font-bold text-white disabled:opacity-70"
              style={{ background: "#6366f1" }}>{retryButtonLabel}</button>
            {retryError && (
              <p role="alert" className="mt-2 text-sm font-bold">{retryError}</p>
            )}
            <button type="button" onClick={() => setTab("ajustes")}
              className="spring mt-2 w-full rounded-2xl bg-[var(--surface-2)] py-3 font-bold">
              {tr("Ir a Ajustes")}</button>
            <button type="button" onClick={() => void logout()}
              className="spring mt-2 w-full rounded-2xl bg-[var(--surface-2)] py-3 font-bold">
              {tr("Cerrar sesión")}</button>
          </Card>
        )}
        {query.isError && !data && activeTab === "ajustes" && (
          <AjustesSinPanel
            error={query.error instanceof Error ? query.error.message : ""}
            year={year} onFlash={showFlash} invalidate={invalidate}
            meId={user?.id ?? null} activeHouseholdId={activeHouseholdId}
            onLogout={() => void logout()}
            onRetry={() => void retryDashboard()} />
        )}
        {data && (
          <div key={activeTab} className="anim-tab space-y-4">
            <YearTabBanner data={data} onFlash={showFlash}
              invalidate={invalidate} isOwner={isOwner} />
            {!canWrite && (
              <div role="status" className="rounded-[22px] bg-[#0284c7]/12 p-4 text-sm font-semibold">
                
{tr("Estás en modo «solo mirar» en este hogar: puedes verlo todo, pero no apuntar ni borrar. Quien creó el hogar puede cambiar tu nivel en Ajustes → Cuenta.")}
</div>
            )}
            {canWrite && !isOwner && (
              <div role="status" className="rounded-[22px] bg-[#0284c7]/12 p-4 text-sm font-semibold">
                {tr("Estás en «puede apuntar»: puedes apuntar y editar o deshacer tus apuntes. Exportar, conectar la hoja y cambiar categorías, presupuestos, metas o ajustes del hogar lo hace quien lo creó.")}
              </div>
            )}
            {canWrite && sheetReadOnly && activeTab === "inicio" && (
              <div role="status" className="rounded-[22px] bg-[#059669]/12 p-4 text-sm font-semibold">
                {tr("En tu hoja no veo celdas seguras para apuntar, así que antes de guardar solo en la app te preguntaré. Tus números de la hoja se leen tal cual.")}
              </div>
            )}
            {query.isError && !showingCached && (
              <div role="alert" className="rounded-[22px] bg-[#d97706]/14 p-4 text-sm font-semibold">
                {tr("No se ha podido actualizar: estás viendo los últimos datos guardados, que pueden no ser los de ahora.")}
                <button type="button" disabled={retrying}
                  aria-live="polite"
                  onClick={() => void retryDashboard()}
                  className="spring ml-2 rounded-full bg-[var(--surface)] px-3 py-1 font-extrabold disabled:opacity-70">
                  {retryButtonLabel}</button>
                {retryError && (
                  <p role="alert" className="mt-2 font-bold">{retryError}</p>
                )}
              </div>
            )}
            {showingCached && cachedSnapshot?.savedAt && (
              <div role="status" className="rounded-[22px] bg-[#d97706]/14 p-4 text-sm font-semibold">
                
{tr("Sin conexión o actualizando: datos de")}{" "}
                {new Date(cachedSnapshot.savedAt).toLocaleString(localeTag())}{tr(". En cuanto el servidor responda se refrescan solos.")}
              <button type="button" disabled={retrying}
                aria-live="polite"
                onClick={() => void retryDashboard()}
                className="spring ml-2 rounded-full bg-[var(--surface)] px-3 py-1 font-extrabold disabled:opacity-70">
                {retryButtonLabel}</button>
              {retryError && (
                <p role="alert" className="mt-2 font-bold">{retryError}</p>
              )}
</div>
            )}
            {activeTab === "inicio" && (
              <SheetWarnings warnings={data.warnings
                .filter((w) => w !== data.sheetError?.message)} />
            )}
            {sheetNeedsConfirm && activeTab !== "ajustes"
              && !showsNumbersWhileSheetPending(sheetNeedsConfirm, isOwner) ? (
              <SheetInterpretationCard data={data} isOwner={isOwner}
                onFlash={showFlash} invalidate={invalidate}
                onAjustes={() => setTab("ajustes")} />
            ) : (<>
            {activeTab !== "ajustes" && sheetInterp
              && sheetInterp.needsConfirmation && (
              <SheetInterpretationCard data={data} isOwner={isOwner}
                onFlash={showFlash} invalidate={invalidate}
                onAjustes={() => setTab("ajustes")} compact />
            )}
            {activeTab === "inicio" && (
              <Inicio data={data} {...sectionProps}
                onAdd={handleAdd} />
            )}
            {activeTab === "meses" && (
              <Meses data={data} {...sectionProps}
                onAdd={handleAdd} />
            )}
            {activeTab === "categorias" && (
              <Categorias data={data} {...sectionProps}
                onAdd={handleAdd} />
            )}
            {activeTab === "graficas" && (
              <LazyBoundary>
                <Suspense fallback={(
                  <Card><p role="status" className="py-8 text-center font-bold">
                    {tr("Cargando…")}</p></Card>
                )}>
                  <IncomeVsExpense months={data.months} currency={currency}
                    currentMonth={nowMonth} />
                  <ExpenseDonut categories={data.categories} currency={currency} />
                  <SavingsChart months={data.months} currency={currency} />
                </Suspense>
              </LazyBoundary>
            )}
            </>)}
            {activeTab === "ajustes" && (
              <Ajustes key={`${data.householdId}-${data.year}`}
                data={data} fmt={fmt} onFlash={showFlash}
                invalidate={invalidate} isOwner={isOwner} />
            )}
          </div>
        )}
      </main>

      {entryCanWrite && data && showApuntarHint && (
        <div role="status" className="anim-rise fixed right-5 z-40 w-64 max-w-[calc(100vw-2.5rem)] rounded-[22px] bg-[#14141c] p-4 text-white shadow-2xl"
          style={{ bottom: "calc(11.75rem + env(safe-area-inset-bottom, 0px))" }}>
          <p className="font-extrabold">{tr("Aquí apuntas gastos e ingresos")}</p>
          <a href={TUTORIAL_URL} target="_blank" rel="noreferrer"
            className="mt-1 block font-bold text-[#a5b4fc] underline">
            {tr("Ver el mini tutorial")}</a>
          <button type="button" onClick={dismissApuntarHint}
            className="spring mt-3 w-full rounded-2xl bg-white/15 py-2.5 font-extrabold">
            {tr("Vale, entendido")}</button>
        </div>
      )}
      {entryCanWrite && data && (
      <button type="button" aria-label={tr("Apuntar un gasto o ingreso")}
        onClick={() => { dismissApuntarHint(); setAddFor({ category: null }); }}
        className="spring fixed right-5 z-40 flex h-16 items-center gap-1 rounded-full px-6 text-lg font-extrabold text-white shadow-[0_12px_30px_rgba(99,102,241,0.45)]"
        style={{ background: "linear-gradient(145deg,#6366f1,#7c3aed)", bottom: "calc(6.75rem + env(safe-area-inset-bottom, 0px))" }}>
        <Icon path={ICONS.plus} size={28} /> {tr("Apuntar")}
      </button>
      )}

      <nav aria-label={tr("Secciones")}
        className="fixed inset-x-0 bottom-0 z-40 border-t border-[var(--border)] bg-[var(--surface)]/92 pb-[env(safe-area-inset-bottom)] backdrop-blur">
        <div className="mx-auto flex max-w-3xl">
          {visibleTabs.map((t) => {
            const active = t.id === activeTab;
            const color = SECTION_COLORS[t.id];
            return (
              <button key={t.id} type="button" onClick={() => setTab(t.id)}
                aria-current={active ? "page" : undefined}
                className="spring flex flex-1 flex-col items-center gap-0.5 py-3 text-[13px] font-bold"
                style={{ color: active ? color : "var(--dim)" }}>
                <span className={active ? "anim-nav-pop" : ""}>
                  <Icon path={ICONS[t.id]} size={24} /></span>
                {tr(t.label)}
                <span className="h-1 w-6 rounded-full"
                  style={{ background: active ? color : "transparent" }} />
              </button>
            );
          })}
        </div>
      </nav>

      {addFor !== null && data && entryCanWrite && (
        <AddEntrySheet data={data}
          initial={addFor.category} initialMonth={addFor.month}
          onClose={() => setAddFor(null)}
          onDone={(msg) => { setAddFor(null); showFlash(msg); void invalidate(); }} />
      )}
      {flash && (
        <div role="status"
          className="anim-island fixed inset-x-4 z-50 mx-auto max-w-md rounded-full bg-[#14141c] px-5 py-3.5 text-center font-bold text-white shadow-2xl"
          style={{ bottom: "calc(17rem + env(safe-area-inset-bottom, 0px))" }}>
          {flash}
        </div>
      )}
    </div>
  );
}

type Fmt = (cents: number) => string;
type SectionProps = {
  data: Dashboard; nowMonth: number; fmt: Fmt;
  onAdd: (c: Category | null, month?: number) => void; onFlash: (m: string) => void;
  invalidate: () => Promise<unknown>;
  canWrite: boolean; meId: number | string | null; isOwner: boolean;
};

function SheetWarnings({ warnings }: { warnings: string[] }) {
  useLang();
  const grouped = groupSheetWarnings(warnings);
  return (<>
    {grouped.plain && (
      <div role="alert"
        className="anim-rise rounded-[22px] bg-[#d97706]/12 p-4 text-sm font-semibold">
        <p>⚠️ {tr(PLAIN_SUM_WARNING)}</p>
        <details className="mt-2">
          <summary className="cursor-pointer font-extrabold text-[#0284c7]">
            {tr("Ver detalle")}</summary>
          {grouped.detail.map((w) => (
            <p key={w} className="mt-2">{trServer(w)}</p>
          ))}
        </details>
      </div>
    )}
    {grouped.rest.map((w) => (
      <div key={w} role="alert"
        className="anim-rise rounded-[22px] bg-[#d97706]/12 p-4 text-sm font-semibold">
        ⚠️ {trServer(w)}
      </div>
    ))}
  </>);
}

function SheetInterpretationCard({ data, isOwner, onFlash, invalidate,
  onAjustes, compact = false }: {
  data: Dashboard; isOwner: boolean; onFlash: (m: string) => void;
  invalidate: () => Promise<unknown>; onAjustes: () => void;
  compact?: boolean;
}) {
  useLang();
  const interp = data.sheetInterpretation;
  const confirm = useMutation({
    // El año que se está mirando: la huella enseñada es de ese año
    // (sin él, confirmar en año nuevo entraba en bucle, Rocío
    // 2027-01-02).
    mutationFn: () => api.confirmSheetInterpretation(
      { signature: interp!.signature, year: data.year }),
    onSuccess: (res) => { onFlash(trServer(res.message)); void invalidate(); },
    onError: (e) => {
      // Si la hoja cambió de verdad, refrescar para enseñar la
      // interpretación nueva una sola vez, nunca la tarjeta vieja
      // en bucle.
      void invalidate();
      onFlash(friendlyErrorMessage(
        e instanceof Error ? e.message : "",
        tr("No se ha podido confirmar. Vuelve a abrir Inicio e inténtalo otra vez.")));
    },
  });
  if (!interp) return null;
  if (compact && interp.layout === "plantilla-pablo") return null;
  return (
    <Card color={interp.needsConfirmation ? "#d97706" : "#0284c7"}>
      <SectionTitle color={interp.needsConfirmation ? "#d97706" : "#0284c7"}>
        {interp.needsConfirmation
          ? tr("Antes de enseñarte números: así he entendido tu hoja")
          : tr("Así he entendido tu hoja")}
      </SectionTitle>
      <p className="font-semibold">
        {interp.needsConfirmation && isOwner
          ? tr("¿Son estos tus números? Si están bien, confirma y a seguir.")
          : interp.needsConfirmation
            ? tr("La hoja está pendiente de confirmar por quien creó el hogar. Mientras tanto puedes ver los números tal como están.")
            : tr("Tu hoja está leída y tus números salen en Inicio. No tienes que hacer nada.")}
      </p>
      {(interp.understood.length > 0 || interp.questions.length > 0) && (
        <details className="mt-3">
          <summary className="cursor-pointer font-extrabold text-[#0284c7]">
            {tr("Ver detalle")}</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm font-semibold">
            {interp.understood.map((line) => <li key={line}>{trServer(line)}</li>)}
          </ul>
          {interp.questions.length > 0 && (
            <div className="mt-2 rounded-2xl bg-[#d97706]/12 p-3 text-sm font-semibold">
              {interp.questions.map((q) => <p key={q}>{trServer(q)}</p>)}
            </div>
          )}
        </details>
      )}
      {interp.needsConfirmation && interp.canConfirm && isOwner && (
        <button type="button" disabled={confirm.isPending}
          onClick={() => confirm.mutate()}
          className="spring mt-4 w-full rounded-2xl py-3.5 font-extrabold text-white disabled:opacity-50"
          style={{ background: "#059669" }}>
          {confirm.isPending ? tr("Confirmando…") : tr("Sí, así es mi hoja")}
        </button>
      )}
      {interp.needsConfirmation && interp.canConfirm && !isOwner && (
        <p className="mt-3 font-semibold">
          {tr("Pide a quien creó el hogar que confirme cómo se lee la hoja.")}</p>
      )}
      {interp.needsConfirmation && !interp.canConfirm && isOwner && (
        <button type="button" onClick={onAjustes}
          className="spring mt-4 w-full rounded-2xl bg-[var(--surface-2)] py-3.5 font-extrabold">
          
{tr("Ir a Ajustes")}
</button>
      )}
    </Card>
  );
}

function YearTabBanner({ data, onFlash, invalidate, isOwner }: {
  data: Dashboard; onFlash: (m: string) => void;
  invalidate: () => Promise<unknown>; isOwner: boolean;
}) {
  useLang();
  const missing = missingSheetYear(data);
  const sheetError = data.sheetError ?? null;
  const create = useMutation({
    mutationFn: () => api.createSheetYearTab({ year: missing! }),
    onSuccess: (res) => {
      onFlash(res.message ? trServer(res.message) : tr("Pestaña {0} creada en tu hoja ✓", [missing]));
      void invalidate();
    },
    onError: (e) => onFlash(friendlyErrorMessage(
      e instanceof Error ? e.message : "",
      tr("No se ha podido crear la pestaña"))),
  });
  const disconnect = useMutation({
    mutationFn: () => api.disconnectSheet(),
    onSuccess: (res) => {
      onFlash(res.message ? trServer(res.message) : tr("Hoja desconectada"));
      void invalidate();
    },
    onError: (e) => onFlash(friendlyErrorMessage(
      e instanceof Error ? e.message : "",
      tr("No se ha podido desconectar la hoja"))),
  });
  if (missing === null && !sheetError) return null;
  const canCreate = missing !== null
    && sheetError?.code === "sheet_year_missing"
    && sheetError.canCreateYearTab;
  const canDisconnect = isOwner && sheetError?.canDisconnect === true
    && (data.sheet.canDisconnect ?? true);
  return (
    <div role="alert" className="anim-rise rounded-[22px] bg-[#d97706]/14 p-4">
      <p className="font-bold">
        {missing !== null
          ? tr("🎉 Año nuevo: falta la pestaña {0} en tu hoja", [missing])
          : tr("⚠️ No he podido leer tu hoja")}</p>
      <p className="mt-1 text-sm font-semibold">
        {sheetError?.message ? trServer(sheetError.message)
          : tr("Tu hoja todavía no tiene la pestaña de {0}. Créala aquí y la app seguirá apuntando en el año nuevo sin tocar tus fórmulas.", [missing])}
        {sheetError
          ? tr(" El resto de la app sigue funcionando: metas, ajustes y apuntes están abajo.")
          : ""}</p>
      {canCreate && (isOwner ? (
        <button type="button" disabled={create.isPending}
          onClick={() => create.mutate()}
          className="spring mt-3 w-full rounded-2xl py-3 font-extrabold text-white disabled:opacity-50"
          style={{ background: "#059669" }}>
          {create.isPending ? tr("Creando…") : tr("Crear pestaña {0}", [missing])}</button>
      ) : (
        <p className="mt-2 text-sm font-semibold">
          
{tr("Pide a quien creó el hogar que la cree desde Ajustes.")}</p>
      ))}
      {canDisconnect && (
        <button type="button" disabled={disconnect.isPending}
          onClick={() => disconnect.mutate()}
          className="spring mt-2 w-full rounded-2xl bg-[var(--surface)] py-3 font-extrabold text-[#db2777] disabled:opacity-50">
          {disconnect.isPending ? tr("Desconectando…") : tr("Desconectar hoja")}</button>
      )}
    </div>
  );
}

function AjustesSinPanel({ error, year, onFlash, invalidate, onRetry,
  meId, activeHouseholdId, onLogout }: {
  error: string; year: number; onFlash: (m: string) => void;
  invalidate: () => Promise<unknown>; onRetry: () => void;
  meId: number | string | null; activeHouseholdId: string | null;
  onLogout: () => void;
}) {
  useLang();
  // Sin panel no se sabe el nivel: crear la pestaña es gestión de
  // la hoja, solo dueño. Se pregunta la lista de hogares; mientras
  // no se sepa, el botón no sale.
  const householdsQuery = useQuery({
    queryKey: ["households-owner-check", activeHouseholdId],
    queryFn: () => api.listHouseholds(),
    staleTime: 60_000, retry: false,
  });
  const isOwner = (() => {
    const res = householdsQuery.data as {
      households?: Array<{ id?: unknown; isOwner?: unknown;
        ownerId?: unknown }>;
      activeHouseholdId?: unknown;
    } | undefined;
    const list = res?.households ?? [];
    const active = list.find(
      (h) => String(h.id) === String(activeHouseholdId))
      ?? list.find((h) => String(h.id) === String(res?.activeHouseholdId))
      ?? list[0];
    if (!active) return false;
    return active.isOwner === true
      || (active.ownerId != null && meId != null
        && String(active.ownerId) === String(meId));
  })();
  // Ajustes accesible aunque el panel falle (p. ej. año sin pestaña).
  const missing = isMissingYearTabError(error) ?? year + 1;
  const create = useMutation({
    mutationFn: () => api.createSheetYearTab({ year: missing }),
    onSuccess: (res) => {
      onFlash(res.message ? trServer(res.message) : tr("Pestaña {0} creada en tu hoja ✓", [missing]));
      void invalidate(); onRetry();
    },
    onError: (e) => onFlash(friendlyErrorMessage(
      e instanceof Error ? e.message : "",
      tr("No se ha podido crear la pestaña"))),
  });
  return (
    <>
      <Card color="#db2777">
        <SectionTitle color="#db2777">{tr("Ajustes")}</SectionTitle>
        <p className="font-semibold">
          
{tr("El panel no ha podido cargar")}{error ? `: ${friendlyErrorMessage(error, tr("Inténtalo otra vez."))}` : "."}</p>
        <p className="mt-1 text-sm text-[var(--dim)]">
          
{isOwner
            ? tr("Si es porque falta la pestaña del año nuevo en tu hoja, créala aquí. Tu cuenta y tus hogares siguen abajo, en Ajustes.")
            : tr("Tu cuenta y tus hogares siguen abajo, en Ajustes.")}</p>
        {isOwner && (
        <button type="button" disabled={create.isPending}
          onClick={() => create.mutate()}
          className="spring mt-4 w-full rounded-2xl py-3.5 font-extrabold text-white disabled:opacity-50"
          style={{ background: "#059669" }}>
          {create.isPending ? tr("Creando…") : tr("Crear pestaña {0}", [missing])}</button>
        )}
        <button type="button" onClick={onRetry}
          className="spring mt-2 w-full rounded-2xl bg-[var(--surface-2)] py-3 font-bold">
          {tr("Reintentar cargar el panel")}</button>
        <button type="button" onClick={onLogout}
          className="spring mt-2 w-full rounded-2xl bg-[var(--surface-2)] py-3 font-bold">
          {tr("Cerrar sesión")}</button>
        <div className="mt-4"><LanguageSelector /></div>
        <p className="mt-3 text-center text-xs text-[var(--dim)]">
          
{tr("MoneyFlow v")}{APP_VERSION}</p>
      </Card>
      <LazyBoundary>
        <Suspense fallback={(
          <Card><p role="status" className="py-8 text-center font-bold">
            {tr("Cargando…")}</p></Card>
        )}>
          <AccountSection onFlash={onFlash} />
        </Suspense>
      </LazyBoundary>
    </>
  );
}

// Memoizada: teclear en el buscador del historial o repintar la
// pantalla no vuelve a pintar cada apunte si no ha cambiado.
const EntryRow = memo(function EntryRow({ entry, fmt, canWrite, meId, isOwner, onFlash, invalidate, onEdit }: {
  entry: Entry; fmt: Fmt; canWrite: boolean;
  meId: number | string | null; isOwner: boolean;
  onFlash: (m: string) => void; invalidate: () => Promise<unknown>;
  onEdit: (e: Entry) => void;
}) {
  useLang();
  const [confirmUndo, setConfirmUndo] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const undo = useMutation({
    mutationFn: () => api.undoEntry({ entryId: entry.id }),
    onSuccess: () => { onFlash(tr("Apunte deshecho. Puedes rehacerlo desde el historial.")); void invalidate(); },
    onError: (e) => onFlash(friendlyErrorMessage(
      e instanceof Error ? e.message : "", tr("No se ha podido deshacer"))),
  });
  const redo = useMutation({
    mutationFn: () => api.redoEntry({ entryId: entry.id }),
    onSuccess: () => { onFlash(tr("Apunte rehecho ✓")); void invalidate(); },
    onError: (e) => onFlash(friendlyErrorMessage(
      e instanceof Error ? e.message : "",
      tr("Todavía no se puede rehacer este apunte. Vuelve a apuntarlo si lo necesitas."))),
  });
  const del = useMutation({
    mutationFn: () => api.deleteEntry({ entryId: entry.id }),
    onSuccess: () => { onFlash(tr("Apunte borrado del todo ✓")); void invalidate(); },
    onError: (e) => onFlash(friendlyErrorMessage(
      e instanceof Error ? e.message : "", tr("No se ha podido borrar"))),
  });
  const d = entryDisplay(entry.kind, entry.amountCents);
  const author = entryAuthorLabel(entry, meId);
  const mineOrOwner = isOwner || (meId != null && entry.createdBy != null
    && String(entry.createdBy) === String(meId));
  return (
    <li className="py-3">
      <div className="flex items-center gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl text-lg"
          style={{ background: `${safeColor(entry.categoryColor)}22` }}>
          {entry.categoryIcon ?? "•"}</span>
        <div className="min-w-0 flex-1">
          <p className={`line-clamp-2 break-words font-bold ${entry.undone ? "line-through opacity-50" : ""}`}>
            {entry.categoryName ?? tr("Apunte")}{entry.note ? ` · ${entry.note}` : ""}</p>
          <p className="text-xs text-[var(--dim)]">
            {fmtDateKey(entry.date)}{author ? ` · ${author}` : ""}
            {entry.undone ? tr(" · deshecho") : ""}</p>
        </div>
        <span className="shrink-0 whitespace-nowrap font-extrabold" style={{ color: d.color }}>
          {d.sign}{fmt(d.absCents)}{d.isRefund ? tr(" devolución") : ""}</span>
      </div>
      {canWrite && mineOrOwner && (
        <div className="mt-2 flex flex-wrap gap-2 pl-[52px]">
          {!entry.undone && (
            <>
              <button type="button" onClick={() => onEdit(entry)}
                className="spring rounded-full bg-[var(--surface-2)] px-4 py-2.5 text-sm font-bold">
                
{tr("Editar")}</button>
              {!confirmUndo ? (
                <button type="button" onClick={() => setConfirmUndo(true)}
                  className="spring rounded-full bg-[var(--surface-2)] px-4 py-2.5 text-sm font-bold">
                  
{tr("Deshacer")}</button>
              ) : (
                <>
                  <span className="text-xs font-bold">{tr("¿Deshacer este apunte?")}</span>
                  <button type="button" disabled={undo.isPending}
                    onClick={() => undo.mutate()}
                    className="spring rounded-full px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50"
                    style={{ background: "#db2777" }}>
                    {undo.isPending ? tr("Deshaciendo…") : tr("Sí, deshacer")}</button>
                  <button type="button" onClick={() => setConfirmUndo(false)}
                    className="spring rounded-full bg-[var(--surface-2)] px-4 py-2.5 text-sm font-bold">
                    
{tr("Mejor no")}</button>
                </>
              )}
            </>
          )}
          {entry.undone && (<>
            <button type="button" disabled={redo.isPending}
              onClick={() => redo.mutate()}
              className="spring rounded-full px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50"
              style={{ background: "#059669" }}>
              {redo.isPending ? tr("Rehaciendo…") : tr("Rehacer")}</button>
            {!confirmDelete ? (
              <button type="button" onClick={() => setConfirmDelete(true)}
                className="spring rounded-full bg-[var(--surface-2)] px-4 py-2.5 text-sm font-bold">
                {tr("Borrar del todo")}</button>
            ) : (<>
              <span className="w-full text-xs font-bold">
                {tr("¿Borrar este apunte del todo? No saldrá más en el historial.")}</span>
              <button type="button" disabled={del.isPending}
                onClick={() => del.mutate()}
                className="spring rounded-full px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50"
                style={{ background: "#db2777" }}>
                {del.isPending ? tr("Borrando…") : tr("Sí, borrar del todo")}</button>
              <button type="button" onClick={() => setConfirmDelete(false)}
                className="spring rounded-full bg-[var(--surface-2)] px-4 py-2.5 text-sm font-bold">
                {tr("Mejor no")}</button>
            </>)}
          </>)}
        </div>
      )}
      {canWrite && !mineOrOwner && !entry.undone
        && canUndoEntry(entry, { id: meId, isOwner, canWrite }) === false && (
        <p className="mt-1 pl-[52px] text-xs text-[var(--dim)]">
          
{tr("Solo quien lo apuntó (o quien creó el hogar) puede editarlo o deshacerlo.")}</p>
      )}
    </li>
  );
});

function HistoryCard({ data, fmt, onFlash, invalidate, canWrite, meId, isOwner }: {
  data: Dashboard; fmt: Fmt; onFlash: (m: string) => void;
  invalidate: () => Promise<unknown>; canWrite: boolean;
  meId: number | string | null; isOwner: boolean;
}) {
  useLang();
  const [open, setOpen] = useState(() => {
    try {
      return window.localStorage.getItem("moneyflow-history-open") !== "0";
    } catch { return true; }
  });
  const toggleOpen = () => setOpen((o) => {
    try {
      window.localStorage.setItem("moneyflow-history-open", o ? "0" : "1");
    } catch { /* sin almacenamiento */ }
    return !o;
  });
  const [query, setQuery] = useState("");
  const [showSearch, setShowSearch] = useState(false);
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState<Entry | null>(null);
  const shown = entries ?? data.entries;
  const rowInvalidate = useCallback(async () => {
    setEntries(null); await invalidate();
  }, [invalidate]);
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
        tr("No se ha podido cargar todo el historial; te enseño los apuntes recientes.")));
    } finally { setLoading(false); }
  };
  return (
    <Card color="#0284c7" delay={360}>
      <button type="button" aria-expanded={open} onClick={toggleOpen}
        className="spring mb-1 flex w-full items-center justify-between gap-3 py-1 text-left">
        <span className="text-lg font-extrabold tracking-tight text-[#0284c7]">
          {tr("Historial completo")}</span>
        <span className="flex items-center gap-1 rounded-full bg-[#0284c7]/12 px-3 py-1.5 text-sm font-extrabold text-[#0284c7]">
          {open ? tr("Ocultar") : tr("Mostrar")}
          <span aria-hidden="true">{open ? "▲" : "▼"}</span>
        </span>
      </button>
      {open && (<>
      {!showSearch && (
        <button type="button" onClick={() => setShowSearch(true)}
          className="spring mb-2 w-full rounded-2xl bg-[var(--surface-2)] py-3 font-extrabold">
          {tr("Buscar un apunte")}</button>
      )}
      {showSearch && (<>
      <div className="mb-3 flex gap-2">
        <label className="sr-only" htmlFor="history-search">{tr("Buscar en el historial")}</label>
        <input id="history-search" value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") void load(0, query); }}
          placeholder={tr("Buscar: comida, nota, quién apuntó…")}
          className={`${inputCls} min-w-0 flex-1`} />
        <button type="button" disabled={loading}
          onClick={() => void load(0, query)}
          className="spring shrink-0 rounded-2xl px-5 font-extrabold text-white disabled:opacity-50"
          style={{ background: "#0284c7" }}>
          {loading ? tr("Buscando…") : tr("Buscar")}</button>
      </div>
      {entries === null && (
        <button type="button" disabled={loading}
          onClick={() => void load(0, "")}
          className="spring mt-2 w-full rounded-2xl bg-[var(--surface-2)] py-3 font-bold disabled:opacity-50">
          
{tr("Ver todos los apuntes")}</button>
      )}
      </>)}
      {shown.length === 0 ? (
        <p className="mt-3 text-[var(--dim)]">
          {query ? tr("Ningún apunte coincide con esa búsqueda.")
            : data.mode === "sheet"
              ? tr("Tu hoja ya cuenta en los totales de arriba. Aquí saldrán los apuntes que hagas desde la app.")
              : tr("Aún no hay apuntes.")}</p>
      ) : (
        <ul className="mt-1 divide-y divide-[var(--border)] pb-24 sm:pb-20">
          {shown.map((e) => (
            <EntryRow key={e.id} entry={e} fmt={fmt} canWrite={canWrite}
              meId={meId} isOwner={isOwner} onFlash={onFlash}
              invalidate={rowInvalidate}
              onEdit={setEditing} />
          ))}
        </ul>
      )}
      {hasMore && (
        <button type="button" disabled={loading}
          onClick={() => void load(shown.length, query)}
          className="spring mt-2 w-full rounded-2xl bg-[var(--surface-2)] py-2.5 font-bold disabled:opacity-50">
          {loading ? tr("Cargando…") : tr("Ver apuntes más antiguos")}</button>
      )}
      </>)}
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

/**
 * Apuntes de un mes o de una categoría, con editar/deshacer igual
 * que en Inicio (EntryRow + AddEntrySheet). Primero pinta los que
 * ya vienen en el panel y luego pide el historial al servidor
 * (con year/month/categoryId; si el servidor los ignora, se filtra
 * aquí igual). «Solo mirar» los ve sin botones.
 */
function FilteredEntries({ data, fmt, onFlash, invalidate, canWrite,
  meId, isOwner, filter, listArgs, emptyText }: {
  data: Dashboard; fmt: Fmt; onFlash: (m: string) => void;
  invalidate: () => Promise<unknown>; canWrite: boolean;
  meId: number | string | null; isOwner: boolean;
  filter: (e: Entry) => boolean;
  listArgs: { year?: number; month?: number; categoryId?: number };
  emptyText: string;
}) {
  useLang();
  const [loaded, setLoaded] = useState<Entry[] | null>(null);
  const [rawCount, setRawCount] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState<Entry | null>(null);
  const shown = loaded ?? data.entries.filter(filter);
  const load = async (offset: number) => {
    setLoading(true);
    try {
      const res = await api.listEntries({ limit: 100, offset, ...listArgs });
      const mine = res.entries.filter(filter);
      setLoaded((prev) => {
        const base = offset === 0 ? [] : (prev ?? []);
        const seen = new Set(base.map((e) => e.id));
        return [...base, ...mine.filter((e) => !seen.has(e.id))];
      });
      setRawCount(offset + res.entries.length);
      setHasMore(res.hasMore ?? res.entries.length >= 100);
    } catch (e) {
      if (offset === 0) {
        setLoaded(data.entries.filter(filter));
        onFlash(friendlyErrorMessage(e instanceof Error ? e.message : "",
          tr("No se ha podido cargar todo el historial; te enseño los apuntes recientes.")));
      }
      setHasMore(false);
    } finally { setLoading(false); }
  };
  useEffect(() => { void load(0); },
    // Solo al montar: el padre remonta con key al cambiar mes/categoría.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []);
  // refresh estable para las filas memoizadas; load va por ref
  // porque filter/listArgs llegan nuevos en cada repintado del padre.
  const loadRef = useRef(load);
  loadRef.current = load;
  const refresh = useCallback(async () => {
    await invalidate(); await loadRef.current(0);
  }, [invalidate]);
  if (shown.length === 0) {
    return (<>
      <p className="mt-3 text-[var(--dim)]">
        {loading ? tr("Cargando apuntes…") : emptyText}</p>
      {hasMore && (
        <button type="button" disabled={loading}
          onClick={() => void load(rawCount)}
          className="spring mt-2 w-full rounded-2xl bg-[var(--surface-2)] py-2.5 font-bold disabled:opacity-50">
          {loading ? tr("Cargando…") : tr("Ver apuntes más antiguos")}</button>
      )}
    </>);
  }
  return (
    <>
      <ul className="mt-1 divide-y divide-[var(--border)]">
        {shown.map((e) => (
          <EntryRow key={e.id} entry={e} fmt={fmt} canWrite={canWrite}
            meId={meId} isOwner={isOwner} onFlash={onFlash}
            invalidate={refresh} onEdit={setEditing} />
        ))}
      </ul>
      {hasMore && (
        <button type="button" disabled={loading}
          onClick={() => void load(rawCount)}
          className="spring mt-2 w-full rounded-2xl bg-[var(--surface-2)] py-2.5 font-bold disabled:opacity-50">
          {loading ? tr("Cargando…") : tr("Ver apuntes más antiguos")}</button>
      )}
      {editing && (
        <AddEntrySheet data={data} entry={editing}
          initial={data.categories.find((c) => c.id === editing.categoryId) ?? null}
          onClose={() => setEditing(null)}
          onDone={(msg) => {
            setEditing(null); onFlash(msg); void refresh();
          }} />
      )}
    </>
  );
}

// 1.0.14: última vez que se hicieron las cuentas (por hogar).
function lastAccountsAgo(at: number): string {
  const mins = Math.floor((Date.now() - at) / 60_000);
  if (mins < 1) return tr("ahora mismo");
  if (mins < 60) return tr("hace {0} min", [mins]);
  const hours = Math.floor(mins / 60);
  if (hours < 24) return hours === 1 ? tr("hace 1 hora") : tr("hace {0} horas", [hours]);
  const days = Math.floor(hours / 24);
  if (days === 1) return tr("ayer");
  if (days < 30) return tr("hace {0} días", [days]);
  const months = Math.floor(days / 30);
  return months === 1 ? tr("hace 1 mes") : tr("hace {0} meses", [months]);
}
const toLocalInput = (at: number): string => {
  const d = new Date(at);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
function LastAccountsCard({ data, canWrite, onFlash, invalidate }: {
  data: Dashboard; canWrite: boolean;
  onFlash: (m: string) => void; invalidate: () => Promise<unknown>;
}) {
  useLang();
  const at = data.settings.lastAccountsAt ?? null;
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const save = useMutation({
    mutationFn: (next: number | null) => api.setLastAccountsAt({ at: next }),
    onSuccess: async () => {
      setEditing(false);
      onFlash(tr("Apuntado ✓"));
      await invalidate();
    },
    onError: (e) => onFlash(friendlyErrorMessage(
      e instanceof Error ? e.message : "",
      tr("No se ha podido guardar. Vuelve a intentarlo."),
      data.settings.currency)),
  });
  return (
    <Card color="#0284c7" delay={30}>
      <SectionTitle color="#0284c7">
        {tr("Última vez que hiciste las cuentas")}</SectionTitle>
      {at ? (
        <p className="text-lg font-extrabold">
          {new Date(at).toLocaleString(localeTag(), {
            day: "numeric", month: "long", year: "numeric",
            hour: "2-digit", minute: "2-digit" })}
          <span className="ml-2 text-sm font-bold text-[#0284c7]">
            ({lastAccountsAgo(at)})</span>
        </p>
      ) : (
        <p className="font-semibold text-[var(--dim)]">
          {tr("Todavía no lo has apuntado.")}</p>
      )}
      {canWrite && !editing && (
        <div className="mt-3 flex gap-2">
          <button type="button" disabled={save.isPending}
            onClick={() => save.mutate(Date.now())}
            className="spring flex-1 rounded-2xl bg-[#0284c7] py-3 font-extrabold text-white disabled:opacity-50">
            {tr("He hecho las cuentas ahora")}</button>
          <button type="button"
            onClick={() => { setValue(toLocalInput(at ?? Date.now())); setEditing(true); }}
            className="spring rounded-2xl bg-[var(--surface-2)] px-4 py-3 font-extrabold">
            {tr("Corregir")}</button>
        </div>
      )}
      {canWrite && editing && (
        <div className="mt-3 space-y-2">
          <label className="block text-sm font-bold text-[var(--dim)]"
            htmlFor="last-accounts-at">
            {tr("Fecha y hora en que hiciste las cuentas")}</label>
          <input id="last-accounts-at" type="datetime-local" value={value}
            max={toLocalInput(Date.now())}
            onChange={(e) => setValue(e.target.value)}
            className="w-full rounded-2xl border-2 border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-lg font-semibold outline-none focus:border-[#0284c7]" />
          <div className="flex gap-2">
            <button type="button" disabled={save.isPending || !value}
              onClick={() => {
                const ms = new Date(value).getTime();
                if (Number.isFinite(ms)) save.mutate(ms);
              }}
              className="spring flex-1 rounded-2xl bg-[#0284c7] py-3 font-extrabold text-white disabled:opacity-50">
              {tr("Guardar")}</button>
            <button type="button" onClick={() => setEditing(false)}
              className="spring rounded-2xl bg-[var(--surface-2)] px-4 py-3 font-extrabold">
              {tr("Cancelar")}</button>
          </div>
          {at && (
            <button type="button" disabled={save.isPending}
              onClick={() => save.mutate(null)}
              className="spring w-full py-1 text-sm font-bold text-[var(--dim)] underline">
              {tr("Borrar esta marca")}</button>
          )}
        </div>
      )}
    </Card>
  );
}

function Inicio({ data, nowMonth, fmt, onAdd, onFlash, invalidate, canWrite, meId, isOwner }: SectionProps) {
  useLang();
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
  const [guideDismissed, setGuideDismissed] = useState(() => {
    try { return Boolean(window.localStorage.getItem("moneyflow-guide-done")); }
    catch { return false; }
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
          🏠 {homeName ?? tr("Tu hogar")}</p>
        <p className="mt-2 font-bold text-white/80">{tr("Ahorrado en")} {data.year} · {tr("este año")}</p>
        <AnimatedMoney cents={s.savingsCents} currency={currency}
          className="block text-5xl font-extrabold tracking-tight" />
        <p className="mt-2 text-sm font-semibold text-white/85">
          {tr(SAVINGS_EXPLANATION)}</p>
        <p className="mt-2 font-semibold text-white/85">
          {tr("Este mes")} ({tr(MONTHS[nowMonth - 1]!)}): {fmt(month.balanceCents)}  {tr("de balance")}
</p>
      </section>

      <LastAccountsCard data={data} canWrite={isOwner}
        onFlash={onFlash} invalidate={invalidate} />

      {isFreshStart(data) && (
        <Card color="#059669" delay={40}>
          <SectionTitle color="#059669">{tr("¡Bienvenido/a! 👋")}</SectionTitle>
          <p className="font-semibold leading-relaxed">{tr(WELCOME_TEXT)}</p>
        </Card>
      )}

      {canWrite && !guideDismissed && data.entries.length === 0 && (
        <Card color="#059669" delay={40}>
          <SectionTitle color="#059669">{tr("Apuntar tu primer gasto o ingreso")}</SectionTitle>
          <ol className="list-decimal space-y-1.5 pl-5 font-semibold">
            <li>{tr("Toca «+ Apuntar»")}</li>
            <li>{tr("Elige la categoría")}</li>
            <li>{tr("Pon el importe y la fecha, y guarda")}</li>
          </ol>
          <a href={TUTORIAL_URL} target="_blank" rel="noreferrer"
            className="mt-3 block font-extrabold text-[#059669] underline">
            {tr("Ver el mini tutorial")}</a>
          <button type="button" onClick={() => {
              setGuideDismissed(true);
              try { window.localStorage.setItem("moneyflow-guide-done", "1"); }
              catch { /* nada */ }
            }}
            className="spring mt-3 w-full rounded-2xl bg-[var(--surface-2)] py-3 font-extrabold">
            {tr("Vale, entendido")}</button>
        </Card>
      )}
      {canWrite && quick.length > 0 && (
      <Card color="#6366f1" delay={240}>
        <SectionTitle color="#6366f1">{tr("Apuntar en dos toques")}</SectionTitle>
        <div className="grid grid-cols-4 gap-2">
          {quick.map((c, i) => (
            <button key={c.id} type="button" onClick={() => onAdd(c)}
              className="spring anim-pop flex flex-col items-center gap-1 rounded-3xl bg-[var(--surface-2)] px-1 py-3"
              style={{ animationDelay: `${i * 50}ms` }}
              aria-label={tr("Apuntar en {0}", [c.name])}>
              <span className="flex h-11 w-11 items-center justify-center rounded-2xl text-xl"
                style={{ background: `${safeColor(c.color)}22` }}>{c.icon}</span>
              <span className="line-clamp-2 text-center text-[13px] font-bold leading-tight">
                {c.name}</span>
            </button>
          ))}
        </div>
      </Card>
      )}
      <div className="grid grid-cols-2 gap-3">
        <Card color="#059669" delay={60} className="!p-4">
          <p className="text-sm font-bold text-[#059669]">{tr("Ingresos")} · {tr("este año")}</p>
          <AnimatedMoney cents={s.incomeCents + s.incomeXCents} currency={currency}
            className="block text-2xl font-extrabold" />
          <p className="text-xs text-[var(--dim)]">
            {tr("Trabajo")} {fmt(s.incomeCents)} · X {fmt(s.incomeXCents)}</p>
        </Card>
        <Card color="#db2777" delay={120} className="!p-4">
          <p className="text-sm font-bold text-[#db2777]">{tr("Gastos")} · {tr("este año")}</p>
          <AnimatedMoney cents={s.expenseCents} currency={currency}
            className="block text-2xl font-extrabold" />
          <p className="text-xs text-[var(--dim)]">
            {tr("Este mes")} ({tr(MONTHS[nowMonth - 1]!)}): {fmt(month.expenseCents)}</p>
        </Card>
      </div>

      <Card color="#d97706" delay={180}>
        <SectionTitle color="#d97706">{tr("Tu ocio (")}{data.settings.leisurePct}%)</SectionTitle>
        <div className="flex items-baseline gap-2">
          <AnimatedMoney cents={s.leisureBalanceCents} currency={currency}
            className="text-4xl font-extrabold tracking-tight" />
          <span className="font-semibold text-[var(--dim)]">
            {s.leisureBalanceCents < 0 ? tr("por encima") : tr("te quedan")}</span>
        </div>
        <details className="mt-3">
          <summary className="cursor-pointer py-2 font-extrabold text-[#d97706]">
            {tr("Cómo se calcula")}</summary>
        <div className="mt-1">
          <ProgressBar color={s.leisureBalanceCents < 0 ? "#db2777" : "#d97706"}
            height={14}
            pct={(s.leisureBudgetCents + s.incomeXCents) > 0
              ? (s.leisureSpentCents / (s.leisureBudgetCents + s.incomeXCents)) * 100 : 0} />
        </div>
        <p className="mt-2 text-sm text-[var(--dim)]">
          
{tr("Ocio")} {data.settings.leisurePct}%: {fmt(s.leisureBudgetCents)} ·
          {tr("Consumido {0} de {1} permitidos", [fmt(s.leisureSpentCents), fmt(s.leisureBudgetCents + s.incomeXCents)])}
          ({data.settings.leisurePct}{tr("% + Ingresos X")} {fmt(s.incomeXCents)})
        </p>
        </details>
      </Card>

      {budgets.length > 0 && (
        <Card color="#db2777" delay={210}>
          <SectionTitle color="#db2777">
            
{tr("Presupuestos de")} {tr(MONTHS[nowMonth - 1]!)}</SectionTitle>
          <ul className="space-y-3">
            {budgets.map((b) => (
              <li key={b.category.id}>
                <div className="flex items-center gap-2 text-sm font-bold">
                  <span>{b.category.icon}</span>
                  <span className="min-w-0 flex-1 line-clamp-2 break-words">{b.category.name}</span>
                  <span style={{ color: b.over ? "#db2777" : "#059669" }}>
                    {b.over
                      ? tr("te pasas por {0}", [fmt(-b.leftCents)])
                      : tr("te quedan {0}", [fmt(b.leftCents)])}</span>
                </div>
                <ProgressBar height={9}
                  color={b.over ? "#db2777" : safeColor(b.category.color)}
                  pct={b.budgetCents > 0
                    ? (b.spentCents / b.budgetCents) * 100 : 0} />
                <p className="text-xs font-semibold text-[var(--dim)]">
                  {fmt(b.spentCents)}  {tr("de")} {fmt(b.budgetCents)}  {tr("este mes")}</p>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {data.goals.length > 0 && (
        <Card color="#059669" delay={300}>
          <SectionTitle color="#059669">{tr("Metas de ahorro")}</SectionTitle>
          <p className="mb-3 text-sm font-semibold text-[var(--dim)]">
            {tr(GOALS_EXPLANATION)}</p>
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
  useLang();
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
              {tr("🎉 conseguida")}</span>)}</span>
        <span className="font-extrabold" style={{ color: safeColor(goal.color) }}>
          {fmt(goal.savedCents)}</span>
        <span className="text-sm text-[var(--dim)]">{tr("de")} {fmt(goal.targetCents)}</span>
      </div>
      <ProgressBar pct={pct} color={safeColor(goal.color)} />
      {goal.deadline && (
        <p className="mt-1 text-xs text-[var(--dim)]">{tr("Para el")} {fmtDateKey(goal.deadline)}</p>)}
    </div>
  );
}

function Meses({ data, nowMonth, fmt, canWrite, onAdd, onFlash,
  invalidate, meId, isOwner }: SectionProps) {
  useLang();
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
              <p className="font-extrabold">{tr(MONTHS_SHORT[i]!)}
                {m.month === nowMonth ? " ·" : ""}</p>
              <p className="mt-1 text-lg font-extrabold leading-tight">
                {fmt(m.balanceCents)}</p>
              <p className={`text-[13px] font-semibold ${active ? "text-white/85" : "text-[var(--dim)]"}`}>
                ↑{fmt(m.incomeCents + m.incomeXCents)} ↓{fmt(m.expenseCents)}</p>
            </button>
          );
        })}
      </div>
      <Card color="#0284c7" delay={120}>
        <SectionTitle color="#0284c7">
          {tr(MONTHS[selected - 1]!)} {data.year}</SectionTitle>
        <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          {[
            [tr("Ingresos"), month.incomeCents + month.incomeXCents, "#059669"],
            [tr("Gastos"), month.expenseCents, "#db2777"],
            [tr("Ocio"), month.leisureCents, "#d97706"],
            [tr("Balance"), month.balanceCents, "#6366f1"],
          ].map(([label, value, color]) => (
            <div key={label as string} className="rounded-2xl bg-[var(--surface-2)] p-3">
              <p className="font-bold" style={{ color: color as string }}>{label}</p>
              <p className="text-xl font-extrabold">{fmt(value as number)}</p>
            </div>
          ))}
        </div>
        {canWrite && (
          <button type="button" onClick={() => onAdd(null, selected)}
            className="spring mt-4 w-full rounded-[22px] py-4 text-lg font-extrabold text-white shadow-lg"
            style={{ background: "linear-gradient(140deg,#0284c7,#6366f1)" }}>
            {tr("+ Apuntar en {0}", [tr(MONTHS[selected - 1]!)])}</button>
        )}
        {cats.length === 0 ? (
          <p className="mt-4 text-[var(--dim)]">{tr("Sin movimientos este mes.")}</p>
        ) : (
          <ul className="mt-4 divide-y divide-[var(--border)]">
            {cats.map(({ c, amount }, i) => (
              <li key={c.id} className="anim-rise flex items-center gap-3 py-2.5"
                style={{ animationDelay: `${i * 35}ms` }}>
                <button type="button" disabled={!canWrite || isArchivedCategory(c)}
                  onClick={() => onAdd(c, selected)}
                  aria-label={tr("Apuntar en {0}", [c.name])}
                  className="spring flex min-w-0 flex-1 items-center gap-3 text-left">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-lg"
                  style={{ background: `${safeColor(c.color)}22` }}>{c.icon}</span>
                <div className="min-w-0 flex-1">
                  <p className={`line-clamp-2 break-words font-bold ${isArchivedCategory(c) ? "opacity-60" : ""}`}>
                    {c.name}{isArchivedCategory(c) ? tr(" · archivada") : ""}</p>
                  <p className="text-sm text-[var(--dim)]">{trGroup(c.group)} · {tr(KIND_LABEL[c.kind])}</p>
                </div>
                </button>
                {(() => { const d = categoryAmountDisplay(c.kind, amount); return (
                <span className="font-extrabold" style={{ color: d.color }}>
                  {d.sign}{fmt(d.absCents)}</span>); })()}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card color="#0284c7" delay={180}>
        <SectionTitle color="#0284c7">
          {tr("Apuntes de {0}", [tr(MONTHS[selected - 1]!)])}</SectionTitle>
        <FilteredEntries key={`${data.year}-${selected}`}
          data={data} fmt={fmt} onFlash={onFlash} invalidate={invalidate}
          canWrite={canWrite} meId={meId} isOwner={isOwner}
          filter={(e) => entriesForMonth([e], data.year, selected).length > 0}
          listArgs={{ year: data.year, month: selected }}
          emptyText={tr("Sin apuntes de la app este mes. Si tu hoja ya cuenta en los totales, aquí saldrán los apuntes que hagas desde la app.")} />
      </Card>
    </>
  );
}

function Categorias({ data, nowMonth, fmt, onAdd, onFlash, invalidate, canWrite, meId, isOwner }: SectionProps) {
  useLang();
  const restore = useMutation({
    mutationFn: (c: Category) => api.restoreCategory({ categoryId: c.id }),
    onSuccess: (res, c) => {
      onFlash(res.message ? trServer(res.message) : tr("«{0}» recuperada{1} ✓", [c.name, c.budgetCents !== null ? tr(" con su presupuesto de {0}/mes", [fmt(c.budgetCents)]) : ""]));
      void invalidate();
    },
    onError: (e) => onFlash(friendlyErrorMessage(
      e instanceof Error ? e.message : "",
      tr("Todavía no se puede recuperar esta categoría. Inténtalo más tarde."))),
  });
  const [editing, setEditing] = useState<Category | null>(null);
  const [creating, setCreating] = useState(false);
  const [assigning, setAssigning] = useState<Category | null>(null);
  const [expandedCat, setExpandedCat] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  // Servidor 1.0.1: archivadas dentro de categories con archived.
  // deletedCategories/deleted solo tolerancia de un servidor viejo.
  const deletedCats = [...new Map([
    ...(data.deletedCategories ?? []),
    ...data.categories.filter(isArchivedCategory),
  ].map((c) => [c.id, c])).values()];
  const groups = useMemo(() => {
    const map = new Map<string, Category[]>();
    const found = search.trim()
      ? searchCategories(data.categories, search)
      : data.categories;
    for (const c of found.filter((x) => !isArchivedCategory(x))) {
      const list = map.get(c.group) ?? [];
      list.push(c); map.set(c.group, list);
    }
    return [...map.entries()];
  }, [data.categories, search]);
  return (
    <>
      <div>
        <label className="sr-only" htmlFor="categories-search">
          {tr("Buscar categoría")}</label>
        <input id="categories-search" value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={tr("Buscar categoría…")} className={inputCls} />
      </div>
      {groups.length === 0 && (
        <Card><p className="font-semibold text-[var(--dim)]">
          {tr("Ninguna categoría se llama así. Prueba con otra palabra o crea una en Categorías.")}</p></Card>
      )}
      {groups.map(([group, cats], gi) => {
        const color = safeColor(cats[0]?.color);
        const total = cats.reduce((s, c) => s + c.annualCents, 0);
        return (
          <Card key={group} color={color} delay={gi * 70}>
            <details open={Boolean(search.trim()) || gi < 3}>
            <summary className="cursor-pointer list-none py-1">
              <span className="flex items-center gap-2 text-lg font-extrabold" style={{ color }}>
                <span className="flex-1">{trGroup(group)}</span>
                <span className="text-sm font-bold text-[var(--dim)]">{tr("este año")}</span>
                <span>{fmt(total)}</span><span aria-hidden>⌄</span>
              </span>
            </summary>
            <ul className="divide-y divide-[var(--border)]">
              {cats.map((c) => {
                const monthAmount = c.monthsCents[nowMonth - 1] ?? 0;
                return (
                  <li key={c.id} className="py-3">
                    <div className="flex items-center gap-3">
                      <button type="button" disabled={!canWrite}
                        onClick={() => onAdd(c)}
                        aria-label={tr("Apuntar en {0}", [c.name])}
                        className="spring flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-xl"
                        style={{ background: `${safeColor(c.color)}22` }}>{c.icon}</button>
                      <div className="min-w-0 flex-1">
                        <button type="button" disabled={!canWrite}
                          onClick={() => onAdd(c)}
                          className="spring text-left text-[17px] font-bold leading-snug">
                          {c.name}</button>
                        <p className="text-sm text-[var(--dim)]">
                          {tr(MONTHS[nowMonth - 1]!)}: {fmt(monthAmount)}
                          {data.mode === "sheet"
                            ? c.sheetRow || c.inSheet ? tr(" · en tu hoja")
                              : tr(" · sin sitio en tu hoja (solo en la app)")
                            : tr(" · solo en la app")}
                          {c.countMode === "subtract" ? tr(" · resta")
                            : c.countMode === "ignore" ? tr(" · no cuenta") : ""}
                        </p>
                      </div>
                      {(() => { const d = categoryAmountDisplay(c.kind, c.annualCents); return (
                      <span className="text-right">
                        <span className="block font-extrabold" style={{ color: d.color }}>
                          {d.sign}{fmt(d.absCents)}</span>
                        <span className="block text-xs font-bold text-[var(--dim)]">
                          {tr("este año")}</span>
                      </span>); })()}
                    </div>
                    <div className="mt-2 flex flex-wrap gap-2 pl-14">
                      {canWrite && (
                      <button type="button" onClick={() => onAdd(c)}
                        className="spring rounded-full px-5 py-2.5 text-[15px] font-extrabold text-white"
                        style={{ background: safeColor(c.color) }}>
                        {tr("+ Apuntar")}</button>
                      )}
                      <button type="button"
                        aria-expanded={expandedCat === c.id}
                        onClick={() => setExpandedCat(
                          expandedCat === c.id ? null : c.id)}
                        className="spring rounded-full bg-[var(--surface-2)] px-4 py-2.5 text-sm font-bold">
                        {expandedCat === c.id
                          ? tr("Ocultar apuntes") : tr("Apuntes")}</button>
                      {isOwner && data.mode === "sheet" && !c.sheetRow && !c.inSheet && c.id > 0 && (
                        <button type="button" onClick={() => setAssigning(c)}
                          className="spring rounded-full px-4 py-2.5 text-sm font-bold text-white"
                          style={{ background: "#059669" }}>
                          {tr("Poner en mi hoja")}</button>
                      )}
                      {isOwner && (
                      <button type="button" onClick={() => setEditing(c)}
                        className="spring rounded-full bg-[var(--surface-2)] px-4 py-2.5 text-sm font-bold">
                        {tr("Nombre y color")}</button>
                      )}
                    </div>
                    {expandedCat === c.id && (
                      <div className="pl-14">
                        <FilteredEntries key={c.id}
                          data={data} fmt={fmt} onFlash={onFlash}
                          invalidate={invalidate} canWrite={canWrite}
                          meId={meId} isOwner={isOwner}
                          filter={(e) => entriesForCategory([e], c.id).length > 0}
                          listArgs={{ categoryId: c.id, year: data.year }}
                          emptyText={tr("Sin apuntes de la app en esta categoría. Aquí saldrán los que hagas desde la app.")} />
                      </div>
                    )}
                    <div className="hidden">
                    </div>
                    {c.budgetCents !== null && (
                      <div className="mt-2 pl-14">
                        <ProgressBar color={monthAmount > c.budgetCents ? "#db2777" : safeColor(c.color)}
                          height={9}
                          pct={c.budgetCents > 0 ? (monthAmount / c.budgetCents) * 100 : 0} />
                        <p className="mt-1 text-xs font-semibold text-[var(--dim)]">
                          
{tr("Presupuesto")} {fmt(c.budgetCents)}{tr("/mes")}
{monthAmount > c.budgetCents
                            ? tr(" · te pasas por {0}", [fmt(monthAmount - c.budgetCents)])
                            : tr(" · te quedan {0}", [fmt(c.budgetCents - monthAmount)])}
                        </p>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            </details>
          </Card>
        );
      })}
      {isOwner && (
      <button type="button" onClick={() => setCreating(true)}
        className="spring w-full rounded-[22px] py-4 text-lg font-extrabold text-white shadow-lg"
        style={{ background: "linear-gradient(140deg,#db2777,#7c3aed)" }}>
        
{tr("+ Nueva categoría tuya")}
</button>
      )}
      {deletedCats.length > 0 && (
        <Card color="#6b7280">
          <details>
          <summary className="cursor-pointer py-2 text-lg font-extrabold text-[#6b7280]">
            {tr("Archivadas ({0})", [deletedCats.length])}</summary>
          <p className="mb-2 text-sm font-semibold text-[var(--dim)]">
            
{tr("Ya no se puede apuntar en ellas, pero su dinero histórico sigue contando en tus totales. Puedes recuperarlas con su presupuesto tal como estaba.")}</p>
          <ul className="divide-y divide-[var(--border)]">
            {deletedCats.map((c) => (
              <li key={`del-${c.id}`} className="flex items-center gap-3 py-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl opacity-60"
                  style={{ background: `${safeColor(c.color)}22` }}>{c.icon}</span>
                <span className="min-w-0 flex-1 line-clamp-2 break-words font-bold opacity-70">
                  {c.name}  {tr("· archivada")}
{c.budgetCents !== null
                    ? tr(" · presupuesto {0}/mes", [fmt(c.budgetCents)]) : ""}</span>
                <span className="font-extrabold">{fmt(c.annualCents)}</span>
                {isOwner && (
                  <button type="button" disabled={restore.isPending}
                    onClick={() => restore.mutate(c)}
                    className="spring shrink-0 rounded-full px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
                    style={{ background: "#059669" }}>
                    
{tr("Recuperar")}</button>
                )}
              </li>
            ))}
          </ul>
          </details>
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
  useLang();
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
    onSuccess: (res) => onDone(res.warning ? trServer(res.warning)
      : (res.alreadyAssigned
        ? tr("«{0}» ya estaba en tu hoja ✓", [category.name])
        : tr("«{0}» ya apunta a tu hoja ✓", [category.name]))),
    onError: (e) => {
      const cents = e instanceof ApiError
        && e.code === "no_free_sheet_row"
        ? inheritedMoneyFromWarning(e.message) : null;
      if (cents !== null) { setInheritedCents(cents); setError(""); return; }
      setError(friendlyErrorMessage(e instanceof Error ? e.message : "",
        tr("No se ha podido poner en tu hoja")));
    },
  });
  return (
    <SheetShell title={tr("Poner «{0}» en tu hoja", [category.name])} color="#059669"
      onClose={onClose} busy={save.isPending}>
      <div className="space-y-4">
        <p className="font-semibold">
          
{tr("Esta categoría está solo en la app porque no tenía sitio en tu hoja. La app buscará un sitio «Otro» libre de")}{" "}
          {trGroup(category.group)} / {tr(KIND_LABEL[category.kind])}  {tr("y sus apuntes irán a tu hoja. Si ese sitio ya tuviera dinero, te avisaremos antes de quedártelo.")}</p>
        {inheritedCents !== null && (
          <div role="alert" className="rounded-[22px] bg-[#d97706]/14 p-4">
            <p className="font-bold">{tr("⚠️ Ese sitio de tu hoja ya tenía dinero")}</p>
            <p className="mt-1 text-sm font-semibold">
              
{tr("El sitio «Otro» libre de")} {trGroup(category.group)} /{" "}
              {tr(KIND_LABEL[category.kind])}  {tr("ya tenía")} {fmt(inheritedCents)}{" "}
              
{tr("apuntados en tu hoja este año. Si se lo asignas a «")}{category.name}{tr("», ese dinero pasará a contar como de esta categoría. ¿Te lo quedas así?")}</p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button type="button" disabled={save.isPending}
                onClick={() => save.mutate(true)}
                className="spring rounded-2xl py-3 font-extrabold text-white disabled:opacity-50"
                style={{ background: "#059669" }}>
                
{tr("Sí, quedármelo")}</button>
              <button type="button" disabled={save.isPending}
                onClick={() => {
                  setInheritedCents(null);
                  setError(tr("Vale: no se ha tocado tu hoja y ese dinero sigue como estaba."));
                }}
                className="spring rounded-2xl bg-[var(--surface-2)] py-3 font-bold">
                
{tr("No, mejor no")}</button>
            </div>
          </div>
        )}
        {error && <p role="alert" className="rounded-2xl bg-[#db2777]/10 p-3 font-bold text-[#db2777]">{error}</p>}
        <button type="button"
          disabled={save.isPending || inheritedCents !== null}
          onClick={() => save.mutate(false)}
          className="spring w-full rounded-[22px] py-4 text-xl font-extrabold text-white disabled:opacity-50"
          style={{ background: "#059669" }}>
          {save.isPending ? tr("Buscando sitio…") : tr("Buscar sitio libre en mi hoja")}</button>
      </div>
    </SheetShell>
  );
}

/**
 * Red de seguridad de las hojas: si algo falla al pintar el
 * contenido, se enseña el aviso y el botón de cerrar dentro del
 * panel, nunca una capa negra bloqueando toda la app (Pablo,
 * 2026-12-31: «se queda en negro transparente y no me deja hacer
 * nada»).
 */
class SheetErrorBoundary extends Component<
  { onClose: () => void; children: React.ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="space-y-4">
        <p className="font-bold text-[#db2777]">
          {tr("Algo ha fallado al abrir esta pantalla. No se ha guardado nada; ciérrala y vuelve a intentarlo.")}
        </p>
        <button type="button" onClick={this.props.onClose}
          className="spring w-full rounded-[22px] bg-[var(--surface-2)] py-4 text-xl font-extrabold">
          {tr("Cerrar")}
        </button>
      </div>
    );
  }
}

function SheetShell({ title, color, onClose, children, busy = false }: {
  title: string; color: string; onClose: () => void;
  children: React.ReactNode;
  /** 1.0.19 (C1): mientras guarda no se cierra: si fallara tras
   * cerrar, el error quedaría invisible y reabrir duplicaría. */
  busy?: boolean;
}) {
  useLang();
  useBodyScrollLock(true);
  const close = () => { if (!busy) onClose(); };
  const panelRef = useRef<HTMLDivElement>(null);
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  // Trampa de foco: al abrir, el foco entra en el modal (o se queda
  // en el campo con autoFocus); Tab circula dentro sin salir a la
  // página de detrás; Escape cierra; al cerrar, el foco vuelve al
  // botón que lo abrió.
  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    if (panel && !panel.contains(document.activeElement)) {
      panel.focus();
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busyRef.current) {
        onCloseRef.current(); return;
      }
      if (e.key !== "Tab" || !panelRef.current) return;
      const focusables = Array.from(panelRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), '
        + 'select:not([disabled]), textarea:not([disabled]), '
        + '[tabindex]:not([tabindex="-1"])'))
        .filter((el) => el.offsetParent !== null || el === document.activeElement);
      if (focusables.length === 0) { e.preventDefault(); return; }
      const current = focusables.indexOf(
        document.activeElement as HTMLElement);
      const next = nextFocusIndex(current, focusables.length, e.shiftKey);
      e.preventDefault();
      focusables[next]?.focus();
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      if (previouslyFocused && document.contains(previouslyFocused)) {
        previouslyFocused.focus();
      }
    };
  }, []);
  // Portal a <body>: la hoja NUNCA vive dentro de un contenedor con
  // transform (la animación de pestaña .anim-tab lo retiene con
  // fill both), porque un ancestro con transform convierte el
  // `fixed` en relativo a ese contenedor: en Categorías, con la
  // página larga y habiendo bajado, el panel quedaba miles de
  // píxeles por debajo de la pantalla y solo se veía el fondo
  // negro transparente bloqueando la app (Pablo, 2026-12-31).
  // Desde <body>, inset-0 es siempre la pantalla que se ve.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center">
      <button type="button" aria-label={tr("Cerrar")} onClick={close}
        disabled={busy} tabIndex={-1}
        className="sheet-backdrop anim-fade absolute inset-0 bg-black/45" />
      <div role="dialog" aria-modal="true" aria-label={title}
        ref={panelRef} tabIndex={-1}
        className="sheet-panel anim-sheet relative max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-[30px] bg-[var(--surface)] p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:rounded-[30px]">
        <div className="mx-auto mb-4 h-1.5 w-12 rounded-full bg-[var(--surface-2)]" />
        <button type="button" aria-label={tr("Cerrar")} onClick={close}
          disabled={busy}
          className="spring absolute right-4 top-4 flex h-11 w-11 items-center justify-center rounded-full bg-[var(--surface-2)] text-xl font-extrabold disabled:opacity-40">
          ✕
        </button>
        <h2 className="mb-4 pr-12 text-2xl font-extrabold tracking-tight"
          style={{ color: safeColor(color) }}>{title}</h2>
        <SheetErrorBoundary onClose={close}>{children}</SheetErrorBoundary>
      </div>
    </div>,
    document.body,
  );
}

/**
 * Confirmación extra para lo sensible (exportar / restaurar):
 * hay que escribir la palabra que se enseña. Sin contraseña, así
 * las cuentas solo-Google no se quedan fuera.
 */
function ConfirmWordDialog({ title, body, word, confirmLabel, busy,
  onCancel, onConfirm }: {
  title: string; body: string; word: string; confirmLabel: string;
  busy: boolean; onCancel: () => void;
  onConfirm: (confirmWord: string) => void;
}) {
  useLang();
  const [typed, setTyped] = useState("");
  const shownWord = tr(word);
  const matches = confirmWordMatches(typed, [shownWord, word]);
  return (
    <SheetShell title={title} color="#db2777" onClose={onCancel} busy={busy}>
      <div className="space-y-4">
        <p className="font-semibold">{body}</p>
        <div>
          <label className={labelCls} htmlFor="confirm-word">
            {tr("Escribe {0} para confirmar", [shownWord])}</label>
          <input id="confirm-word" autoFocus value={typed}
            autoComplete="off" autoCapitalize="characters"
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && matches && !busy) onConfirm(word);
            }}
            placeholder={shownWord} className={`${inputCls} text-center !text-2xl font-extrabold tracking-[0.2em]`} />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" disabled={!matches || busy}
            onClick={() => onConfirm(word)}
            className="spring rounded-2xl py-3.5 font-extrabold text-white disabled:opacity-50"
            style={{ background: "#db2777" }}>
            {busy ? tr("Un momento…") : confirmLabel}</button>
          <button type="button" disabled={busy} onClick={onCancel}
            className="spring rounded-2xl bg-[var(--surface-2)] py-3.5 font-bold disabled:opacity-50">
            {tr("Mejor no")}</button>
        </div>
      </div>
    </SheetShell>
  );
}

const inputCls = "w-full rounded-2xl border-2 border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-lg font-semibold outline-none focus:border-[#6366f1]";
const labelCls = "mb-1.5 block text-sm font-bold text-[var(--dim)]";

function AddEntrySheet({ data, initial, entry, initialMonth, onClose, onDone }: {
  data: Dashboard; initial: Category | null; entry?: Entry | null;
  initialMonth?: number;
  onClose: () => void; onDone: (msg: string) => void;
}) {
  useLang();
  const editing = entry ?? null;
  const [category, setCategory] = useState<Category | null>(initial);
  const [amount, setAmount] = useState(editing
    ? String(editing.amountCents / 100).replace(".", ",") : "");
  const [date, setDate] = useState(editing?.date ?? (initialMonth
    ? `${data.year}-${String(initialMonth).padStart(2, "0")}-${
        initialMonth === new Date().getMonth() + 1
          && data.year === new Date().getFullYear()
          ? String(new Date().getDate()).padStart(2, "0") : "15"}`
    : todayKey()));
  const [note, setNote] = useState(editing?.note ?? "");
  const [error, setError] = useState("");
  const [pickerPrefs, setPickerPrefs] = useState<PickerPrefs>(
    data.pickerPrefs ?? DEFAULT_PICKER);
  const queryClient = useQueryClient();
  const [confirmedWarnings, setConfirmedWarnings] = useState(false);
  const warningShownAt = useRef<number | null>(null);
  const resetWarnings = () => {
    setConfirmedWarnings(false);
    warningShownAt.current = null;
  };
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
  // 1.0.24: ¿hay celda segura en la hoja para esta categoría y mes?
  const writesToSheet = data.mode === "sheet" && Boolean(category)
    && (category!.writableMonths
      ? category!.writableMonths[monthIndex] === true
      : data.sheetInterpretation?.readOnly !== true);
  const noSafeCell = data.mode === "sheet" && Boolean(category)
    && !writesToSheet;
  if (noSafeCell) {
    warnings.push(tr("¿Guardar solo en la app? No saldrá en tu hoja de Google."));
  }

  const idemStore = {
    get: (k: string) => {
      try { return window.sessionStorage.getItem(k); } catch { return null; }
    },
    set: (k: string, v: string | null) => {
      try {
        if (v) window.sessionStorage.setItem(k, v);
        else window.sessionStorage.removeItem(k);
      } catch { /* sin almacenamiento */ }
    },
  };
  const idemFingerprint = () => [
    // M7: el hogar entra en la huella: el mismo apunte en otro
    // hogar no reutiliza la clave de este.
    data.householdId, category?.id ?? "", parseAmount(amount), date,
    note.trim(),
  ].join("|");
  const save = useMutation({
    mutationFn: () => editing
      ? api.editEntry({
          entryId: editing.id, categoryId: category!.id,
          amountCents: parseAmount(amount), date, note: note.trim(),
          allowAppOnly: noSafeCell })
        .then((r) => ({ entry: r.entry, duplicated: false }))
      : api.addEntry({
          categoryId: category!.id, amountCents: parseAmount(amount),
          date, note: note.trim(), allowAppOnly: noSafeCell,
          idempotencyKey: stableIdempotencyKey(
            idemStore, idemFingerprint(), Date.now(), newIdempotencyKey) }),
    onSuccess: (res) => {
      if (!editing) {
        clearStableIdempotencyKey(idemStore, idemFingerprint());
      }
      onDone(editing
      ? tr("Apunte corregido ✓")
      : res.duplicated
        ? tr("Ya estaba apuntado (no se ha duplicado)")
        : noSafeCell
          ? tr("Guardado solo en la app ✓ No sale en tu hoja de Google.")
          : data.mode === "sheet"
            ? tr("Apuntado en tu hoja de Google ✓") : tr("Apuntado ✓"));
    },
    onError: (e) => setError(friendlyErrorMessage(
      e instanceof Error ? e.message : "",
      editing ? tr("No se ha podido corregir el apunte. Vuelve a intentarlo.")
        : tr("No se ha podido apuntar. Vuelve a intentarlo."), currency)),
  });
  const submit = () => {
    // C1/C2: Enter o doble toque mientras guarda no repite.
    if (save.isPending) return;
    // Validar TODO en el cliente antes de crear/guardar nada.
    if (!category) { setError(tr("Elige una categoría.")); return; }
    const v = validateAmountText(amount, category.kind, currency);
    if (v.error) { setError(v.error); return; }
    const dateError = validateEntryDate(date);
    if (dateError) { setError(dateError); return; }
    if (warnings.length > 0 && !confirmedWarnings) {
      // Primer toque: se enseña el aviso y se apunta cuándo. La
      // confirmación exige otro toque tras verlo (C2).
      warningShownAt.current = Date.now();
      setConfirmedWarnings(true);
      setError("");
      return;
    }
    if (warnings.length > 0
      && !warningConfirmReady(warningShownAt.current, Date.now())) {
      return;
    }
    setError(""); save.mutate();
  };
  const isRefund = category?.kind === "expense" && cents < 0;
  return (
    <SheetShell title={editing
        ? tr("Editar apunte{0}", [category ? ` · ${category.icon} ${category.name}` : ""])
        : category ? `${category.icon} ${category.name}` : tr("Apuntar")}
      color={safeColor(category?.color)} onClose={onClose}
      busy={save.isPending}>
      {!category ? (
        <CategoryPicker categories={data.categories} prefs={pickerPrefs}
          onSelect={(c) => { setCategory(c); resetWarnings(); }}
          onSave={async (prefs) => {
            const res = await api.updatePickerPrefs({ prefs });
            setPickerPrefs(res.pickerPrefs);
            void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
          }} />
      ) : (
        <div className="space-y-4">
          <button type="button" onClick={() => { setCategory(null); resetWarnings(); }}
            className="spring text-sm font-bold text-[#6366f1]">
            
{tr("‹ Cambiar de categoría (")}{trGroup(category.group)})</button>
          <div>
            <label className={labelCls} htmlFor="fin-amount">
              
{tr("Importe *")} <span className="font-semibold">{tr("(obligatorio)")}</span></label>
            <input id="fin-amount" autoFocus inputMode="decimal" value={amount}
              required aria-required="true"
              onChange={(e) => { setAmount(e.target.value); resetWarnings(); }}
              onKeyDown={(e) => { if (e.key === "Enter") submit(); }}
              placeholder="0,00" className={`${inputCls} text-center !text-5xl font-extrabold`} />
            {preview && (
              <p role="status" className="mt-2 text-center text-2xl font-extrabold"
                style={{ color: safeColor(category.color) }}>
                {preview}</p>
            )}
            {category.kind === "expense" ? (
              <button type="button" aria-pressed={isRefund}
                onClick={() => {
                  resetWarnings();
                  setAmount((a) => {
                    const t = a.trim();
                    return t.startsWith("-") || t.startsWith("−")
                      ? t.slice(1) : `-${t || ""}`;
                  });
                }}
                className="spring mt-2 w-full rounded-2xl py-2.5 font-bold"
                style={isRefund
                  ? { background: "#059669", color: "#fff" }
                  : { background: "var(--surface-2)", color: "#059669" }}>
                {isRefund ? tr("✓ Es una devolución (suma a tu favor)")
                  : tr("Es una devolución (te devuelven dinero)")}</button>
            ) : (
              <p className="mt-2 text-center text-sm font-semibold text-[var(--dim)]">
                
{tr("En {0} el importe va en positivo; el negativo es solo para devoluciones de gasto.", [tr(KIND_PLURAL[category.kind]).toLowerCase()])}</p>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls} htmlFor="fin-date">{tr("Fecha *")}</label>
              <input id="fin-date" type="date" value={date} required
                aria-required="true"
                onChange={(e) => { setDate(e.target.value); resetWarnings(); }}
                className={inputCls} />
            </div>
            <div>
              <label className={labelCls} htmlFor="fin-note">{tr("Nota (opcional)")}</label>
              <input id="fin-note" value={note} maxLength={200}
                onChange={(e) => setNote(e.target.value)}
                placeholder={tr("p. ej. compra semanal")} className={inputCls} />
            </div>
          </div>
          {category.countMode === "subtract" && Number.isFinite(cents) && cents !== 0 && (
            <p role="status" className="rounded-2xl bg-[#db2777]/10 p-3 text-center text-lg font-extrabold text-[#db2777]">
              {tr("Se restarán {0}", [fmt(Math.abs(cents))])}</p>
          )}
          {category.countMode === "ignore" && (
            <p role="status" className="rounded-2xl bg-[var(--surface-2)] p-3 text-center font-extrabold">
              {tr("No contará en los totales")}</p>
          )}
          {data.mode === "sheet" && (
            <p className="rounded-2xl bg-[var(--surface-2)] p-3 text-sm font-semibold">
              {noSafeCell
                ? tr("No veo una celda segura en tu hoja para «{0}» en ese mes, así que no escribo en tu hoja a ciegas. Si guardas igualmente, quedará solo en la app y se sumará a tus números aquí, pero no saldrá en tu hoja de Google.", [category.name])
                : <>{tr("Se sumará a «")}{category.name}{tr("» en tu hoja de Google, en el mes de la fecha. Las fórmulas y totales de tu hoja no se pisan.")}</>}
            </p>
          )}
          {warnings.length > 0 && (
            <div role="alert" className="space-y-1 rounded-[22px] bg-[#d97706]/14 p-4">
              {warnings.map((w) => (
                <p key={w} className="text-sm font-bold">{w}</p>))}
              <p className="text-sm font-semibold">
                {confirmedWarnings
                  ? tr("Toca «Guardar igualmente» si está bien así.")
                  : tr("Revisa el importe y la fecha antes de guardar.")}</p>
            </div>
          )}
          {error && <p role="alert" className="rounded-2xl bg-[#db2777]/10 p-3 font-bold text-[#db2777]">{error}</p>}
          <button type="button" disabled={save.isPending} onClick={submit}
            className="spring w-full rounded-[22px] py-4 text-xl font-extrabold text-white shadow-lg disabled:opacity-50"
            style={{ background: `linear-gradient(140deg, ${safeColor(category.color)}, ${safeColor(category.color)}bb)` }}>
            {save.isPending ? tr("Guardando…")
              : warnings.length > 0 && !confirmedWarnings
                ? tr("Revisar y guardar")
                : warnings.length > 0 ? tr("Guardar igualmente")
                : editing ? tr("Guardar corrección")
                : category.countMode === "subtract" && preview
                  ? tr("Guardar: se restarán {0}", [fmt(Math.abs(cents))])
                : preview ? tr("Guardar {0}", [fmt(Math.abs(cents))]) : tr("Guardar")}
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
  useLang();
  const [name, setName] = useState(category?.name ?? "");
  const [kind, setKind] = useState<FinKind>(category?.kind ?? "expense");
  // M10: el grupo guardado es canónico en español; se traduce
  // solo al pintar (trGroup en las opciones).
  const [group, setGroup] = useState(category?.group ?? "Vida diaria");
  const [allowDuplicate, setAllowDuplicate] = useState(false);
  const [color, setColor] = useState(safeColor(category?.color, "#db2777"));
  const [icon, setIcon] = useState(category?.icon ?? "⭐");
  const [budget, setBudget] = useState(
    category?.budgetCents != null ? String(category.budgetCents / 100).replace(".", ",") : "");
  const [countMode, setCountMode] = useState<CountMode>(
    category?.countMode ?? "add");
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
    let message = tr("Categoría guardada ✓");
    if (category) {
      const res = await api.updateCategory({ id: category.id,
        name: name.trim(), color, icon, budgetCents: cents, countMode,
        // Categoría solo de la hoja: el servidor crea su ficha propia.
        ...(category.id < 0 ? { sheetCategory: {
          name: category.name, kind: category.kind,
          group: category.group } } : {}) });
      if (res.id) id = res.id;
    } else if (id === null || confirmInherited) {
      const res = await api.createCategory({
        name: name.trim(), kind, group: saveGroup, color, icon: icon || "⭐",
        // Presupuesto en la misma llamada: si algo falla después,
        // la categoría no queda creada a medias sin presupuesto.
        budgetCents: cents, countMode,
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
        throw new Error(friendlyErrorMessage(res.warning, tr("No se ha creado la categoría. Vuelve a intentarlo.")));
      }
      id = res.category.id;
      createdId.current = id;
      message = data.mode === "sheet"
        ? sheetRowMessage({ categoryName: name.trim(), group: trGroup(saveGroup),
            kindLabel: tr(KIND_LABEL[kind]),
            sheetRow: res.category.sheetRow, warning: res.warning })
        : res.warning ? trServer(res.warning) : tr("Categoría creada ✓");
    }
    await api.setBudget({ categoryId: id!, monthlyCents: cents });
    return message;
  };
  const save = useMutation({
    mutationFn: () => doSave(false),
    onSuccess: (msg) => onDone(msg),
    onError: (e) => {
      if (e instanceof Error && e.message === "__inherited__") return;
      setError(friendlyErrorMessage(e instanceof Error ? e.message : "",
        tr("No se ha podido guardar")));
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
        return tr("Categoría creada con los {0} que ya había en tu hoja ✓", [fmt(inherited.cents)]);
      }
      return doSave(true);
    },
    onSuccess: (msg) => onDone(msg),
    onError: (e) => {
      if (e instanceof Error && e.message === "__inherited__") return;
      setError(friendlyErrorMessage(e instanceof Error ? e.message : "",
        tr("No se ha podido guardar")));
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
        return tr("Categoría creada solo en la app: no se ha quedado con ese dinero de tu hoja. Podrás ponerla en tu hoja después desde Categorías.");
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
      setError(tr("No se ha quedado con ese dinero: la categoría no se ha creado (o se ha deshecho). Elige otro grupo."));
    },
    onError: (e) => setError(friendlyErrorMessage(
      e instanceof Error ? e.message : "", tr("No se ha podido deshacer"))),
  });
  const remove = useMutation({
    mutationFn: () => api.deleteCategory({ id: category!.id }),
    onSuccess: () => onDone(
      tr("Categoría borrada de la app; su dinero histórico sigue contando en los totales (tu hoja no se toca)")),
    onError: (e) => setError(friendlyErrorMessage(
      e instanceof Error ? e.message : "", tr("No se ha podido borrar"))),
  });
  return (
    <SheetShell title={category ? tr("Editar categoría") : tr("Nueva categoría")}
      color={color} onClose={onClose}
      busy={save.isPending || confirmInheritedSave.isPending
        || rejectInherited.isPending || remove.isPending}>
      <div className="space-y-4">
        <div className="flex gap-3">
          <div className="w-24">
            <label className={labelCls} htmlFor="cat-icon">{tr("Icono")}</label>
            <input id="cat-icon" value={icon} maxLength={8}
              onChange={(e) => setIcon(e.target.value)}
              className={`${inputCls} text-center !text-2xl`} />
          </div>
          <div className="flex-1">
            <label className={labelCls} htmlFor="cat-name">{tr("Nombre *")} <span className="font-semibold">{tr("(obligatorio)")}</span></label>
            <input id="cat-name" value={name} maxLength={60} autoFocus={!category}
              required aria-required="true"
              onChange={(e) => { setName(e.target.value); setAllowDuplicate(false); }}
              className={inputCls} />
          </div>
        </div>
        {!category && (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls} htmlFor="cat-kind">{tr("Tipo")}</label>
              <select id="cat-kind" value={kind} className={inputCls}
                onChange={(e) => {
                  const next = e.target.value as FinKind;
                  setKind(next);
                  setGroup((g) => groupForKind(next, g));
                }}>
                {(Object.keys(KIND_LABEL) as FinKind[]).map((k) => (
                  <option key={k} value={k}>{tr(KIND_LABEL[k])}</option>))}
              </select>
            </div>
            <div>
              <label className={labelCls} htmlFor="cat-group">{tr("Grupo")}</label>
              <select id="cat-group" value={group} className={inputCls}
                onChange={(e) => setGroup(e.target.value)}>
                {GROUPS.map((g) => <option key={g} value={g}>{trGroup(g)}</option>)}
              </select>
            </div>
          </div>
        )}
        <div>
          <span className={labelCls}>{tr("Color")}</span>
          <div className="flex flex-wrap gap-2">
            {PALETTE.map((c) => (
              <button key={c} type="button" aria-label={tr("Color {0}", [c])}
                onClick={() => setColor(c)}
                className="spring h-11 w-11 rounded-full"
                style={{ background: c,
                  outline: color === c ? "3px solid var(--text)" : "none",
                  outlineOffset: 2 }} />
            ))}
            <input type="color" aria-label={tr("Color a tu gusto")} value={color}
              onChange={(e) => setColor(e.target.value)}
              className="h-11 w-11 cursor-pointer rounded-full border-0 bg-transparent" />
          </div>
        </div>
        <div>
          <span className={labelCls}>{tr("¿Cómo cuenta esta categoría?")}</span>
          <div className="grid grid-cols-3 gap-2" role="radiogroup"
            aria-label={tr("¿Cómo cuenta esta categoría?")}>
            {([
              ["add", tr("Suma"), tr("Lo normal: lo que pongas suma.")],
              ["subtract", tr("Resta"),
                tr("Lo que pongas se resta. Por ejemplo, sacar efectivo del banco.")],
              ["ignore", tr("No cuenta"),
                tr("Solo queda apuntado; no entra en los totales.")],
            ] as Array<[CountMode, string, string]>).map(([mode, label, hint]) => (
              <button key={mode} type="button" role="radio"
                aria-checked={countMode === mode}
                onClick={() => setCountMode(mode)}
                className="spring rounded-3xl p-3 text-left"
                style={countMode === mode
                  ? { background: color, color: "#fff" }
                  : { background: "var(--surface-2)" }}>
                <span className="block text-lg font-extrabold">{label}</span>
                <span className="mt-1 block text-[13px] font-semibold leading-snug">
                  {hint}</span>
              </button>
            ))}
          </div>
        </div>
        <div>
          <label className={labelCls} htmlFor="cat-budget">
            
{tr("Presupuesto al mes (opcional)")}</label>
          <input id="cat-budget" inputMode="decimal" value={budget}
            onChange={(e) => setBudget(e.target.value)}
            placeholder={tr("Sin presupuesto")} className={inputCls} />
        </div>
        {data.mode === "sheet" && !category && (
          <p className="rounded-2xl bg-[var(--surface-2)] p-3 text-sm font-semibold">
            
{tr("En modo hoja, la categoría usará un sitio «Otro» libre de ese grupo y tipo en tu hoja. Si no queda ninguna de ese grupo/tipo, quedará solo en la app y podrás ponerla en tu hoja después desde Categorías. Si ese sitio ya tenía dinero, te avisaremos antes de quedártelo.")}</p>
        )}
        {inherited && (
          <div role="alert" className="rounded-[22px] bg-[#d97706]/14 p-4">
            <p className="font-bold">{tr("⚠️ Ese sitio de tu hoja ya tenía dinero")}</p>
            <p className="mt-1 text-sm font-semibold">
              
{tr("El sitio «Otro» de")} {trGroup(group)} / {tr(KIND_LABEL[kind])}  {tr("ya tenía")}{" "}
              {fmt(inherited.cents)}  {tr("apuntados en tu hoja. Si creas la categoría ahí, ese dinero pasará a contar como de «")}{name.trim()}{tr("». ¿Te lo quedas así?")}</p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button type="button" disabled={confirmInheritedSave.isPending}
                onClick={() => confirmInheritedSave.mutate()}
                className="spring rounded-2xl py-3 font-extrabold text-white disabled:opacity-50"
                style={{ background: "#059669" }}>
                
{tr("Sí, quedármelo")}</button>
              <button type="button" disabled={rejectInherited.isPending}
                onClick={() => rejectInherited.mutate()}
                className="spring rounded-2xl bg-[var(--surface-2)] py-3 font-bold">
                
{tr("No, mejor no")}</button>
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
                
{tr("Crear otra igual igualmente")}</button>
            </div>) : null;
        })()}
        {error && <p role="alert" className="rounded-2xl bg-[#db2777]/10 p-3 font-bold text-[#db2777]">{error}</p>}
        <button type="button" disabled={save.isPending || inherited !== null} onClick={() => save.mutate()}
          className="spring w-full rounded-[22px] py-4 text-xl font-extrabold text-white shadow-lg disabled:opacity-50"
          style={{ background: color }}>
          {save.isPending ? tr("Guardando…") : tr("Guardar categoría")}</button>
        {category && category.id > 0 && !confirmDelete && (
          <button type="button" onClick={() => setConfirmDelete(true)}
            className="spring w-full py-2 font-bold text-[#db2777]">
            
{tr("Borrar esta categoría de la app")}</button>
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
                {remove.isPending ? tr("Borrando…") : tr("Sí, borrar")}</button>
              <button type="button" onClick={() => setConfirmDelete(false)}
                className="spring rounded-2xl bg-[var(--surface-2)] py-3 font-bold">
                
{tr("Mejor no")}</button>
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
  useLang();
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
        ? tr("Sumado a la meta 🎯 (no se resta otra vez de tu ahorro)")
        : tr("Quitado de la meta"));
      void invalidate();
    },
    onError: (e) => onFlash(friendlyErrorMessage(
      e instanceof Error ? e.message : "", tr("No se ha podido mover la meta"))),
  });
  const saveEdit = useMutation({
    mutationFn: () => {
      const v = validateGoalDraft({ name, targetText: target, currency });
      if (v.error) throw new Error(v.error);
      return api.updateGoal({ id: goal.id, name: name.trim(),
        targetCents: v.cents, deadline: deadline || null });
    },
    onSuccess: () => { setEditing(false); onFlash(tr("Meta guardada ✓")); void invalidate(); },
    onError: (e) => onFlash(friendlyErrorMessage(
      e instanceof Error ? e.message : "", tr("No se ha podido guardar la meta"))),
  });
  const remove = useMutation({
    mutationFn: () => api.deleteGoal({ id: goal.id }),
    onSuccess: () => { onFlash(tr("Meta borrada")); void invalidate(); },
    onError: (e) => onFlash(friendlyErrorMessage(
      e instanceof Error ? e.message : "", tr("No se ha podido borrar la meta"))),
  });
  return (
    <div className="rounded-[22px] bg-[var(--surface-2)] p-4">
      <GoalRow goal={goal} fmt={fmt} />
      <div className="mt-3 flex gap-2">
        <label className="sr-only" htmlFor={`goal-move-${goal.id}`}>
          
{tr("Importe libre para la meta")} {goal.name}</label>
        <input id={`goal-move-${goal.id}`} value={moveText}
          inputMode="decimal" placeholder={tr("Importe, p. ej. 25")}
          onChange={(e) => setMoveText(e.target.value)}
          className={`${inputCls} min-w-0 flex-1`} />
        <button type="button" disabled={move.isPending}
          onClick={() => move.mutate("add")}
          className="spring shrink-0 rounded-2xl px-4 font-extrabold text-white disabled:opacity-50"
          style={{ background: safeColor(goal.color) }}>{tr("Sumar")}</button>
        <button type="button" disabled={move.isPending}
          onClick={() => move.mutate("subtract")}
          className="spring shrink-0 rounded-2xl bg-[var(--surface)] px-4 font-extrabold disabled:opacity-50">
          {tr("Restar")}</button>
      </div>
      <div className="mt-2 flex gap-2">
        <button type="button" onClick={() => setEditing((v) => !v)}
          className="spring rounded-full bg-[var(--surface)] px-3 py-1.5 text-xs font-bold">
          
{tr("Editar meta")}</button>
        {!confirmDelete ? (
          <button type="button" onClick={() => setConfirmDelete(true)}
            className="spring rounded-full bg-[var(--surface)] px-3 py-1.5 text-xs font-bold text-[#db2777]">
            
{tr("Borrar meta")}</button>
        ) : (
          <>
            <span className="text-xs font-bold">{tr("¿Borrar «")}{goal.name}»?</span>
            <button type="button" disabled={remove.isPending}
              onClick={() => remove.mutate()}
              className="spring rounded-full px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
              style={{ background: "#db2777" }}>{tr("Sí, borrar")}</button>
            <button type="button" onClick={() => setConfirmDelete(false)}
              className="spring rounded-full bg-[var(--surface)] px-3 py-1.5 text-xs font-bold">
              
{tr("Mejor no")}</button>
          </>
        )}
      </div>
      {editing && (
        <div className="mt-3 space-y-2">
          <label className={labelCls} htmlFor={`goal-name-${goal.id}`}>
            
{tr("Nombre *")}</label>
          <input id={`goal-name-${goal.id}`} value={name} maxLength={60}
            onChange={(e) => setName(e.target.value)} className={inputCls} />
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className={labelCls} htmlFor={`goal-target-${goal.id}`}>
                {tr("Objetivo *")}</label>
              <input id={`goal-target-${goal.id}`} value={target}
                inputMode="decimal"
                onChange={(e) => setTarget(e.target.value)}
                className={inputCls} />
            </div>
            <div>
              <label className={labelCls} htmlFor={`goal-deadline-${goal.id}`}>
                
{tr("Fecha (opcional)")}</label>
              <input id={`goal-deadline-${goal.id}`} type="date"
                value={deadline}
                onChange={(e) => setDeadline(e.target.value)}
                className={inputCls} />
            </div>
          </div>
          <button type="button" disabled={saveEdit.isPending}
            onClick={() => saveEdit.mutate()}
            className="spring w-full rounded-2xl py-3 font-extrabold text-white disabled:opacity-50"
            style={{ background: safeColor(goal.color) }}>
            {saveEdit.isPending ? tr("Guardando…") : tr("Guardar meta")}</button>
        </div>
      )}
    </div>
  );
}

function Fold({ title, color, open = false, children }: {
  title: string; color: string; open?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Card color={color}>
      <details open={open}>
        <summary className="cursor-pointer list-none py-1">
          <span className="flex items-center gap-2 text-lg font-extrabold"
            style={{ color }}>
            <span className="flex-1">{title}</span><span aria-hidden>⌄</span>
          </span>
        </summary>
        <div className="mt-3">{children}</div>
      </details>
    </Card>
  );
}

function Ajustes({ data, fmt, onFlash, invalidate, isOwner }: {
  data: Dashboard; fmt: Fmt; onFlash: (m: string) => void;
  invalidate: () => Promise<unknown>; isOwner: boolean;
}) {
  useLang();
  const settings = data.settings;
  const update = useMutation({
    mutationFn: api.updateFinSettings,
    onSuccess: () => { void invalidate(); },
    onError: (e) => onFlash(friendlyErrorMessage(
      e instanceof Error ? e.message : "", tr("No se ha podido guardar"))),
  });
  // Secciones visibles: ajuste por usuario 1.0.2; si aún no está,
  // se guarda como antes avisando de que es del hogar.
  const updateSections = useMutation({
    mutationFn: async (visibleSections: Tab[]) => {
      try {
        await api.updateUserSettings({ visibleSections });
        return tr("solo para ti");
      } catch (e) {
        if (e instanceof ApiError
          && (e.code === "unknown_action" || e.status === 404)) {
          await api.updateFinSettings({ visibleSections });
          return tr("del hogar (tu ajuste personal aún no está listo)");
        }
        throw e;
      }
    },
    onSuccess: (scope) => {
      onFlash(tr("Secciones guardadas: {0} ✓", [scope])); void invalidate();
    },
    onError: (e) => onFlash(friendlyErrorMessage(
      e instanceof Error ? e.message : "", tr("No se ha podido guardar"))),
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
        tr("Hoja conectada: la app ya enseña los números de tu hoja ✓")));
      void invalidate();
    },
    onError: (e) => {
      // 1.0.4 (caso Pablo): si conectar falla NO se enseña la caja
      // del código como si la pestaña ya existiera en su hoja.
      setSheetPendingLocal(false);
      void invalidate();
      setSheetMsg(friendlyErrorMessage(
        e instanceof Error ? e.message : "",
        tr("No se ha podido conectar la hoja. Comprueba que la compartiste como Editor con el correo de arriba y vuelve a intentarlo.")));
    },
  });
  const verify = useMutation({
    mutationFn: () => api.verifySheetConnection({ code: sheetCode.trim() }),
    onSuccess: (res) => {
      setSheetPendingLocal(false);
      setSheetMsg(sheetResultMessage(res, tr("Hoja conectada ✓")));
      setSheetCode(""); void invalidate();
    },
    onError: (e) => setSheetMsg(friendlyErrorMessage(
      e instanceof Error ? e.message : "",
      tr("Ese código no vale o ha caducado. Revisa el código de tu hoja."))),
  });
  const disconnect = useMutation({
    mutationFn: () => api.disconnectSheet(),
    onSuccess: (res) => {
      setSheetMsg(sheetResultMessage(res,
        tr("Hoja desconectada: vuelves a ver lo apuntado sin hoja.")));
      void invalidate();
    },
    onError: (e) => setSheetMsg(friendlyErrorMessage(
      e instanceof Error ? e.message : "", tr("No se ha podido desconectar la hoja"))),
  });
  const approveSheet = useMutation({
    mutationFn: (requesterUserId: number) =>
      api.approveSheetConnection({ requesterUserId }),
    onSuccess: (res) => { setSheetMsg(sheetResultMessage(res,
      tr("Hoja aprobada ✓"))); void invalidate(); },
    onError: (e) => setSheetMsg(friendlyErrorMessage(
      e instanceof Error ? e.message : "", tr("No se ha podido aprobar"))),
  });
  const rejectSheet = useMutation({
    mutationFn: (requesterUserId: number) =>
      api.rejectSheetConnection({ requesterUserId }),
    onSuccess: (res) => { setSheetMsg(sheetResultMessage(res,
      tr("Solicitud rechazada"))); void invalidate(); },
    onError: (e) => setSheetMsg(friendlyErrorMessage(
      e instanceof Error ? e.message : "", tr("No se ha podido rechazar"))),
  });
  const refreshSheet = useMutation({
    mutationFn: () => api.getDashboard({ year: data.year, forceSheetRefresh: true }),
    onSuccess: () => { onFlash(tr("Hoja releída ✓")); void invalidate(); },
    onError: (e) => onFlash(friendlyErrorMessage(e instanceof Error ? e.message : "", tr("No se ha podido leer la hoja"))),
  });
  const goalIdemKey = useRef(newIdempotencyKey());
  const createGoal = useMutation({
    mutationFn: () => {
      const v = validateGoalDraft({
        name: goalName, targetText: goalTarget,
        currency: data.settings.currency });
      if (v.error) throw new Error(v.error);
      return api.createGoal({ name: goalName.trim(), targetCents: v.cents,
        idempotencyKey: goalIdemKey.current });
    },
    onSuccess: () => {
      goalIdemKey.current = newIdempotencyKey();
      setGoalName(""); setGoalTarget(""); onFlash(tr("Meta creada 🎯")); void invalidate();
    },
    onError: (e) => onFlash(friendlyErrorMessage(e instanceof Error ? e.message : "", tr("No se ha podido crear la meta"))),
  });
  const [confirmExport, setConfirmExport] = useState(false);
  const [confirmRestore, setConfirmRestore] = useState(false);
  const exportData = useMutation({
    mutationFn: async (confirmWord: string):
      Promise<{ complete: boolean }> => {
      if (!canExportBackup(isOwner)) {
        throw new Error(tr(VIEWER_NO_EXPORT_MESSAGE));
      }
      // Solo la copia que da la app. Si se bloquea (no dueño) o
      // falla, NO se fabrica una copia de reserva en el móvil.
      const res = await api.exportFinanzas({
        allYears: true, includeEntries: true, confirmWord });
      const complete = res.complete === true
        || serverBackupLooksComplete(res.backup) || res.scope === "all";
      const text = typeof res.backup === "string"
        ? res.backup : JSON.stringify(res.backup, null, 2);
      // A3: en la APK se guarda/comparte con Filesystem+Share y
      // en web se descarga revocando con retardo. El éxito solo
      // se enseña cuando la entrega termina de verdad.
      try {
        await saveBackupFile(
          complete ? "moneyflow-copia-completa.json"
            : "moneyflow-copia.json", text);
      } catch {
        throw new Error("__backup_delivery__");
      }
      return { complete };
    },
    onSuccess: ({ complete }) => {
      setConfirmExport(false);
      onFlash(backupDownloadMessage(complete));
    },
    onError: (e) => {
      setConfirmExport(false);
      onFlash(e instanceof Error && e.message === "__backup_delivery__"
        ? tr("No se ha guardado la copia. Vuelve a intentarlo y elige dónde guardarla.")
        : exportFailureMessage(
            e instanceof ApiError ? e : null, isOwner));
    },
  });
  const [restoreFile, setRestoreFile] = useState<{
    name: string; backup: unknown; complete: boolean } | null>(null);
  const restoreData = useMutation({
    // La pantalla promete sustituir ESTE hogar: hay que decirlo
    // (sin mode/confirmReplace el servidor crearía un hogar nuevo).
    mutationFn: (confirmWord: string) => api.restoreBackup({
      backup: restoreFile!.backup,
      householdId: data.householdId, mode: "replace",
      confirmReplace: true, confirmWord }),
    onSuccess: (res) => {
      setConfirmRestore(false);
      setRestoreFile(null);
      onFlash(res.message ? trServer(res.message) : tr("Copia restaurada ✓"));
      void invalidate();
    },
    onError: (e) => { setConfirmRestore(false); onFlash(e instanceof ApiError
      && (e.code === "unknown_action" || e.status === 404)
      ? tr("Restaurar copias todavía no está listo: tu copia sigue guardada en tu archivo y no se ha tocado nada.")
      : friendlyErrorMessage(e instanceof Error ? e.message : "",
          tr("No se ha podido restaurar la copia. No se ha tocado nada."))); },
  });
  const nextYear = new Date().getFullYear() + 1;
  const missingYear = missingSheetYear(data);
  const createYearTab = useMutation({
    mutationFn: (year: number) => api.createSheetYearTab({ year }),
    onSuccess: (res, year) => {
      onFlash(res.message ? trServer(res.message) : tr("Pestaña {0} creada en tu hoja ✓", [year]));
      void invalidate();
    },
    onError: (e) => onFlash(friendlyErrorMessage(
      e instanceof Error ? e.message : "",
      tr("No se ha podido crear la pestaña"))),
  });
  const sheet = data.sheet;
  return (
    <>
      <Card color="#6366f1">
        <SectionTitle color="#6366f1">{tr("Idioma")}</SectionTitle>
        <LanguageSelector />
      </Card>
      <Fold title={tr("Mi hoja de Google")} color="#059669"
        open={data.mode !== "sheet"}>
        {data.mode === "sheet" ? (
          <div className="space-y-3">
            <p className="font-semibold">
              
{tr("✅ Conectada")}{sheet.year ? tr(" (año {0})", [sheet.year]) : ""}{tr(". La app enseña lo que dice tu hoja y cada apunte se suma en su mes, sin tocar tus fórmulas.")}</p>
            {isOwner && (
            <div className="grid grid-cols-2 gap-2">
              <button type="button" disabled={refreshSheet.isPending}
                onClick={() => refreshSheet.mutate()}
                className="spring rounded-2xl py-3 font-bold text-white disabled:opacity-50"
                style={{ background: "#059669" }}>
                {refreshSheet.isPending ? tr("Leyendo…") : tr("Releer mi hoja")}</button>
              {isOwner && (
              <button type="button"
                disabled={disconnect.isPending
                  || !(sheet.canDisconnect ?? true)}
                onClick={() => setConfirmSheet("disconnect")}
                className="spring rounded-2xl bg-[var(--surface-2)] py-3 font-bold text-[#db2777] disabled:opacity-50">
                {tr("Desconectar")}</button>
              )}
            </div>
            )}
          </div>
        ) : !sheet.configured ? (
          <p className="leading-relaxed text-[var(--dim)]">
            
{tr("Ahora mismo funcionas")} <strong className="text-[var(--text)]">{tr("sin hoja")}</strong>{tr(": tus datos se guardan en la app y va igual de bien. Conectar tu hoja de Google todavía no está activado; cuando lo esté, podrás conectarla aquí y la app enseñará sus números tal cual.")}</p>
        ) : (
          <div className="space-y-4">
            <p className="text-sm font-extrabold text-[#059669]" role="status">
              {(sheet.pending || sheetPendingLocal)
                ? tr("Paso 3 de 3: escribe el código")
                : sheetUrl.trim() ? tr("Paso 2 de 3: pega el enlace")
                : tr("Paso 1 de 3: comparte tu hoja")}</p>
            {data.level === "viewer" ? (
              <p className="font-semibold">{tr("Conectar la hoja lo hace quien creó el hogar.")}</p>
            ) : (<>
            {!isOwner && (
              <p className="rounded-2xl bg-[#d97706]/14 p-3 font-bold">
                {tr("Puedes pedir conectar tu hoja: quien creó el hogar tendrá que aprobarlo antes de que se conecte.")}</p>
            )}
            <p className="rounded-2xl bg-[#059669]/12 p-3 font-bold">
              {tr("Tu hoja no se rompe: no tocamos tus fórmulas y puedes desconectarla cuando quieras.")}</p>
            <ol className="list-decimal space-y-3 pl-5 font-semibold leading-relaxed">
              <li><strong>{tr("Comparte tu hoja")}</strong>
                <span className="block text-sm text-[var(--dim)]">
                  {tr("Editor hace falta para que la app pueda sumar tus apuntes en tu hoja.")}</span>
                {tr("Abre tu hoja de Google → Compartir → añade este correo como")}
<strong> {tr("Editor")}</strong> {tr("(desmarca «Notificar»):")}
                <span className="mt-1 flex items-center gap-2">
                  <code className="min-w-0 flex-1 break-all rounded-xl bg-[var(--surface-2)] px-3 py-2 text-sm">
                    {sheet.serviceEmail}</code>
                  <button type="button" className="spring shrink-0 rounded-xl px-3 py-2 font-bold text-white"
                    style={{ background: "#059669" }}
                    onClick={() => {
                      void navigator.clipboard?.writeText(sheet.serviceEmail ?? "")
                        .then(() => onFlash(tr("Correo copiado ✓")))
                        .catch(() => onFlash(tr("No se ha podido copiar")));
                    }}>{tr("Copiar")}</button>
                </span></li>
              <li><strong>{tr("Pega el enlace")}</strong><span className="block">{tr("Pega aquí el enlace de tu hoja:")}</span></li>
            </ol>
            <input value={sheetUrl} onChange={(e) => setSheetUrl(e.target.value)}
              placeholder="https://docs.google.com/spreadsheets/d/…"
              className={inputCls} aria-label={tr("Enlace de tu hoja de Google")} />
            <button type="button" disabled={connect.isPending || !sheetUrl.trim()}
              onClick={() => setConfirmSheet("connect")}
              className="spring w-full rounded-[22px] py-4 text-lg font-extrabold text-white disabled:opacity-50"
              style={{ background: "#059669" }}>
              {connect.isPending ? tr("Conectando…") : tr("Conectar mi hoja")}</button>
            </>)}
            {(sheet.pending || sheetPendingLocal) && data.level !== "viewer" && (
              <div className="space-y-3 rounded-[22px] bg-[var(--surface-2)] p-4">
                <p className="font-extrabold">{tr("3. Escribe el código")}</p>
                <p className="font-semibold">
                  {tr("El código comprueba que la hoja es tuya.")}
                  {" "}{tr("En tu hoja ha aparecido una pestaña nueva, «_conexion_app», con un código. Escríbelo aquí:")}</p>
                <div className="flex gap-2">
                  <input value={sheetCode} maxLength={12}
                    onChange={(e) => setSheetCode(e.target.value.toUpperCase())}
                    placeholder={tr("CÓDIGO")} aria-label={tr("Código de conexión de tu hoja")}
                    className={`${inputCls} text-center !text-2xl font-extrabold tracking-[0.3em]`} />
                  <button type="button" disabled={verify.isPending || sheetCode.trim().length < 4}
                    onClick={() => verify.mutate()}
                    className="spring shrink-0 rounded-2xl px-5 font-extrabold text-white disabled:opacity-50"
                    style={{ background: "#6366f1" }}>{tr("Vale")}</button>
                </div>
              </div>
            )}
          </div>
        )}
        {confirmSheet && (isOwner || confirmSheet === "connect") && (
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
                
{tr("Sí,")} {confirmSheet === "connect" ? tr("conectar") : tr("desconectar")}</button>
              <button type="button" onClick={() => setConfirmSheet(null)}
                className="spring rounded-2xl bg-[var(--surface)] py-3 font-bold">
                
{tr("Mejor no")}</button>
            </div>
          </div>
        )}
        {data.mode === "sheet" && isOwner && data.sheetError?.code === "sheet_year_missing" && (
          <div className="mt-4 rounded-[22px] bg-[var(--surface-2)] p-4">
            <p className="font-bold">{tr("🎉 Año nuevo")}</p>
            <p className="mt-1 text-sm font-semibold text-[var(--dim)]">
              {missingYear !== null
                ? tr("Falta la pestaña {0} en tu hoja.", [missingYear])
                : tr("Cuando llegue {0}, crea su pestaña aquí para seguir apuntando en el año nuevo.", [nextYear])}</p>
            <button type="button" disabled={createYearTab.isPending}
              onClick={() => createYearTab.mutate(missingYear ?? nextYear)}
              className="spring mt-3 w-full rounded-2xl py-3 font-extrabold text-white disabled:opacity-50"
              style={{ background: "#059669" }}>
              {createYearTab.isPending ? tr("Creando…")
                : tr("Crear pestaña {0}", [missingYear ?? nextYear])}</button>
          </div>
        )}
        {(sheet.sheetApprovalRequests ?? []).length > 0 && (
          <div className="mt-4 space-y-3 rounded-[22px] bg-[#d97706]/14 p-4">
            {(sheet.sheetApprovalRequests ?? []).map((r) => (
              <div key={r.requesterUserId} className="space-y-2">
                <p className="font-bold">{r.mine
                  ? tr("Tu solicitud de conectar tu hoja está esperando la aprobación de quien creó el hogar.")
                  : tr("{0} quiere conectar su hoja de Google a este hogar. ¿Lo apruebas?", [r.requesterName])}</p>
                {isOwner && !r.mine && (
                  <div className="grid grid-cols-2 gap-2">
                    <button type="button" disabled={approveSheet.isPending}
                      onClick={() => approveSheet.mutate(r.requesterUserId)}
                      className="spring rounded-2xl py-3 font-extrabold text-white disabled:opacity-50"
                      style={{ background: "#059669" }}>{tr("Sí, aprobar")}</button>
                    <button type="button" disabled={rejectSheet.isPending}
                      onClick={() => rejectSheet.mutate(r.requesterUserId)}
                      className="spring rounded-2xl bg-[var(--surface)] py-3 font-bold">{tr("Mejor no")}</button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
        {sheetMsg && <p role="status" className="mt-3 rounded-2xl bg-[var(--surface-2)] p-3 font-semibold">{sheetMsg}</p>}

        {data.sheetInterpretation && (
          <div className="mt-4">
            <SheetInterpretationCard data={data} isOwner={isOwner}
              onFlash={onFlash} invalidate={invalidate}
              onAjustes={() => {}} />
          </div>
        )}
      </Fold>
      <Fold title={tr("A mi gusto")} color="#ea580c">
        {!isOwner && (
          <p className="mb-3 rounded-2xl bg-[#0284c7]/12 p-3 text-sm font-semibold">
            {tr("La moneda y el ocio los cambia quien creó el hogar; el tema y tus secciones visibles sí son tuyos.")}</p>
        )}
        <p className="mb-3 text-sm font-semibold text-[var(--dim)]">
          {tr(SETTINGS_SCOPE_TEXT)}</p>
        <div className="space-y-5">
          <div>
            <span className={labelCls}>{tr("Moneda")}</span>
            <div className="flex gap-2">
              {(["EUR", "USD", "GBP", "NOK"] as const).map((c) => (
                <button key={c} type="button"
                  disabled={!isOwner || settings.currency === c}
                  onClick={() => setPendingCurrency(c)}
                  className="spring flex-1 rounded-2xl py-3 font-extrabold"
                  style={settings.currency === c
                    ? { background: "#ea580c", color: "#fff" }
                    : { background: "var(--surface-2)" }}>{c}</button>
              ))}
            </div>
            <p className="mt-2 text-xs font-semibold text-[var(--dim)]">
              {tr(CURRENCY_HOUSEHOLD_WARNING)}</p>
            {pendingCurrency && isOwner && (
              <div role="alert" className="mt-2 rounded-[22px] bg-[#d97706]/14 p-4">
                <p className="text-sm font-bold">
                  
{tr("¿Cambiar la moneda del hogar a")} {pendingCurrency}{tr("? Los importes no se convierten: solo cambia el símbolo para todo el hogar.")}</p>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <button type="button"
                    onClick={() => {
                      update.mutate({ currency: pendingCurrency });
                      setPendingCurrency(null);
                    }}
                    className="spring rounded-2xl py-2.5 font-extrabold text-white"
                    style={{ background: "#ea580c" }}>{tr("Sí, cambiar")}</button>
                  <button type="button" onClick={() => setPendingCurrency(null)}
                    className="spring rounded-2xl bg-[var(--surface)] py-2.5 font-bold">
                    
{tr("Mejor no")}</button>
                </div>
              </div>
            )}
          </div>
          <div>
            <label className={labelCls} htmlFor="leisure-pct">
              
{tr("Ocio:")} {leisureLocal ?? settings.leisurePct}{tr("% de tus ingresos de trabajo (más ingresos X)")}</label>
            <input id="leisure-pct" type="range" min={0} max={50} step={1}
              value={leisureLocal ?? settings.leisurePct}
              disabled={!isOwner} className="w-full accent-[#d97706]"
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
              <span>0%</span><span>{tr("20% (tu hoja)")}</span><span>50%</span></div>
          </div>
          <div>
            <span className={labelCls}>{tr("Tema")}</span>
            <div className="flex gap-2">
              {([["auto", tr("Automático")], ["light", tr("Claro")],
                ["dark", tr("Oscuro")]] as const).map(([value, label]) => (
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
            <span className={labelCls}>{tr("Secciones visibles")}</span>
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
                    {tr(t.label)}</button>
                );
              })}
            </div>
            <p className="mt-2 text-xs text-[var(--dim)]">
              
{tr("Ajustes siempre se queda, para poder volver a encender el resto. Esto es solo para ti, no cambia lo que ve el resto del hogar.")}</p>
          </div>
        </div>

      </Fold>
      <Fold title={tr("Metas")} color="#0284c7">
        <p className="mb-3 text-sm font-semibold text-[var(--dim)]">
          {tr(GOALS_EXPLANATION)}</p>
        <div className="space-y-4">
          {data.goals.map((g) => isOwner ? (
            <GoalManager key={g.id} goal={g} fmt={fmt}
              currency={data.settings.currency} onFlash={onFlash}
              invalidate={invalidate} />
          ) : (
            <GoalRow key={g.id} goal={g} fmt={fmt} />
          ))}
          {isOwner && (<>
          <div className="grid grid-cols-[1fr_8rem] gap-2">
            <input value={goalName} onChange={(e) => setGoalName(e.target.value)}
              placeholder={tr("Nombre *, p. ej. Viaje")} maxLength={60}
              aria-label={tr("Nombre de la meta (obligatorio)")} className={inputCls} />
            <input value={goalTarget} onChange={(e) => setGoalTarget(e.target.value)}
              placeholder={tr("Objetivo *")} inputMode="decimal"
              aria-label={tr("Objetivo de la meta (obligatorio)")} className={inputCls} />
          </div>
          <button type="button" disabled={createGoal.isPending}
            onClick={() => createGoal.mutate()}
            className="spring w-full rounded-[22px] py-3.5 font-extrabold text-white disabled:opacity-50"
            style={{ background: "#0284c7" }}>{tr("+ Nueva meta")}</button>
          </>)}
        </div>

      </Fold>
      <Fold title={tr("Copia de seguridad")} color="#7c3aed">
        {canExportBackup(isOwner) ? (<>
        <button type="button" disabled={exportData.isPending}
          onClick={() => setConfirmExport(true)}
          className="spring w-full rounded-[22px] py-3.5 font-extrabold text-white disabled:opacity-50"
          style={{ background: "#7c3aed" }}>
          {exportData.isPending ? tr("Preparando copia…")
            : tr("Descargar copia de seguridad")}</button>
        <p className="mt-2 text-xs font-semibold text-[var(--dim)]">
          
{tr("Guarda el archivo en un sitio seguro. Si la copia no pudiera incluirlo todo, te lo diremos: nunca la llamaremos completa si salió incompleta.")}</p>
        <div className="mt-4 border-t border-[var(--border)] pt-4">
          <p className="font-extrabold">{tr("Restaurar una copia")}</p>
          <p className="mt-1 text-sm font-semibold text-[var(--dim)]">
            
{tr("Elige el archivo de copia que descargaste de la app.")}</p>
          <label className="spring mt-2 block cursor-pointer rounded-[22px] bg-[var(--surface-2)] py-3.5 text-center font-extrabold">
            
{tr("Elegir archivo de copia")}
<input type="file" accept="application/json,.json"
              className="hidden" aria-label={tr("Elegir archivo de copia para restaurar")}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file) return;
                if (file.size > 10 * 1024 * 1024) {
                  onFlash(tr("Esa copia pesa más de 10 MB y no la puedo restaurar."));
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
                
{tr("Copia «")}{restoreFile.name}»
                {restoreFile.complete ? "" : tr(" (puede estar incompleta)")}.
                {" "}{tr(RESTORE_BACKUP_WARNING)}</p>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <button type="button" disabled={restoreData.isPending || !isOwner}
                  onClick={() => setConfirmRestore(true)}
                  className="spring rounded-2xl py-2.5 font-extrabold text-white disabled:opacity-50"
                  style={{ background: "#db2777" }}>
                  {restoreData.isPending ? tr("Restaurando…") : tr("Sí, restaurar")}</button>
                <button type="button" onClick={() => setRestoreFile(null)}
                  className="spring rounded-2xl bg-[var(--surface)] py-2.5 font-bold">
                  
{tr("Mejor no")}</button>
              </div>
            </div>
          )}
        </div>
        </>) : (
          <p className="font-semibold">{tr(VIEWER_NO_EXPORT_MESSAGE)}</p>
        )}
        <p className="mt-3 text-center text-xs text-[var(--dim)]">
          
{tr("MoneyFlow v")}{APP_VERSION}  {tr("· app y web al unísono · todo gratis")}</p>

      </Fold>
      {confirmExport && (
        <ConfirmWordDialog
          title={tr("Descargar copia de seguridad")}
          body={tr("La copia lleva todas las finanzas de este hogar. Guárdala en un sitio seguro: quien tenga el archivo podrá verlas.")}
          word={CONFIRM_WORDS.export}
          confirmLabel={tr("Sí, descargar la copia")}
          busy={exportData.isPending}
          onCancel={() => setConfirmExport(false)}
          onConfirm={(w) => exportData.mutate(w)} />
      )}
      {confirmRestore && restoreFile && (
        <ConfirmWordDialog
          title={tr("Restaurar una copia")}
          body={tr(RESTORE_BACKUP_WARNING)}
          word={CONFIRM_WORDS.restore}
          confirmLabel={tr("Sí, restaurar")}
          busy={restoreData.isPending}
          onCancel={() => setConfirmRestore(false)}
          onConfirm={(w) => restoreData.mutate(w)} />
      )}
      <LazyBoundary>
        <Suspense fallback={(
          <Card><p role="status" className="py-8 text-center font-bold">
            {tr("Cargando…")}</p></Card>
        )}>
          <AccountSection onFlash={onFlash} />
        </Suspense>
      </LazyBoundary>
    </>
  );
}
