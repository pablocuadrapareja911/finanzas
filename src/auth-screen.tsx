// Pantalla de acceso (entrar / crear cuenta / he olvidado mi
// contraseña / Entrar con Google). Se carga solo sin sesión:
// quien ya está dentro no paga este peso al abrir (ver auth.tsx).

import {
  useEffect, useRef, useState, type FormEvent,
} from "react";
import { Capacitor } from "@capacitor/core";
import { Browser } from "@capacitor/browser";
import {
  ApiError, GOOGLE_CLIENT_ID, SERVER_ORIGIN, callAction,
} from "./api";
import {
  googleAppRequestFromHash, googleAppReturnUrl,
  googleAppWebUrl, googleErrorMessage,
  REGISTER_INVITE_EXPLANATION, readGoogleConfig,
  shouldShowGoogleButton, initialGoogleConfig, GOOGLE_CONFIG_CACHE_KEY,
  type GoogleConfig,
} from "./fin102";
import {
  GOOGLE_APP_PENDING_KEY, GOOGLE_APP_RETURN_KEY,
} from "./deep-link";
import { registrationErrorMessage } from "./fin101";
import { LanguageSelector, tr, useLang } from "./i18n";
import { isRecord, pendingJoinCode, readToken, useAuth } from "./auth";
import { errText, inputCls, labelCls } from "./auth-ui";

// ---------- Entrar con Google (Google Identity Services) ----------
// Solo si está activado de verdad: el servidor tiene que decir
// googleLogin:true en /health y tiene que haber un client id web
// público. Sin eso NO se enseña ningún botón. En web entra directo
// con GIS; en la APK (1.0.3) el botón abre la web oficial en el
// navegador del sistema y vuelve por finanzas://google-auth con un
// código de un solo uso, porque GIS no funciona dentro de la
// carcasa Android (origen capacitor://).
type GisCredential = { credential?: string };
type GisApi = {
  accounts: { id: {
    initialize: (cfg: {
      client_id: string; callback: (r: GisCredential) => void;
      ux_mode?: string;
    }) => void;
    renderButton: (el: HTMLElement, cfg: Record<string, unknown>) => void;
  } };
};
const gis = (): GisApi | null =>
  (window as unknown as { google?: GisApi }).google ?? null;

let gisScript: Promise<boolean> | null = null;
const loadGisScript = (): Promise<boolean> => {
  if (gis()) return Promise.resolve(true);
  gisScript ??= new Promise<boolean>((resolve) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.onload = () => resolve(Boolean(gis()));
    script.onerror = () => resolve(false);
    document.head.appendChild(script);
  });
  return gisScript;
};

const randomHex = (bytes = 32): string =>
  [...crypto.getRandomValues(new Uint8Array(bytes))]
    .map((b) => b.toString(16).padStart(2, "0")).join("");
const sha256Hex = async (text: string): Promise<string> => {
  const digest = await crypto.subtle.digest(
    "SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0")).join("");
};

function GoogleLoginButton({ inviteCode, onError, onInfo, showInviteNote = false }: {
  inviteCode: string;
  onError: (msg: string) => void; onInfo: (msg: string) => void;
  showInviteNote?: boolean;
}) {
  const { lang } = useLang();
  const { googleLogin, googleLoginForApp, exchangeGoogleAppCode } = useAuth();
  const holder = useRef<HTMLDivElement>(null);
  const [config, setConfig] = useState<GoogleConfig | null>(() => {
    try {
      return initialGoogleConfig(
        window.localStorage.getItem(GOOGLE_CONFIG_CACHE_KEY), GOOGLE_CLIENT_ID);
    } catch { return initialGoogleConfig(null, GOOGLE_CLIENT_ID); }
  });
  const [busy, setBusy] = useState(false);
  const [needsTotp, setNeedsTotp] = useState(false);
  const [totpCode, setTotpCode] = useState("");
  const returnRef = useRef<{ code: string; verifier: string } | null>(null);
  const isNative = Capacitor.isNativePlatform();
  // Web abierta desde la APK: trae state+challenge en el fragmento.
  const appRequest = isNative
    ? null : googleAppRequestFromHash(window.location.hash);
  const inviteRef = useRef(inviteCode);
  inviteRef.current = inviteCode || appRequest?.inviteCode || "";

  useEffect(() => {
    let alive = true;
    void (async () => {
      // ¿Está activado de verdad? Se pregunta a /health del servidor
      // propio (googleLogin + googleClientId público, sin sesión).
      // Si no contesta o dice que no, el botón no aparece.
      try {
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), 90_000);
        const res = await fetch(`${SERVER_ORIGIN}/health`,
          { signal: controller.signal })
          .finally(() => window.clearTimeout(timer));
        if (!res.ok) return;
        const body: unknown = await res.json().catch(() => null);
        if (alive) {
          const next = readGoogleConfig(body, GOOGLE_CLIENT_ID);
          setConfig(next);
          try {
            window.localStorage.setItem(
              GOOGLE_CONFIG_CACHE_KEY, JSON.stringify(next));
          } catch { /* nada */ }
        }
      } catch { /* sin respuesta: no se enseña ningún botón */ }
    })();
    return () => { alive = false; };
  }, []);

  const show = shouldShowGoogleButton({ config, isNative });

  // Vuelta a la APK: el enlace finanzas://google-auth dejó el código
  // guardado (ota-native) y aquí se canjea con el verificador que
  // nunca salió de la app.
  useEffect(() => {
    if (!isNative) return;
    let pending: { verifier?: string; state?: string; at?: number } = {};
    let ret: { code?: string; state?: string } = {};
    try {
      pending = JSON.parse(
        window.localStorage.getItem(GOOGLE_APP_PENDING_KEY) ?? "{}") as typeof pending;
      ret = JSON.parse(
        window.localStorage.getItem(GOOGLE_APP_RETURN_KEY) ?? "{}") as typeof ret;
    } catch { return; }
    if (!pending.verifier || !pending.state || !ret.code
        || ret.state !== pending.state
        || Date.now() - (pending.at ?? 0) > 10 * 60_000) {
      // Vuelta caducada o que no es de este intento: limpiar para no
      // reintentar en cada apertura.
      if (ret.code) {
        try {
          window.localStorage.removeItem(GOOGLE_APP_PENDING_KEY);
          window.localStorage.removeItem(GOOGLE_APP_RETURN_KEY);
        } catch { /* nada */ }
      }
      return;
    }
    returnRef.current = { code: ret.code, verifier: pending.verifier };
    onInfo(tr("Entrando con Google…"));
    void exchangeGoogleAppCode(ret.code, pending.verifier)
      .then((ask) => {
        if (ask.needsTwoFactor) {
          setNeedsTotp(true);
          onInfo(tr("Tu cuenta tiene verificación en dos pasos: escribe tu código para terminar de entrar."));
          return;
        }
        try {
          window.localStorage.removeItem(GOOGLE_APP_PENDING_KEY);
          window.localStorage.removeItem(GOOGLE_APP_RETURN_KEY);
        } catch { /* nada */ }
        void Browser.close().catch(() => undefined);
      })
      .catch((e: unknown) => {
        try {
          window.localStorage.removeItem(GOOGLE_APP_PENDING_KEY);
          window.localStorage.removeItem(GOOGLE_APP_RETURN_KEY);
        } catch { /* nada */ }
        onError(googleErrorMessage(
          e instanceof Error ? e.message : "",
          e instanceof ApiError ? e.code : ""));
      });
    // Solo al montar: el canje es de un solo uso.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isNative]);

  // Web (directa o abierta desde la APK): botón oficial de Google.
  useEffect(() => {
    if (!show || isNative || !config?.clientId || !holder.current) return;
    let alive = true;
    void loadGisScript().then((ok) => {
      if (!alive || !holder.current) return;
      if (!ok || !gis()) {
        onError(tr("No se ha podido cargar el botón de Google. Entra con tu correo y contraseña."));
        return;
      }
      gis()!.accounts.id.initialize({
        client_id: config.clientId!,
        ux_mode: "popup",
        callback: (response) => {
          const idToken = response.credential ?? "";
          if (!idToken) {
            onError(tr("Google no ha confirmado tu cuenta. Vuelve a intentarlo o entra con tu correo."));
            return;
          }
          onInfo(tr("Entrando con Google…"));
          if (appRequest) {
            // Venimos de la APK: código de un solo uso y vuelta a la app.
            void googleLoginForApp(
              idToken, inviteRef.current, appRequest.challenge)
              .then((appCode) => {
                onInfo(tr("Cuenta confirmada. Volviendo a la app…"));
                window.location.href =
                  googleAppReturnUrl(appCode, appRequest.state);
              })
              .catch((e: unknown) => onError(googleErrorMessage(
                e instanceof Error ? e.message : "",
                e instanceof ApiError ? e.code : "")));
            return;
          }
          void googleLogin(idToken, inviteRef.current)
            .then((ask) => {
              if (ask.needsTwoFactor) {
                onInfo(tr("Tu cuenta tiene verificación en dos pasos: entra con tu correo y contraseña para escribir el código."));
              } else if (ask.needsEmailVerification) {
                onInfo(tr("Falta confirmar tu correo: entra con tu correo y contraseña y te mandamos el código."));
              }
            })
            .catch((e: unknown) => onError(googleErrorMessage(
              e instanceof Error ? e.message : "",
              e instanceof ApiError ? e.code : "")));
        },
      });
      holder.current.replaceChildren();
      gis()!.accounts.id.renderButton(holder.current, {
        type: "standard", theme: "outline", size: "large",
        text: "continue_with", shape: "pill",
        locale: lang === "no" ? "nb" : lang,
        width: Math.min(400, holder.current.clientWidth || 320),
      });
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [show, isNative, config?.clientId, lang]);

  if (!show) return null;

  const startNative = async () => {
    setBusy(true);
    try {
      const verifier = randomHex(32);
      const state = randomHex(16);
      const challenge = await sha256Hex(verifier);
      try {
        window.localStorage.setItem(GOOGLE_APP_PENDING_KEY, JSON.stringify({
          verifier, state, at: Date.now(),
        }));
        window.localStorage.removeItem(GOOGLE_APP_RETURN_KEY);
      } catch { /* si no se guarda, el canje fallará con aviso */ }
      onInfo(tr("Te abro el navegador para entrar con Google y vuelves solo a la app."));
      await Browser.open({
        url: googleAppWebUrl({
          state, challenge, inviteCode: inviteRef.current }),
      });
    } catch {
      onError(tr("No se ha podido abrir el navegador para entrar con Google. Entra con tu correo y contraseña."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      {/* Google va primero; el formulario de correo queda debajo. */}
      {appRequest && (
        <p role="status" className="mb-3 rounded-2xl bg-[#30d158]/16 px-4 py-3 text-center text-sm font-semibold">
          
{tr("Termina de entrar con Google y volverás solo a la app.")}
</p>
      )}
      {isNative ? (
        <button type="button" disabled={busy}
          onClick={() => void startNative()}
          aria-label={tr("Entrar con Google")}
          className="spring mx-auto flex min-h-14 w-full max-w-[400px] items-center justify-center gap-3 rounded-full border border-[var(--border)] bg-white px-4 py-3.5 text-base font-semibold text-[#1f1f1f] shadow-sm disabled:opacity-50">
          <span aria-hidden="true" className="text-xl font-bold">
            <span className="text-[#4285f4]">G</span>
          </span>
          {busy ? tr("Abriendo el navegador…") : tr("Continuar con Google")}
        </button>
      ) : (
        <div ref={holder} className="flex justify-center"
          aria-label={tr("Entrar con Google")} />
      )}
      {needsTotp && (
        <div className="mt-3 space-y-2">
          <label htmlFor="google-totp" className={labelCls}>
            
{tr("Código de verificación")}
</label>
          <input id="google-totp" className={inputCls} value={totpCode}
            autoComplete="one-time-code" maxLength={12}
            onChange={(e) => setTotpCode(e.target.value)}
            placeholder={tr("Código de 6 números o de reserva")} />
          <button type="button" disabled={busy || !totpCode.trim()}
            className="spring w-full rounded-2xl bg-[var(--accent)] py-3 font-bold text-white disabled:opacity-50"
            onClick={() => {
              const ret = returnRef.current;
              if (!ret) return;
              setBusy(true);
              void exchangeGoogleAppCode(ret.code, ret.verifier, totpCode)
                .then((ask) => {
                  if (ask.needsTwoFactor) return;
                  try {
                    window.localStorage.removeItem(GOOGLE_APP_PENDING_KEY);
                    window.localStorage.removeItem(GOOGLE_APP_RETURN_KEY);
                  } catch { /* nada */ }
                  void Browser.close().catch(() => undefined);
                })
                .catch((e: unknown) => onError(googleErrorMessage(
                  e instanceof Error ? e.message : "",
                  e instanceof ApiError ? e.code : "")))
                .finally(() => setBusy(false));
            }}>
            
{tr("Terminar de entrar")}
</button>
        </div>
      )}
      {showInviteNote && (
        <p className="mt-2 text-center text-sm font-semibold text-[var(--dim)]">
          {tr("Si te han invitado, pon primero tu código en «¿Te han invitado?» de abajo: entrarás en el hogar de quien te invitó.")}
        </p>
      )}
      <div className="mt-5 flex items-center gap-3 text-sm font-bold text-[var(--dim)]">
        <span className="h-px flex-1 bg-[var(--border)]" />
        {tr("o con tu correo")}
        <span className="h-px flex-1 bg-[var(--border)]" />
      </div>
    </div>
  );
}

type AuthMode = "login" | "register" | "forgot" | "reset" | "verifyEmail" | "device";

export function AuthScreen() {
  useLang();
  const { login, register, notice, clearNotice, completeAuth } = useAuth();
  const params = new URLSearchParams(window.location.search);
  const resetFromUrl = params.get("reset") ?? "";
  const [mode, setMode] = useState<AuthMode>(resetFromUrl ? "reset" : "login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState(params.get("email") ?? "");
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [code, setCode] = useState(resetFromUrl);
  const [totpCode, setTotpCode] = useState("");
  const [needsTotp, setNeedsTotp] = useState(false);
  const [resetNeedsTotp, setResetNeedsTotp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [inviteCode, setInviteCode] = useState(() => pendingJoinCode());
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const joinPending = pendingJoinCode();
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if (p.has("reset") || p.has("email") || p.has("join")) {
      p.delete("reset"); p.delete("email"); p.delete("join");
      const q = p.toString();
      window.history.replaceState(null, "",
        window.location.pathname + (q ? `?${q}` : "") + window.location.hash);
    }
  }, []);

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setPassword("");
    setPassword2("");
    setError("");
    setInfo("");
    clearNotice();
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setInfo("");
    clearNotice();
    const cleanEmail = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError(tr("Ese correo no parece válido. Revísalo, por favor."));
      return;
    }
    setBusy(true);
    try {
      if (mode === "login") {
        if (!password) throw new Error(tr("Escribe tu contraseña."));
        if (needsTotp && !totpCode.trim()) throw new Error(tr("Escribe el código de verificación de tu app de códigos."));
        const ask = await login(cleanEmail, password, needsTotp ? totpCode : undefined);
        if (ask.needsTwoFactor) {
          setNeedsTotp(true);
          setInfo(tr("Tu cuenta tiene verificación en dos pasos: escribe el código de tu app de códigos (o un código de reserva) y toca Entrar otra vez."));
        } else if (ask.needsEmailVerification) {
          setMode("verifyEmail");
          setCode("");
          setInfo(tr("Te hemos mandado un código de 6 números a {0}. Escríbelo para confirmar tu correo y entrar.", [cleanEmail]));
        }
      } else if (mode === "register") {
        if (!name.trim()) throw new Error(tr("Pon tu nombre, por favor."));
        if (password.length < 8) throw new Error(tr("La contraseña necesita al menos 8 caracteres."));
        if (password !== password2) throw new Error(tr("Las dos contraseñas no coinciden."));
        const reg = await register(name, cleanEmail, password, null, inviteCode);
        if (reg.needsEmailVerification) {
          setMode("verifyEmail");
          setCode("");
          setInfo(tr("Te hemos mandado un código de 6 números a {0}. Escríbelo para terminar de crear tu cuenta.", [cleanEmail]));
        }
      } else if (mode === "verifyEmail") {
        if (!code.trim()) throw new Error(tr("Escribe el código que te ha llegado por correo."));
        const res = await callAction<unknown>("verifyEmailCode", {
          email: cleanEmail, password, code: code.trim(),
          ...(totpCode.trim() ? { totpCode: totpCode.trim() } : {}),
        });
        setPassword("");
        setPassword2("");
        await completeAuth(res);
      } else if (mode === "device") {
        if (!code.trim()) throw new Error(tr("Escribe el código de 6 números de tu otro dispositivo."));
        const res = await callAction<unknown>("exchangeDeviceLoginCode", {
          email: cleanEmail, code: code.trim(),
          ...(totpCode.trim() ? { totpCode: totpCode.trim() } : {}),
        });
        if (isRecord(res) && res.needsTwoFactor === true) {
          setNeedsTotp(true);
          setInfo(tr("Tu cuenta tiene verificación en dos pasos: escribe el código de tu app de códigos y toca Entrar otra vez. El código del otro dispositivo sigue valiendo."));
          return;
        }
        await completeAuth(res);
      } else if (mode === "forgot") {
        const res = await callAction<unknown>("requestPasswordReset", { email: cleanEmail });
        setMode("reset");
        setInfo(isRecord(res) && res.emailConfigured === false
          ? tr("El envío de correos todavía no está activado, así que el código no te llegará. Entra con Google o con un código de tu otro dispositivo.")
          : isRecord(res) && res.emailCanReachEveryone === false
            ? tr("El correo de recuperación todavía no puede llegar a tu correo, así que no esperes ningún código: entra con Google o con un código de tu otro dispositivo (en tu móvil, Ajustes → Cuenta y seguridad → Entrar en otro dispositivo).")
            : tr("Si ese correo tiene cuenta, te llegará un código de 6 números para cambiar la contraseña (vale 15 minutos). Revisa también el correo no deseado."));
      } else {
        if (!code.trim()) throw new Error(tr("Escribe el código que te ha llegado por correo."));
        if (password.length < 8) throw new Error(tr("La contraseña nueva necesita al menos 8 caracteres."));
        if (password !== password2) throw new Error(tr("Las dos contraseñas no coinciden."));
        if (resetNeedsTotp && !totpCode.trim()) {
          throw new Error(tr("Escribe también el código de verificación de tu app de códigos."));
        }
        const res = await callAction<unknown>("resetPassword", {
          email: cleanEmail, code: code.trim(), newPassword: password,
          ...(resetNeedsTotp ? { totpCode: totpCode.trim() } : {}),
        });
        // A3: recuperar por correo no salta la verificación en dos
        // pasos: si la cuenta la tiene, se pide también ese código
        // antes de cambiar nada.
        if (isRecord(res) && res.needsTwoFactor === true) {
          setResetNeedsTotp(true);
          setInfo(tr("Tu cuenta tiene verificación en dos pasos: escribe el código de tu app de códigos y toca «Cambiar contraseña» otra vez. El código del correo sigue valiendo."));
          return;
        }
        setPassword("");
        setPassword2("");
        if (readToken(res)) {
          // El servidor ya te deja dentro con la contraseña nueva.
          await completeAuth(res);
        } else {
          setMode("login");
          setInfo(tr("Contraseña cambiada. Entra con la nueva, por favor."));
        }
      }
    } catch (err) {
      setError(mode === "register" && err instanceof ApiError
        ? registrationErrorMessage(err.code, err.message)
        : errText(err, tr("No se ha podido. Vuelve a intentarlo.")));
    } finally {
      setBusy(false);
    }
  };

  const titles: Record<AuthMode, { title: string; sub: string; button: string }> = {
    login: { title: tr("Hola otra vez"), sub: tr("Entra para ver tu dinero de un vistazo."), button: tr("Entrar") },
    register: { title: tr("Crea tu cuenta"), sub: tr("Crea tu cuenta en un momento: tu nombre, tu correo y una contraseña."), button: tr("Crear cuenta") },
    forgot: { title: tr("¿Has olvidado tu contraseña?"), sub: tr("Pon tu correo y te mandamos un código para cambiarla."), button: tr("Mandarme el código") },
    reset: { title: tr("Pon una contraseña nueva"), sub: tr("Escribe el código que te ha llegado por correo y tu contraseña nueva."), button: tr("Cambiar contraseña") },
    verifyEmail: { title: tr("Confirma tu correo"), sub: tr("Te hemos mandado un código de 6 números. Escríbelo aquí para entrar."), button: tr("Confirmar y entrar") },
    device: { title: tr("Entrar con un código"), sub: tr("En el dispositivo donde ya estás dentro, ve a Ajustes → Cuenta y seguridad → Entrar en otro dispositivo y crea un código. Escríbelo aquí con tu correo."), button: tr("Entrar") },
  };
  const t = titles[mode];

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <main className="mx-auto w-full max-w-md px-4 pb-16 pt-10">
        <section className="relative overflow-hidden rounded-[32px] bg-[#101018] p-6 text-white shadow-2xl">
          <div aria-hidden className="absolute -right-16 -top-20 h-56 w-56 rounded-full bg-[#0a84ff]/35 blur-3xl" />
          <div aria-hidden className="absolute -bottom-24 left-10 h-48 w-48 rounded-full bg-[#bf5af2]/30 blur-3xl" />
          <div className="relative">
            <img src="./icons/icon-192.png" alt="" width={64} height={64}
              className="mb-4 rounded-[18px] shadow-lg" draggable={false} />
            <h1 className="text-3xl font-extrabold tracking-tight">MoneyFlow</h1>
            <p className="mt-2 text-sm leading-relaxed text-white/65">
              
{tr("Tu dinero claro: ingresos, gastos, ahorros y ocio, sin complicarte.")}
</p>
          </div>
        </section>

        <div className="anim-rise mt-4 rounded-[28px] bg-[var(--surface)] p-4 shadow-sm">
          <LanguageSelector />
        </div>

        {joinPending && (
          <p role="status" className="anim-rise mt-4 rounded-[22px] bg-[#0a84ff]/14 px-4 py-3 text-sm font-semibold">
            
{tr("Tienes un código de invitación guardado (")}<strong>{joinPending}</strong>{tr("). Si creas tu cuenta con él, entras directamente en el hogar de quien te invitó. Si ya tienes cuenta, entra y únete desde «Cuenta».")}
</p>
        )}
        {notice && !error && (
          <p role="status" className="anim-rise mt-4 rounded-[22px] bg-[#ff9f0a]/16 px-4 py-3 text-sm font-semibold">{notice}</p>
        )}

        <section aria-label={t.title} className="anim-rise mt-4 rounded-[28px] bg-[var(--surface)] p-5 shadow-sm">
          <h2 className="text-xl font-extrabold tracking-tight">{t.title}</h2>
          <p className="mt-1 text-sm text-[var(--dim)]">{t.sub}</p>

          {(mode === "login" || mode === "register") && (
            <div className="mt-5">
              <GoogleLoginButton inviteCode={inviteCode}
                showInviteNote={mode === "register"}
                onError={(msg) => { setInfo(""); setError(msg); }}
                onInfo={(msg) => { setError(""); setInfo(msg); }} />
            </div>
          )}
          {error && (
            <p role="alert" className="mt-4 rounded-2xl bg-[#ff375f]/12 px-4 py-3 text-sm font-semibold text-[#b3123f]">{error}</p>
          )}
          {info && (
            <p role="status" className="mt-4 rounded-2xl bg-[#30d158]/16 px-4 py-3 text-sm font-semibold">{info}</p>
          )}

          <form onSubmit={(e) => void submit(e)} className="mt-5 space-y-4" noValidate>
            {mode === "register" && (
              <div>
                <label htmlFor="auth-name" className={labelCls}>{tr("Tu nombre *")}</label>
                <input id="auth-name" className={inputCls} value={name} autoComplete="name"
                  required aria-required="true"
                  onChange={(e) => setName(e.target.value)} placeholder="Pablo" maxLength={60} />
              </div>
            )}
            <div>
              <label htmlFor="auth-email" className={labelCls}>{tr("Correo electrónico *")}</label>
              <input id="auth-email" className={inputCls} type="email" inputMode="email"
                required aria-required="true"
                autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)}
                placeholder={tr("tu@correo.es")} maxLength={120} />
            </div>
            {(mode === "reset" || mode === "verifyEmail" || mode === "device") && (
              <div>
                <label htmlFor="auth-code" className={labelCls}>{mode === "device" ? tr("Código de tu otro dispositivo") : tr("Código del correo")}</label>
                <input id="auth-code" className={inputCls} value={code} autoComplete="one-time-code"
                  onChange={(e) => setCode(e.target.value)} placeholder={tr("El código que te ha llegado")} maxLength={120} />
              </div>
            )}
            {mode !== "forgot" && mode !== "verifyEmail" && mode !== "device" && (
              <div>
                <label htmlFor="auth-password" className={labelCls}>
                  {mode === "reset" ? tr("Contraseña nueva *") : tr("Contraseña *")}
                </label>
                <div className="relative">
                  <input id="auth-password" className={`${inputCls} pr-20`}
                    type={showPassword ? "text" : "password"}
                    autoComplete={mode === "login" ? "current-password" : "new-password"}
                    value={password} onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === "login" ? tr("Tu contraseña") : tr("Al menos 8 caracteres")} />
                  <button type="button" onClick={() => setShowPassword((v) => !v)}
                    className="spring absolute right-1 top-1/2 min-h-11 -translate-y-1/2 rounded-full px-4 py-2.5 text-base font-bold text-[var(--accent)]"
                    aria-label={showPassword ? tr("Ocultar contraseña") : tr("Ver contraseña")}>
                    {showPassword ? tr("Ocultar") : tr("Ver")}
                  </button>
                </div>
              </div>
            )}
            {((mode === "login" && needsTotp) || (mode === "reset" && resetNeedsTotp)
              || (mode === "verifyEmail" && needsTotp)
              || (mode === "device" && needsTotp)) && (
              <div>
                <label htmlFor="auth-totp" className={labelCls}>{tr("Código de verificación")}</label>
                <input id="auth-totp" className={inputCls} value={totpCode}
                  autoComplete="one-time-code" maxLength={12}
                  onChange={(e) => setTotpCode(e.target.value)}
                  placeholder={tr("Código de 6 números o de reserva")} />
              </div>
            )}
            {(mode === "register" || mode === "reset") && (
              <div>
                <label htmlFor="auth-password2" className={labelCls}>{tr("Repite la contraseña")}</label>
                <input id="auth-password2" className={inputCls}
                  type={showPassword ? "text" : "password"} autoComplete="new-password"
                  value={password2} onChange={(e) => setPassword2(e.target.value)}
                  placeholder={tr("La misma otra vez")} />
              </div>
            )}

            {mode === "register" && (
              <>
                {/* Nunca obligatorio: plegado, y abierto solo si ya
                    hay un código guardado de una invitación. */}
                <details open={Boolean(joinPending)}
                  className="group rounded-2xl bg-[var(--surface-2)] px-4">
                  <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 py-3.5 text-base font-bold [&::-webkit-details-marker]:hidden">
                    {tr("¿Te han invitado? Pon tu código (opcional)")}
                    <span aria-hidden className="shrink-0 text-lg transition-transform group-open:rotate-180">▾</span>
                  </summary>
                  <div className="pb-4">
                    <label htmlFor="auth-invite" className={labelCls}>
                      {tr("Código de invitación")} <span className="font-semibold">
                      {tr("(opcional, solo si te han invitado)")}</span></label>
                    <input id="auth-invite" className={`${inputCls} bg-[var(--surface)] uppercase`}
                      value={inviteCode} autoComplete="off" maxLength={32}
                      onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                      placeholder={tr("Déjalo vacío para crear tu propio hogar")} />
                    <p className="mt-2 text-sm font-semibold text-[var(--dim)]">
                      {tr("Sin código creas tu cuenta individual con tu propio hogar, separado de los demás.")} {tr(REGISTER_INVITE_EXPLANATION)}</p>
                  </div>
                </details>
                <p className="text-sm font-semibold text-[var(--dim)]">
                  {tr("Tu foto no hace falta ahora: puedes ponerla luego en Ajustes, cuando ya estés dentro.")}
                </p>
              </>
            )}

            <button type="submit" disabled={busy}
              className="spring min-h-14 w-full rounded-2xl bg-[var(--accent)] py-4 text-base font-bold text-white shadow-lg shadow-[#0a84ff]/35 disabled:opacity-50"
              aria-label={t.button}>
              {busy ? tr("Un momento… (puede tardar en abrir la primera vez)") : t.button}
            </button>
          </form>

          {mode === "verifyEmail" && (
            <button type="button" disabled={resending}
              onClick={async () => {
                setError("");
                setResending(true);
                try {
                  const res = await callAction<unknown>("resendEmailVerification", {
                    email: email.trim(), password,
                  });
                  setInfo(isRecord(res) && res.emailVerificationSent === true
                    ? tr("Código nuevo mandado. Revisa tu correo (y el no deseado).")
                    : tr("No se ha podido mandar el código ahora. Espera un poco y prueba otra vez."));
                } catch (err) {
                  setError(errText(err, tr("No se ha podido mandar el código.")));
                } finally {
                  setResending(false);
                }
              }}
              className="spring mt-2 min-h-12 w-full py-3 text-base font-bold text-[var(--accent)] disabled:opacity-50">
              {resending ? tr("Mandando…") : tr("No me llega: mandarme otro código")}
            </button>
          )}
          <div className="mt-4 text-center text-base font-semibold">
            {mode === "login" && (
              <>
                <button type="button" onClick={() => switchMode("forgot")}
                  className="spring block min-h-12 w-full py-3 text-[var(--accent)]">
                  
{tr("He olvidado mi contraseña")}
</button>
                <button type="button" onClick={() => switchMode("device")}
                  className="spring block min-h-12 w-full py-3 text-[var(--accent)]">
                  
{tr("Entrar con un código de mi otro dispositivo")}
</button>
                <button type="button" onClick={() => switchMode("register")}
                  className="spring block min-h-12 w-full py-3 text-[var(--accent)]">
                  
{tr("Todavía no tengo cuenta: crear una")}
</button>
              </>
            )}
            {mode !== "login" && (
              <button type="button" onClick={() => switchMode("login")}
                className="spring block min-h-12 w-full py-3 text-[var(--accent)]">
                
{tr("Ya tengo cuenta: entrar")}
</button>
            )}
            {mode === "forgot" && (
              <button type="button" onClick={() => switchMode("reset")}
                className="spring block min-h-12 w-full py-3 text-[var(--accent)]">
                
{tr("Ya tengo el código")}
</button>
            )}
          </div>
        </section>

        <p className="mt-4 px-2 text-center text-xs leading-relaxed text-[var(--dim)]">
          
{tr("Tus finanzas se guardan en tu hogar: si compartes el código de invitación, la otra persona verá las mismas finanzas que tú.")}
</p>
      </main>
    </div>
  );
}
