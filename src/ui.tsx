// Piezas visuales: número grande que rueda (rodillo de dígitos de
// Suscripciones/Rema), tarjetas que entran y títulos de sección.
import {
  Component, lazy, useEffect, useState,
  type ComponentType, type CSSProperties, type ReactNode,
} from "react";
import type { Currency } from "./types";
import { fmtFor, safeColor } from "./lib";
import { tr, useLang } from "./i18n";

export function AnimatedMoney({ cents, currency, className }: {
  cents: number; currency: Currency; className?: string;
}) {
  useLang();
  const fmt = fmtFor(currency);
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const id = window.requestAnimationFrame(() => setShown(cents));
    return () => window.cancelAnimationFrame(id);
  }, [cents]);
  const text = fmt(shown);
  const chars = [...text];
  const digitTotal = chars.filter((c) => /\d/.test(c)).length;
  let digitSeen = 0;
  return (
    <span className={className} role="text" aria-label={fmt(cents)}
      style={{ fontVariantNumeric: "tabular-nums" }}>
      {chars.map((c, i) => {
        if (!/\d/.test(c)) return <span key={i} aria-hidden>{c}</span>;
        digitSeen += 1;
        const fromRight = digitTotal - digitSeen;
        return (
          <span key={i} aria-hidden className="digit-window">
            <span className="digit-col"
              style={{ transform: `translateY(-${Number(c)}em)`,
                transitionDelay: `${fromRight * 45}ms` }}>
              {[0,1,2,3,4,5,6,7,8,9].map((d) => (
                <span key={d} className="digit-cell">{d}</span>
              ))}
            </span>
          </span>
        );
      })}
    </span>
  );
}

export function Card({ children, color, delay = 0, className = "" }: {
  children: ReactNode; color?: string; delay?: number; className?: string;
}) {
  return (
    <section className={`anim-rise card-lift rounded-[26px] bg-[var(--surface)] p-5 shadow-[0_8px_28px_rgba(20,20,60,0.08)] ${className}`}
      style={{ animationDelay: `${delay}ms`,
        ...(color ? { borderTop: `5px solid ${safeColor(color)}` } : {}) } as CSSProperties}>
      {children}
    </section>
  );
}

export function SectionTitle({ children, color, action }: {
  children: ReactNode; color?: string; action?: ReactNode;
}) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <h2 className="text-lg font-extrabold tracking-tight"
        style={color ? { color: safeColor(color) } : undefined}>{children}</h2>
      {action}
    </div>
  );
}

export function ProgressBar({ pct, color, height = 12 }: {
  pct: number; color: string; height?: number;
}) {
  const [w, setW] = useState(0);
  const target = Math.max(0, Math.min(100, pct));
  useEffect(() => {
    const id = window.requestAnimationFrame(() => setW(target));
    return () => window.cancelAnimationFrame(id);
  }, [target]);
  return (
    <div className="overflow-hidden rounded-full bg-[var(--surface-2)]"
      style={{ height }} role="progressbar" aria-valuenow={Math.round(target)}
      aria-valuemin={0} aria-valuemax={100}>
      <div className="h-full rounded-full"
        style={{ width: `${w}%`,
          background: `linear-gradient(90deg, ${safeColor(color)}, ${safeColor(color)}bb)`,
          transition: "width 0.8s cubic-bezier(0.32,0.72,0,1)" }} />
    </div>
  );
}

export const Icon = ({ path, size = 22 }: { path: string; size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none"
    stroke="currentColor" strokeWidth="2" strokeLinecap="round"
    strokeLinejoin="round" aria-hidden>
    <path d={path} />
  </svg>
);
export const ICONS = {
  inicio: "M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z",
  meses: "M5 5h14v16H5z M5 10h14 M8 3v4 M16 3v4",
  categorias: "M4 4h7v7H4z M13 4h7v7h-7z M4 13h7v7H4z M13 13h7v7h-7z",
  graficas: "M4 20V10 M10 20V4 M16 20v-8 M22 20H2",
  ajustes: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M19 12a7 7 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7 7 0 0 0-2-1.2L14 3h-4l-.5 2.6a7 7 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6A7 7 0 0 0 5 12c0 .4 0 .8.1 1.2l-2 1.6 2 3.4 2.4-1a7 7 0 0 0 2 1.2L10 21h4l.5-2.6a7 7 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2z",
  plus: "M12 5v14 M5 12h14",
};

/**
 * Carga diferida con un reintento: las pantallas que no hacen falta
 * al abrir (acceso, gráficas, cuenta…) van en archivos aparte y se
 * piden solo cuando se ven. Si la petición falla una vez (red que
 * parpadea), se reintenta sola antes de enseñar error.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyWithRetry<T extends ComponentType<any>>(
  load: () => Promise<{ default: T }>,
) {
  return lazy(async (): Promise<{ default: T }> => {
    try {
      return await load();
    } catch {
      await new Promise((r) => window.setTimeout(r, 600));
      return load();
    }
  });
}

/** Si una parte cargada aparte no llega, mensaje claro y reintentar
 *  (recargar), nunca una pantalla en blanco. */
export class LazyBoundary extends Component<
  { children: ReactNode }, { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="flex min-h-40 items-center justify-center px-6 py-10 text-center text-[var(--text)]">
        <div className="max-w-sm">
          <p role="alert" className="font-bold">
            {tr("No se ha podido abrir esta parte de la app. Revisa tu conexión y reinténtalo.")}
          </p>
          <button type="button"
            onClick={() => window.location.reload()}
            className="spring mt-4 w-full rounded-full bg-[var(--accent)] px-6 py-3 font-bold text-white shadow-lg">
            {tr("Reintentar")}
          </button>
        </div>
      </div>
    );
  }
}
