// Arranque del cliente independiente (app Android y web, la misma
// www/). Sin sesión se ve la pantalla de acceso; con sesión, la app.
//
// Velocidad (2027-01-02): la app entera y la pantalla de acceso van
// en archivos aparte y solo se carga la que toca (con sesión no se
// parsea el acceso; sin sesión no se parsea la app). El diccionario
// inglés/noruego igual: solo si es el idioma elegido, y antes de
// pintar para que no se vea un flash en español.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode, Suspense, useEffect } from "react";
import { createRoot } from "react-dom/client";
import {
  AuthLoading, AuthProvider, SessionUnreachable, useAuth,
} from "./auth";
import { OtaBanner } from "./ota-native";
import { getLang, LangProvider, preloadLang } from "./i18n";
import { LazyBoundary, lazyWithRetry } from "./ui";
import "./theme.css";
try {
  const theme = window.localStorage.getItem("finanzas-theme");
  if (theme === "light" || theme === "dark") {
    document.documentElement.setAttribute("data-theme", theme);
  }
} catch { /* nada */ }

const App = lazyWithRetry(() =>
  import("./App").then((m) => ({ default: m.App })));
const AuthScreen = lazyWithRetry(() =>
  import("./auth-screen").then((m) => ({ default: m.AuthScreen })));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // El servidor gratuito se duerme: reintentar un par de veces
      // ayuda a que la primera carga tras despertar salga sola.
      retry: 2,
      retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 8000),
      staleTime: 30_000,
    },
  },
});

// Con la app ya pintada, en un hueco libre se traen las partes de
// Ajustes → Cuenta y Gráficas: al tocarlas salen al instante y su
// peso no frena el arranque.
function prefetchIdleParts() {
  const load = () => {
    void import("./account-section").catch(() => undefined);
    void import("./charts").catch(() => undefined);
  };
  const ric = (window as unknown as {
    requestIdleCallback?: (fn: () => void, opts?: { timeout: number }) => void;
  }).requestIdleCallback;
  if (ric) ric(load, { timeout: 4000 });
  else window.setTimeout(load, 3000);
}

function Gate() {
  const { status } = useAuth();
  useEffect(() => {
    // Mientras se comprueba la sesión guardada, la app se va
    // trayendo en paralelo: si la sesión vale, ya está lista.
    if (status === "loading") void import("./App").catch(() => undefined);
    if (status === "in") prefetchIdleParts();
  }, [status]);
  if (status === "loading") return <AuthLoading />;
  if (status === "unreachable") return <SessionUnreachable />;
  return (
    <LazyBoundary>
      <Suspense fallback={<AuthLoading />}>
        {status === "out" ? <AuthScreen /> : <App />}
      </Suspense>
    </LazyBoundary>
  );
}

const rootEl = document.querySelector<HTMLElement>("[data-app-root]");
if (!rootEl) {
  throw new Error("MoneyFlow: missing root element");
}

// Despierta el servidor por detrás mientras pinta lo guardado.
try {
  void fetch("https://finanzas-server-axfi.onrender.com/health",
    { cache: "no-store" }).catch(() => undefined);
} catch { /* nada */ }

function start() {
  createRoot(rootEl!).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <LangProvider>
          <AuthProvider>
            <Gate />
            <OtaBanner />
          </AuthProvider>
        </LangProvider>
      </QueryClientProvider>
    </StrictMode>,
  );
}

// En español se pinta ya. En inglés/noruego se espera a su
// diccionario (archivo local, milisegundos), con tope de 3 s: si
// tardara más se pinta igual y al llegar se repinta solo.
if (getLang() === "es") {
  start();
} else {
  let started = false;
  const once = () => { if (!started) { started = true; start(); } };
  window.setTimeout(once, 3000);
  void preloadLang(getLang()).then(once);
}
