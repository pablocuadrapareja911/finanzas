// Gráficas a mano (SVG/CSS, sin librería: llega por OTA y no pesa).
// Barras que crecen con anim-bar, donut que se dibuja, todo suave.
import { useEffect, useState } from "react";
import type { Category, Currency, MonthData } from "./types";
import { fmtFor, fmtShort, MONTHS, MONTHS_SHORT, safeColor } from "./lib";
import { donutGroups, incomeExpenseBars } from "./fin101";
import { Card, ProgressBar, SectionTitle } from "./ui";
import { tr, trGroup, useLang } from "./i18n";

/** Frase de conclusión de cada gráfica, calculada de sus datos. */
function Conclusion({ color, children }: { color: string; children: string }) {
  return (
    <p className="mt-3 rounded-2xl px-4 py-3 text-sm font-semibold leading-relaxed"
      style={{ background: `${color}1a` }}>
      {children}
    </p>
  );
}

const monthName = (month: number, i: number): string =>
  tr(MONTHS[month - 1] ?? MONTHS_SHORT[i]!);

export function IncomeVsExpense({ months, currency, currentMonth }: {
  months: MonthData[]; currency: Currency; currentMonth: number;
}) {
  useLang();
  // 1.0.1: ingresos = trabajo + Ingresos X; un mes en negativo
  // (devoluciones) se dibuja bajo el eje, no como barra positiva.
  const { bars } = incomeExpenseBars(months);
  const fmt = fmtShort(currency);
  // Conclusión: solo meses ya empezados (los futuros aún no cuentan).
  const past = bars.filter((m) => m.month <= currentMonth);
  const withData = past.filter(
    (m) => m.incomeTotalCents !== 0 || m.expenseCents !== 0);
  const worst = withData.reduce<typeof bars[number] | null>((acc, m) =>
    m.expenseCents - m.incomeTotalCents
      > (acc ? acc.expenseCents - acc.incomeTotalCents : 0) ? m : acc, null);
  const mostSpent = withData.reduce<typeof bars[number] | null>((acc, m) =>
    !acc || m.expenseCents > acc.expenseCents ? m : acc, null);
  const totalIncome = withData.reduce((sum, m) => sum + m.incomeTotalCents, 0);
  const conclusion = withData.length === 0
    ? tr("Todavía no hay ingresos ni gastos este año para sacar una conclusión.")
    : worst
      ? tr("En {0} gastaste {1} más de lo que entró: es el mes que más se pasó.",
          [monthName(worst.month, bars.indexOf(worst)),
            fmt(worst.expenseCents - worst.incomeTotalCents)])
      : !mostSpent || mostSpent.expenseCents <= 0
        ? tr("Todavía no has gastado nada este año: han entrado {0}.",
            [fmt(totalIncome)])
        : tr("Tu mes de más gasto fue {0}, con {1}, y aun así no gastaste más de lo que entró.",
            [monthName(mostSpent.month, bars.indexOf(mostSpent)),
              fmt(mostSpent.expenseCents)]);
  const bar = (frac: number, color: string, delay: number, opacity: number) => {
    const h = Math.max(frac === 0 ? 0 : 2, Math.abs(frac) * 48);
    return (
      <div className="anim-bar absolute left-0 right-0 rounded-md"
        style={{ height: `${h}%`, opacity, animationDelay: `${delay}ms`,
          background: `linear-gradient(180deg,${color},${color}99)`,
          ...(frac >= 0 ? { bottom: "50%" } : { top: "50%" }) }} />
    );
  };
  return (
    <Card color="#7c3aed">
      <SectionTitle color="#7c3aed">{tr("Ingresos vs gastos por mes")}</SectionTitle>
      <div className="mb-3 flex gap-4 text-sm font-bold">
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-3 w-3 rounded" style={{ background: "#059669" }} />
          
{tr("Ingresos (con Ingresos X)")}</span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-3 w-3 rounded" style={{ background: "#db2777" }} />
          
{tr("Gastos")}</span>
      </div>
      <div className="flex h-44 items-stretch gap-1" role="img"
        aria-label={tr("Gráfica de barras de ingresos y gastos por mes")}>
        {bars.map((m, i) => (
          <div key={m.month} className="relative flex-1"
            title={tr("{0}: ingresos {1} (trabajo {2} + X {3}), gastos {4}", [tr(MONTHS_SHORT[i]!), fmt(m.incomeTotalCents), fmt(m.incomeCents), fmt(m.incomeXCents), fmt(m.expenseCents)])}>
            <div className="absolute left-0 right-0 top-1/2 border-t border-dashed border-[var(--border)]" />
            <div className="absolute inset-x-0 top-0" style={{ height: "calc(100% - 1.5rem)" }}>
              <div className="absolute left-[4%] h-full w-[42%]">
                {bar(m.incomeFrac, "#059669", i * 45, m.month === currentMonth ? 1 : 0.82)}
              </div>
              <div className="absolute right-[4%] h-full w-[42%]">
                {bar(m.expenseFrac, "#db2777", i * 45 + 60, m.month === currentMonth ? 1 : 0.82)}
              </div>
            </div>
            <span className={`absolute bottom-0 left-0 right-0 text-center text-xs font-bold ${m.month === currentMonth ? "text-[var(--text)]" : "text-[var(--dim)]"}`}>
              {tr(MONTHS_SHORT[i]!)}</span>
          </div>
        ))}
      </div>
      <p className="mt-1 text-xs text-[var(--dim)]">
        
{tr("Si un mes sale bajo la línea, es negativo (por ejemplo, devoluciones).")}</p>
      <Conclusion color="#7c3aed">{conclusion}</Conclusion>
    </Card>
  );
}

export function ExpenseDonut({ categories, currency }: {
  categories: Category[]; currency: Currency;
}) {
  useLang();
  const fmt = fmtFor(currency);
  // 1.0.1: neto por grupo; negativos aparte en verde, sin esconder.
  const { positive: items, negative, positiveTotal: total, netTotal } =
    donutGroups(categories);
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    const id = window.requestAnimationFrame(() => setDrawn(true));
    return () => window.cancelAnimationFrame(id);
  }, []);
  const top = items[0] ?? null;
  const conclusion = total === 0 && negative.length === 0
    ? tr("Cuando apuntes tu primer gasto, aquí verás en qué se te va el dinero.")
    : total === 0
      ? tr("Este año te han devuelto más de lo que has gastado: {0} a tu favor.",
          [fmt(Math.abs(netTotal))])
      : top
        ? tr("Donde más gastas es en {0}: {1} ({2}% de tus gastos del año).",
            [trGroup(top.name), fmt(top.total),
              String(Math.round((top.total / total) * 100))])
        : "";
  const R = 70, CIRC = 2 * Math.PI * R;
  let offset = 0;
  return (
    <Card color="#db2777" delay={80}>
      <SectionTitle color="#db2777">{tr("Gasto por categoría")}</SectionTitle>
      {total === 0 && negative.length === 0 ? (
        <p className="text-[var(--dim)]">{tr("Todavía no hay gastos este año. Apunta el primero con el botón +.")}</p>
      ) : total === 0 ? (
        <div>
          <p className="font-bold text-[#059669]">
            
{tr("Este año llevas más devoluciones que gasto: +")}{fmt(Math.abs(netTotal))}  {tr("a tu favor.")}</p>
          <ul className="mt-3 space-y-2">
            {negative.map((item) => (
              <li key={item.name} className="flex items-center gap-2 text-sm">
                <span className="h-3 w-3 shrink-0 rounded" style={{ background: "#059669" }} />
                <span className="flex-1 font-semibold">{trGroup(item.name)} {tr("(devoluciones)")}</span>
                <span className="font-bold text-[#059669]">+{fmt(Math.abs(item.total))}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-5">
          <svg viewBox="0 0 180 180" className="h-44 w-44 shrink-0" role="img"
            aria-label={tr("Donut de gasto por grupo de categorías")}>
            <circle cx="90" cy="90" r={R} fill="none" strokeWidth="26"
              stroke="var(--surface-2)" />
            {items.map((item) => {
              const frac = item.total / total;
              const dash = drawn ? frac * CIRC : 0;
              const el = (
                <circle key={item.name} cx="90" cy="90" r={R} fill="none"
                  strokeWidth="26" stroke={safeColor(item.color)} className="donut-seg"
                  strokeDasharray={`${Math.max(0, dash - 2)} ${CIRC}`}
                  strokeDashoffset={-offset * CIRC}
                  transform="rotate(-90 90 90)" strokeLinecap="butt" />
              );
              offset += frac;
              return el;
            })}
            <text x="90" y="86" textAnchor="middle" fontSize="15" fontWeight="800"
              fill="var(--text)">{fmt(netTotal)}</text>
            <text x="90" y="106" textAnchor="middle" fontSize="11"
              fill="var(--dim)">{tr("gastos del año")}</text>
          </svg>
          <ul className="min-w-44 flex-1 space-y-2">
            {items.map((item, i) => (
              <li key={item.name} className="anim-rise flex items-center gap-2 text-sm"
                style={{ animationDelay: `${i * 60}ms` }}>
                <span className="h-3 w-3 shrink-0 rounded" style={{ background: safeColor(item.color) }} />
                <span className="flex-1 font-semibold">{trGroup(item.name)}</span>
                <span className="font-bold">{Math.round((item.total / total) * 100)}%</span>
                <span className="text-[var(--dim)]">{fmt(item.total)}</span>
              </li>
            ))}
            {negative.map((item) => (
              <li key={`neg-${item.name}`} className="flex items-center gap-2 text-sm">
                <span className="h-3 w-3 shrink-0 rounded" style={{ background: "#059669" }} />
                <span className="flex-1 font-semibold">{trGroup(item.name)} {tr("(devoluciones)")}</span>
                <span className="font-bold text-[#059669]">+{fmt(Math.abs(item.total))}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {conclusion && <Conclusion color="#db2777">{conclusion}</Conclusion>}
    </Card>
  );
}

export function SavingsChart({ months, currency }: {
  months: MonthData[]; currency: Currency;
}) {
  useLang();
  const max = Math.max(1, ...months.map((m) => Math.abs(m.balanceCents)));
  const fmt = fmtShort(currency);
  const cumulative: number[] = [];
  months.reduce((s, m, i) => (cumulative[i] = s + m.balanceCents), 0);
  const accumulated = cumulative[11] ?? cumulative[cumulative.length - 1] ?? 0;
  const best = months.reduce<{ m: MonthData; i: number } | null>((acc, m, i) =>
    m.balanceCents > 0 && (!acc || m.balanceCents > acc.m.balanceCents)
      ? { m, i } : acc, null);
  const conclusion = best
    ? tr("Tu mejor mes fue {0}: ahorraste {1}. El acumulado del año es {2}.",
        [monthName(best.m.month, best.i), fmt(best.m.balanceCents),
          fmt(accumulated)])
    : months.some((m) => m.balanceCents !== 0)
      ? tr("Todavía no has tenido un mes en positivo: el acumulado del año es {0}.",
          [fmt(accumulated)])
      : tr("Todavía no hay ahorro que contar este año: el acumulado es {0}.",
          [fmt(accumulated)]);
  return (
    <Card color="#059669" delay={160}>
      <SectionTitle color="#059669">{tr("Ahorro mes a mes")}</SectionTitle>
      <p className="mb-3 text-sm text-[var(--dim)]">
        
{tr("Verde: ese mes ahorraste. Rosa: gastaste más de lo que entró. Acumulado del año:")} <strong className="text-[var(--text)]">
          {fmt(cumulative[11] ?? 0)}</strong>
      </p>
      <div className="flex h-36 items-stretch gap-1" role="img"
        aria-label={tr("Barras de ahorro por mes")}>
        {months.map((m, i) => {
          const h = Math.max(2, (Math.abs(m.balanceCents) / max) * 48);
          const pos = m.balanceCents >= 0;
          return (
            <div key={m.month} className="relative flex-1"
              title={`${tr(MONTHS_SHORT[i]!)}: ${fmt(m.balanceCents)}`}>
              <div className="absolute left-0 right-0 top-1/2 border-t border-dashed border-[var(--border)]" />
              <div className="anim-bar absolute left-[15%] right-[15%] rounded-md"
                style={{ height: `${h}%`,
                  ...(pos ? { bottom: "50%" } : { top: "50%" }),
                  background: pos
                    ? "linear-gradient(180deg,#059669,#05966999)"
                    : "linear-gradient(180deg,#db277799,#db2777)",
                  animationDelay: `${i * 45}ms` }} />
              <span className="absolute -bottom-5 left-0 right-0 text-center text-xs font-bold text-[var(--dim)]">
                {tr(MONTHS_SHORT[i]!)}</span>
            </div>
          );
        })}
      </div>
      <div className="h-5" />
      <Conclusion color="#059669">{conclusion}</Conclusion>
    </Card>
  );
}

export function LeisureChart({ budgetCents, spentCents, balanceCents,
  leisurePct, currency }: {
  budgetCents: number; spentCents: number; balanceCents: number;
  leisurePct: number; currency: Currency;
}) {
  useLang();
  const fmt = fmtFor(currency);
  const allowed = budgetCents + Math.max(0, balanceCents + spentCents - budgetCents);
  const pct = allowed > 0 ? (spentCents / allowed) * 100 : 0;
  const over = balanceCents < 0;
  return (
    <Card color="#d97706" delay={240}>
      <SectionTitle color="#d97706">{tr("Ocio: tu")} {leisurePct}%</SectionTitle>
      <div className="flex items-baseline gap-2">
        <span className="text-4xl font-extrabold tracking-tight"
          style={{ color: over ? "#db2777" : "#059669" }}>{fmt(balanceCents)}</span>
        <span className="font-semibold text-[var(--dim)]">
          {over ? tr("por encima de tu ocio") : tr("te quedan de ocio")}</span>
      </div>
      <div className="mt-4">
        <ProgressBar pct={pct} color={over ? "#db2777" : "#d97706"} height={16} />
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3 text-sm">
        <div className="rounded-2xl bg-[var(--surface-2)] p-3">
          <p className="text-[var(--dim)]">{tr("Ocio permitido")}</p>
          <p className="text-lg font-extrabold">{fmt(allowed)}</p>
          <p className="text-xs text-[var(--dim)]">{leisurePct}{tr("% de ingresos + ingresos X")}</p>
        </div>
        <div className="rounded-2xl bg-[var(--surface-2)] p-3">
          <p className="text-[var(--dim)]">{tr("Ocio consumido")}</p>
          <p className="text-lg font-extrabold">{fmt(spentCents)}</p>
          <p className="text-xs text-[var(--dim)]">{Math.round(pct)}{tr("% del permitido")}</p>
        </div>
      </div>
    </Card>
  );
}
