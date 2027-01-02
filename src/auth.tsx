// Cuenta y hogar compartido.
//
// Pantalla de acceso (entrar / crear cuenta / he olvidado mi
// contraseña) y sección «Cuenta» dentro de la app (perfil, miembros
// del hogar, código de invitación para compartir con Rocío, unirse
// con un código).
//
// Acciones del servidor que usa: register, verifyEmailCode,
// resendEmailVerification, login, logout, logoutAllSessions, me,
// updateProfile, changePassword, setupTwoFactor, enableTwoFactor,
// regenerateRecoveryCodes, disableTwoFactor, deleteAccount,
// requestPasswordReset,
// resetPassword, listHouseholds, createHousehold, renameHousehold,
// switchHousehold, getInviteCode, joinHousehold, leaveHousehold,
// removeMember. Si alguna
// todavía no existe en el servidor, se enseña un mensaje claro y
// la app no se rompe (ver api.ts).

import {
  createContext, useCallback, useContext, useEffect, useRef, useState,
  type FormEvent, type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Capacitor } from "@capacitor/core";
import { Browser } from "@capacitor/browser";
import {
  ApiError, api, GOOGLE_CLIENT_ID, SERVER_ORIGIN, SESSION_EXPIRED_EVENT,
  callAction, fileToBase64, getSessionToken, requestPersistentStorage,
  setSessionToken,
} from "./api";
import {
  CONFIRM_WORDS, confirmWordMatches,
  friendlyErrorMessage, googleAppRequestFromHash, googleAppReturnUrl,
  googleAppWebUrl, googleErrorMessage, googleLoginArgs,
  heirCandidate, INVALID_INVITE_MESSAGE, inviteExplanation,
  inviteLevelLabel, leaveOwnerWarning, readGoogleConfig,
  REGISTER_INVITE_EXPLANATION, REMEMBERED_LEVEL_EXPLANATION,
  shouldShowGoogleButton, initialGoogleConfig, GOOGLE_CONFIG_CACHE_KEY,
  type GoogleConfig,
} from "./fin102";
import type {
  AccessLevel, Household, HouseholdMember, User,
} from "./types";
import {
  clearStartupSnapshots, HOUSEHOLD_CHANGED_EVENT, initialAuthStatus,
  ownerKeyFor, writeActiveHouseholdId,
} from "./startup-cache";
import {
  GOOGLE_APP_PENDING_KEY, GOOGLE_APP_RETURN_KEY,
} from "./deep-link";
import {
  accessLevelLabel, normalizeAccessLevel, readSessionExpiry,
  registrationErrorMessage,
} from "./fin101";
import {
  LanguageSelector, localeTag, tr, trServer, useLang,
} from "./i18n";

// ---------- Lectura flexible de respuestas del servidor ----------
// El servidor es nuevo: aceptamos las formas razonables de respuesta
// ({user}, {me}, el usuario suelto, {sessionToken} o {token}…) para
// que un detalle de forma no deje a nadie fuera.

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

function readUser(v: unknown): User | null {
  if (!isRecord(v)) return null;
  const inner = isRecord(v.user) ? v.user : isRecord(v.me) ? v.me : isRecord(v.account) ? v.account : v;
  const email = str(inner.email);
  const name = str(inner.name) ?? str(inner.displayName);
  if (!email && !name) return null;
  const id = inner.id;
  return {
    id: typeof id === "number" || typeof id === "string" ? id : email ?? name ?? "",
    name: name ?? email ?? tr("Tu cuenta"),
    email: email ?? "",
    photoUrl: str(inner.photoUrl) ?? str(inner.avatarUrl) ?? str(inner.photo) ?? null,
    twoFactorEnabled: inner.twoFactorEnabled === true,
    // D3: un servidor viejo no manda el campo: se da por confirmado.
    emailVerified: inner.emailVerified !== false,
    recoveryCodesLeft: typeof inner.recoveryCodesLeft === "number"
      ? inner.recoveryCodesLeft : null,
    // Cuenta solo-Google: sin contraseña de MoneyFlow. El servidor
    // lo dice con hasPassword/googleOnly; sin dato, se asume que sí
    // hay contraseña (como hasta ahora).
    googleOnly: inner.googleOnly === true
      || inner.authProvider === "google"
      || inner.provider === "google",
    hasPassword: typeof inner.hasPassword === "boolean"
      ? inner.hasPassword
      : inner.googleOnly === true || inner.authProvider === "google"
        || inner.provider === "google" ? false : undefined,
  };
}

function readToken(v: unknown): string | null {
  if (!isRecord(v)) return null;
  return str(v.sessionToken) ?? str(v.token) ?? str(v.session_token);
}

function readMember(v: unknown, me: User | null): HouseholdMember | null {
  if (!isRecord(v)) return null;
  const user = isRecord(v.user) ? v.user : v;
  const name = str(user.name) ?? str(v.name);
  const email = str(user.email) ?? str(v.email) ?? "";
  if (!name && !email) return null;
  const id = user.id ?? v.id ?? v.userId;
  return {
    id: typeof id === "number" || typeof id === "string" ? id : email,
    name: name ?? email,
    email,
    photoUrl: str(user.photoUrl) ?? str(user.avatarUrl) ?? str(v.photoUrl) ?? null,
    role: str(v.role),
    // Servidor 1.0.1: level editor/viewer.
    level: str(v.level),
    accessLevel: str(v.accessLevel) ?? str(v.access_level),
    canWrite: typeof v.canWrite === "boolean" ? v.canWrite : undefined,
    isOwner: v.isOwner === true || v.role === "owner",
    isMe: v.isMe === true || v.me === true
      || (me !== null && email !== "" && email.toLowerCase() === me.email.toLowerCase()),
  };
}

function readOneHousehold(house: Record<string, unknown>, me: User | null): Household {
  const rawMembers = Array.isArray(house.members) ? house.members : [];
  const members = rawMembers
    .map((m) => readMember(m, me))
    .filter((m): m is HouseholdMember => m !== null);
  const id = house.id ?? house.householdId;
  const ownerId = house.ownerId;
  return {
    id: typeof id === "number" || typeof id === "string" ? id : null,
    name: str(house.name) ?? tr("Tu hogar"),
    members,
    ownerId: typeof ownerId === "number" || typeof ownerId === "string" ? ownerId : null,
    isOwner: house.isOwner === true
      || (me !== null && ownerId !== undefined && String(ownerId) === String(me.id)),
    role: str(house.role),
    // Servidor 1.0.1: level propio en el hogar.
    level: str(house.level),
    myAccessLevel: str(house.myAccessLevel) ?? str(house.accessLevel),
    canWrite: typeof house.canWrite === "boolean" ? house.canWrite : undefined,
  };
}

/** Todos los hogares de la cuenta + cuál es el activo (selector A8). */
function readHouseholds(
  v: unknown, me: User | null,
): { households: Household[]; activeId: number | string | null } {
  const root = isRecord(v) ? v : {};
  const list = Array.isArray(root.households) ? root.households.filter(isRecord) : [];
  if (list.length > 0) {
    const households = list.map((h) => readOneHousehold(h, me));
    const active = households.find((h) => String(h.id) === String(root.activeHouseholdId))
      ?? households[0]!;
    return { households, activeId: active.id };
  }
  const house = isRecord(root.household) ? root.household : root;
  const single = readOneHousehold(house, me);
  return { households: [single], activeId: single.id };
}


function readInvite(v: unknown): {
  code: string | null; joinUrl: string | null; expiresAt: number | null;
} {
  if (!isRecord(v)) return { code: null, joinUrl: null, expiresAt: null };
  const invite = isRecord(v.invite) ? v.invite : v;
  const expiresAt = invite.expiresAt ?? v.expiresAt;
  return {
    code: str(invite.code) ?? str(invite.inviteCode) ?? str(v.code) ?? str(v.inviteCode),
    expiresAt: typeof expiresAt === "number" ? expiresAt : null,
    // A9: el enlace bueno lo da el servidor. Construirlo con
    // window.location.origin en la APK daba capacitor://localhost,
    // un enlace muerto al compartir la invitación.
    joinUrl: str(invite.joinUrl) ?? str(v.joinUrl),
  };
}


/**
 * Llama a la acción del servidor real y, si ese servidor no la conoce
 * (404 / unknown_action), prueba el nombre alternativo. Así el cliente
 * funciona con el servidor tal cual está y con los nombres previstos
 * al principio (getHousehold/createInvite/getIcsToken/rotateIcsToken).
 */
async function callWithFallback(
  primary: string,
  primaryArgs: Record<string, unknown>,
  fallback: string,
  fallbackArgs: Record<string, unknown> = primaryArgs,
): Promise<unknown> {
  try {
    return await callAction<unknown>(primary, primaryArgs);
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.code === "unknown_action")) {
      // Ojo: un 404 con mensaje propio (p. ej. código de invitación que
      // no vale) no debe reintentarse con otro nombre.
      if (e.code === "unknown_action" || /todavía no está lista|isn't ready yet|not ready yet|ikke klar ennå/i.test(e.message)) {
        return callAction<unknown>(fallback, fallbackArgs);
      }
    }
    throw e;
  }
}

// Mensajes del servidor en español: se traducen al idioma elegido
// (los ya traducidos en el cliente pasan tal cual).
const errText = (e: unknown, fallback: string) =>
  e instanceof Error && e.message ? trServer(e.message) : fallback;

// ---------- Foto de perfil: se reduce antes de subirla ----------

type PhotoPick = { base64: string; mimeType: string; preview: string };

async function preparePhoto(file: File): Promise<PhotoPick> {
  if (!file.type.startsWith("image/")) throw new Error(tr("Elige una imagen, por favor."));
  try {
    const bitmap = await createImageBitmap(file);
    const size = 512;
    const scale = Math.min(1, size / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error(tr("sin lienzo"));
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
    return { base64: dataUrl.split(",")[1] ?? "", mimeType: "image/jpeg", preview: dataUrl };
  } catch {
    if (file.size > 2_000_000) throw new Error(tr("Esa foto es demasiado grande. Elige otra más pequeña."));
    const { dataBase64, mimeType } = await fileToBase64(file);
    return { base64: dataBase64, mimeType, preview: `data:${mimeType};base64,${dataBase64}` };
  }
}

export function Avatar({ name, photoUrl, size = 40 }: { name: string; photoUrl?: string | null; size?: number }) {
  useLang();
  const [failed, setFailed] = useState(false);
  const initials = name.trim().split(/\s+/).filter(Boolean).slice(0, 2)
    .map((w) => w.charAt(0).toUpperCase()).join("") || "?";
  if (photoUrl && !failed) {
    return (
      <img src={photoUrl} alt="" width={size} height={size}
        className="shrink-0 rounded-full object-cover"
        style={{ width: size, height: size }}
        onError={() => setFailed(true)} draggable={false} />
    );
  }
  return (
    <span aria-hidden className="inline-flex shrink-0 items-center justify-center rounded-full font-extrabold text-white"
      style={{
        width: size, height: size, fontSize: size * 0.38,
        background: "linear-gradient(145deg,#0a84ff,#bf5af2)",
      }}>
      {initials}
    </span>
  );
}

function PhotoPicker({ name, photoUrl, onPick, label, optional = true }: {
  name: string;
  photoUrl: string | null;
  onPick: (photo: PhotoPick | null) => void;
  label: string;
  optional?: boolean;
}) {
  useLang();
  const inputRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [error, setError] = useState("");
  return (
    <div className="flex items-center gap-3">
      <Avatar name={name || "?"} photoUrl={preview ?? photoUrl} size={56} />
      <div className="min-w-0">
        <button type="button" onClick={() => inputRef.current?.click()}
          className="spring rounded-full bg-[var(--surface-2)] px-4 py-2 text-sm font-bold"
          aria-label={label}>
          {preview || photoUrl ? tr("Cambiar foto") : optional ? tr("Añadir foto (opcional)") : tr("Añadir foto")}
        </button>
        {error && <p role="alert" className="mt-1 text-xs font-semibold text-[#d61c4e]">{error}</p>}
      </div>
      <input ref={inputRef} type="file" accept="image/*" className="hidden" aria-label={label}
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          try {
            const photo = await preparePhoto(file);
            setPreview(photo.preview);
            setError("");
            onPick(photo);
          } catch (err) {
            setError(errText(err, tr("No se pudo usar esa foto.")));
          }
        }} />
    </div>
  );
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch { return false; }
  }
}

// ---------- Contexto de sesión ----------

type AuthState = {
  // "unreachable": hay sesión guardada pero el servidor no responde
  // (dormido, desplegando, sin conexión). NUNCA se pasa a "out" por
  // un fallo temporal: la sesión sigue guardada y se reintenta.
  status: "loading" | "out" | "in" | "unreachable";
  retrySession: () => void;
  user: User | null;
  notice: string;
  login: (email: string, password: string, totpCode?: string) => Promise<{
    needsTwoFactor: boolean; needsEmailVerification: boolean;
  }>;
  completeAuth: (res: unknown) => Promise<void>;
  register: (name: string, email: string, password: string,
    photo: PhotoPick | null, inviteCode?: string) => Promise<{
    needsEmailVerification: boolean;
  }>;
  googleLogin: (idToken: string, inviteCode?: string) => Promise<{
    needsTwoFactor: boolean; needsEmailVerification: boolean;
  }>;
  googleLoginForApp: (idToken: string, inviteCode: string,
    challenge: string) => Promise<string>;
  exchangeGoogleAppCode: (code: string, verifier: string,
    totpCode?: string) => Promise<{ needsTwoFactor: boolean }>;
  logout: (msg?: string) => Promise<void>;
  setUser: (user: User) => void;
  clearNotice: () => void;
};

const AuthContext = createContext<AuthState | null>(null);
export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error(tr("useAuth fuera de AuthProvider"));
  return ctx;
}

const USER_CACHE_KEY = "finanzas-user";
const PENDING_JOIN_KEY = "finanzas-pending-join-code";

export const pendingJoinCode = (): string => {
  try {
    const params = new URLSearchParams(window.location.search);
    const fromUrl = params.get("join");
    if (fromUrl) {
      const code = fromUrl.trim().toUpperCase().slice(0, 32);
      window.localStorage.setItem(PENDING_JOIN_KEY, code);
      params.delete("join");
      const q = params.toString();
      window.history.replaceState(null, "",
        window.location.pathname + (q ? `?${q}` : "") + window.location.hash);
      return code;
    }
    return window.localStorage.getItem(PENDING_JOIN_KEY) ?? "";
  } catch { return ""; }
};
export const clearPendingJoinCode = () => {
  try { window.localStorage.removeItem(PENDING_JOIN_KEY); } catch { /* nada */ }
};

const cacheUser = (user: User | null) => {
  try {
    if (user) window.localStorage.setItem(USER_CACHE_KEY, JSON.stringify(user));
    else window.localStorage.removeItem(USER_CACHE_KEY);
  } catch { /* nada */ }
};
const cachedUser = (): User | null => {
  try {
    const raw = window.localStorage.getItem(USER_CACHE_KEY);
    return raw ? readUser(JSON.parse(raw) as unknown) : null;
  } catch { return null; }
};
// La copia sin conexión es de la cuenta anterior: al cambiar de cuenta
// se borra para no enseñar datos de otra persona en el mismo móvil.
const clearOfflineCache = () => {
  clearStartupSnapshots(window.localStorage);
};

export function AuthProvider({ children }: { children: ReactNode }) {
  useLang();
  const queryClient = useQueryClient();
  // Arranque rápido: con sesión conocida (token + usuario guardados)
  // se entra al instante y «me» verifica en segundo plano en
  // paralelo con los datos; si la sesión caducó de verdad, el 401
  // confirmado expulsa a acceso como antes (evento de api.ts).
  const [status, setStatus] = useState<AuthState["status"]>(() =>
    initialAuthStatus(Boolean(getSessionToken()), cachedUser() !== null));
  const [user, setUserState] = useState<User | null>(() => (getSessionToken() ? cachedUser() : null));
  const [notice, setNotice] = useState("");

  const setUser = useCallback((next: User) => {
    setUserState(next);
    cacheUser(next);
  }, []);

  const signOutLocal = useCallback((msg: string) => {
    setSessionToken(null);
    cacheUser(null);
    clearOfflineCache();
    setUserState(null);
    setStatus("out");
    setNotice(msg);
    queryClient.clear();
  }, [queryClient]);

  useEffect(() => {
    const onExpired = () => signOutLocal(tr("Tu sesión ha caducado. Entra otra vez, por favor."));
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
  }, [signOutLocal]);

  const [sessionCheck, setSessionCheck] = useState(0);
  const retrySession = useCallback(() => {
    setStatus((prev) => (prev === "unreachable" ? "loading" : prev));
    setSessionCheck((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!getSessionToken()) return;
    requestPersistentStorage();
    let alive = true;
    let timer: number | undefined;
    // Reapertura con servidor dormido/desplegando o sin conexión:
    // se reintenta con espera creciente y la sesión NO se toca.
    // Solo un 401 confirmado de sesión caducada (evento de api.ts)
    // lleva a la pantalla de acceso. Antes, sin copia local del
    // usuario, un fallo temporal al abrir dejaba a Pablo en la
    // pantalla de acceso como si le hubieran cerrado la sesión.
    const delays = [3_000, 8_000, 20_000, 45_000];
    const attempt = async (n: number): Promise<void> => {
      try {
        const res = await callAction<unknown>("me", {});
        if (!alive) return;
        const me = readUser(res);
        if (!me) throw new ApiError(tr("Respuesta sin cuenta."), 0, "bad_shape");
        setUser(me);
        setNotice("");
        setStatus("in");
      } catch (e) {
        if (!alive) return;
        if (e instanceof ApiError && e.code === "session_expired") return;
        if (cachedUser()) { setStatus("in"); return; }
        setStatus(n >= delays.length ? "unreachable" : "loading");
        if (n < delays.length) {
          timer = window.setTimeout(() => { void attempt(n + 1); }, delays[n]);
        } else {
          setStatus("unreachable");
        }
      }
    };
    void attempt(0);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [setUser, sessionCheck]);

  const finishAuth = useCallback(async (res: unknown) => {
    const token = readToken(res);
    const saved = token
      ? setSessionToken(token, readSessionExpiry(res)) : true;
    let me = readUser(res);
    if (!me && (token || getSessionToken())) {
      try { me = readUser(await callAction<unknown>("me", {})); } catch { me = null; }
    }
    if (!me) {
      throw new Error(tr("No se ha podido abrir tu cuenta. Vuelve a intentarlo en un momento."));
    }
    clearOfflineCache();
    setUser(me);
    setNotice(saved ? ""
      : tr("Este navegador no deja guardar la sesión: al cerrar, tendrás que entrar otra vez. Añade la web a la pantalla de inicio para que se quede guardada."));
    setStatus("in");
    void queryClient.invalidateQueries();
  }, [queryClient, setUser]);

  const login = useCallback(async (email: string, password: string, totpCode?: string) => {
    const res = await callAction<unknown>("login", {
      email: email.trim(), password,
      ...(totpCode ? { totpCode: totpCode.trim() } : {}),
    });
    // Cuenta con verificación en dos pasos: el servidor pide el código.
    if (isRecord(res) && res.needsTwoFactor === true) {
      return { needsTwoFactor: true, needsEmailVerification: false };
    }
    // D3: correo sin confirmar y el servidor ya puede mandar el
    // código a todo el mundo: se pide antes de entrar.
    if (isRecord(res) && res.needsEmailVerification === true) {
      return { needsTwoFactor: false, needsEmailVerification: true };
    }
    await finishAuth(res);
    return { needsTwoFactor: false, needsEmailVerification: false };
  }, [finishAuth]);

  const register = useCallback(async (name: string, email: string, password: string, photo: PhotoPick | null, inviteCode?: string) => {
    const code = (inviteCode ?? pendingJoinCode()).trim().toUpperCase();
    const res = await callAction<unknown>("register", {
      name: name.trim(),
      email: email.trim(),
      password,
      // Invitación (1.0.1): si el registro es solo con invitación,
      // el código viaja aquí; sin código, el servidor decide (la
      // primera cuenta no se bloquea desde el cliente).
      ...(code ? { inviteCode: code } : {}),
    });
    // D3: si el correo de la app llega a todo el mundo, hay que
    // confirmar el código antes de entrar (la foto se sube después
    // de confirmar, en la pantalla de acceso).
    if (isRecord(res) && res.needsEmailVerification === true) {
      return { needsEmailVerification: true };
    }
    const token = readToken(res);
    if (token) setSessionToken(token, readSessionExpiry(res));
    if (photo) {
      // El registro no lleva foto: se sube justo después como perfil.
      try {
        const updated = await callAction<unknown>("updateProfile", {
          name: name.trim(),
          avatarImageBase64: photo.base64,
          avatarMimeType: photo.mimeType,
        });
        await finishAuth(updated);
        return { needsEmailVerification: false };
      } catch { /* la cuenta ya existe: entrar sin foto y que la suba luego */ }
    }
    await finishAuth(res);
    if (isRecord(res) && res.pendingInvite === true) {
      setNotice(tr("Tu cuenta está creada con tu propio hogar. Para entrar en el hogar que te invitó, confirma primero tu correo en Cuenta: la invitación se aplicará sola al confirmarlo."));
    }
    return { needsEmailVerification: false };
  }, [finishAuth]);

  const googleLogin = useCallback(async (
    idToken: string, inviteCode?: string,
  ) => {
    const res = await callAction<unknown>(
      "googleLogin", { ...googleLoginArgs(idToken, inviteCode) });
    if (isRecord(res) && res.needsTwoFactor === true) {
      return { needsTwoFactor: true, needsEmailVerification: false };
    }
    if (isRecord(res) && res.needsEmailVerification === true) {
      return { needsTwoFactor: false, needsEmailVerification: true };
    }
    await finishAuth(res);
    return { needsTwoFactor: false, needsEmailVerification: false };
  }, [finishAuth]);

  const googleLoginForApp = useCallback(async (
    idToken: string, inviteCode: string, challenge: string,
  ) => {
    const res = await callAction<unknown>("googleLoginForApp", {
      ...googleLoginArgs(idToken, inviteCode), challenge,
    });
    const appCode = isRecord(res) ? str(res.appCode) : null;
    if (!appCode) throw new Error(tr("Google no ha confirmado tu cuenta. Vuelve a intentarlo."));
    return appCode;
  }, []);

  const exchangeGoogleAppCode = useCallback(async (
    code: string, verifier: string, totpCode?: string,
  ) => {
    const res = await callAction<unknown>("exchangeGoogleAppCode", {
      code, verifier,
      ...(totpCode ? { totpCode: totpCode.trim() } : {}),
    });
    if (isRecord(res) && res.needsTwoFactor === true) {
      return { needsTwoFactor: true };
    }
    await finishAuth(res);
    return { needsTwoFactor: false };
  }, [finishAuth]);

  const logout = useCallback(async (msg?: string) => {
    try { await callAction<unknown>("logout", {}); } catch { /* salimos igual */ }
    signOutLocal(msg ?? tr("Has cerrado sesión. Hasta luego."));
  }, [signOutLocal]);

  return (
    <AuthContext.Provider value={{
      status, user, notice, login, register, googleLogin,
      googleLoginForApp, exchangeGoogleAppCode, logout,
      setUser, retrySession,
      completeAuth: finishAuth,
      clearNotice: () => setNotice(""),
    }}>
      {children}
    </AuthContext.Provider>
  );
}

// ---------- Pantalla de acceso ----------

const inputCls = "w-full rounded-2xl bg-[var(--surface-2)] px-4 py-3.5 text-base outline-none focus:ring-2 focus:ring-[var(--accent)]";
const labelCls = "mb-1.5 block text-sm font-bold";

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

export function SessionUnreachable() {
  useLang();
  const { retrySession, logout } = useAuth();
  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] px-6 text-[var(--text)]">
      <div className="max-w-sm text-center">
        <img src="./icons/icon-192.png" alt="" width={72} height={72}
          className="mx-auto rounded-[20px] shadow-lg" draggable={false} />
        <p role="status" className="mt-4 font-bold">{tr("Tu sesión sigue guardada")}</p>
        <p className="mt-1 text-sm text-[var(--dim)]">
          
{tr("Ahora mismo no se puede conectar (puede estar abriendo la primera vez). No tienes que entrar otra vez: espera un poco y reinténtalo.")}
</p>
        <button type="button" onClick={retrySession}
          className="spring mt-5 w-full rounded-full bg-[var(--accent)] px-6 py-3 font-bold text-white shadow-lg">
          {tr("Reintentar")}</button>
        <button type="button" onClick={() => void logout()}
          className="spring mt-2 w-full rounded-full bg-[var(--surface-2)] px-6 py-3 font-bold">
          {tr("Cerrar sesión")}</button>
      </div>
    </div>
  );
}

export function AuthLoading() {
  useLang();
  const { retrySession, logout } = useAuth();
  // Si el servidor duerme o tarda, salida visible: nunca colgado.
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setSlow(true), 6000);
    return () => window.clearTimeout(id);
  }, []);
  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] px-6 text-[var(--text)]">
      <div className="w-full max-w-sm text-center">
        <img src="./icons/icon-192.png" alt="" width={72} height={72}
          className="mx-auto rounded-[20px] shadow-lg" draggable={false} />
        <p role="status" className="mt-4 font-bold">{tr("Abriendo tus finanzas…")}</p>
        <p className="mt-1 text-sm text-[var(--dim)]">{tr("La primera vez puede tardar un poco en abrir.")}</p>
        {slow && (<>
          <p role="status" className="mt-3 text-sm font-semibold">
            {tr("Está tardando más de lo normal. Puedes esperar, reintentarlo o cerrar sesión.")}</p>
          <button type="button" onClick={retrySession}
            className="spring mt-4 w-full rounded-full bg-[var(--accent)] px-6 py-3 font-bold text-white shadow-lg">
            {tr("Reintentar")}</button>
          <button type="button" onClick={() => void logout()}
            className="spring mt-2 w-full rounded-full bg-[var(--surface-2)] px-6 py-3 font-bold">
            {tr("Cerrar sesión")}</button>
        </>)}
      </div>
    </div>
  );
}

// ---------- Sección «Cuenta» ----------

export function AccountSection({ onFlash }: { onFlash: (msg: string) => void }) {
  useLang();
  const { user, logout, setUser } = useAuth();
  const queryClient = useQueryClient();

  const [profileName, setProfileName] = useState(user?.name ?? "");
  const [profilePhoto, setProfilePhoto] = useState<PhotoPick | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileMsg, setProfileMsg] = useState("");
  const [profileError, setProfileError] = useState("");

  // Seguridad (A8): cambiar contraseña, dos pasos y borrar cuenta
  // existían en el servidor pero no tenían botón en la app.
  const [currentPw, setCurrentPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [newPw2, setNewPw2] = useState("");
  const [pwBusy, setPwBusy] = useState(false);
  const [pwMsg, setPwMsg] = useState("");
  const [pwError, setPwError] = useState("");
  const [twoFactorPw, setTwoFactorPw] = useState("");
  const [totpSecret, setTotpSecret] = useState("");
  const [totpUrl, setTotpUrl] = useState("");
  const [totpCodeInput, setTotpCodeInput] = useState("");
  const [twoFactorBusy, setTwoFactorBusy] = useState(false);
  const [twoFactorMsg, setTwoFactorMsg] = useState("");
  const [twoFactorError, setTwoFactorError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deletePw, setDeletePw] = useState("");
  const [deleteWord, setDeleteWord] = useState("");
  const [sensitiveTotp, setSensitiveTotp] = useState("");
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  const [households, setHouseholds] = useState<Household[]>([]);
  const [activeHouseholdId, setActiveHouseholdId] = useState<number | string | null>(null);
  const [householdError, setHouseholdError] = useState("");
  const [householdLoading, setHouseholdLoading] = useState(true);
  const [houseBusy, setHouseBusy] = useState(false);
  const [newHouseholdName, setNewHouseholdName] = useState("");
  const [renameName, setRenameName] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [inviteJoinUrl, setInviteJoinUrl] = useState("");
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteLevel, setInviteLevel] =
    useState<"editor" | "viewer">("editor");
  const [inviteOneUse, setInviteOneUse] = useState(false);
  const [newEmail, setNewEmail] = useState("");
  const [newEmailPw, setNewEmailPw] = useState("");
  const [confirmNewEmail, setConfirmNewEmail] = useState(false);
  const [emailChangeBusy, setEmailChangeBusy] = useState(false);
  const [emailChangeMsg, setEmailChangeMsg] = useState("");
  const [emailChangeError, setEmailChangeError] = useState("");
  const [joinCode, setJoinCode] = useState(() => pendingJoinCode());
  const [joinBusy, setJoinBusy] = useState(false);
  const [houseMsg, setHouseMsg] = useState("");
  const [houseError, setHouseError] = useState("");
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [leaveBusy, setLeaveBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState<HouseholdMember | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);


  const [confirmLogout, setConfirmLogout] = useState(false);
  // D2: cerrar sesión en todos los dispositivos.
  const [confirmLogoutAll, setConfirmLogoutAll] = useState(false);
  const [logoutAllPw, setLogoutAllPw] = useState("");
  const [logoutAllBusy, setLogoutAllBusy] = useState(false);
  const [logoutAllError, setLogoutAllError] = useState("");
  // D3: confirmar el correo desde Cuenta (si el código llega).
  const [emailCode, setEmailCode] = useState("");
  const [emailVerifyBusy, setEmailVerifyBusy] = useState(false);
  const [emailVerifyMsg, setEmailVerifyMsg] = useState("");
  const [emailVerifyError, setEmailVerifyError] = useState("");
  const [emailBannerDismissed, setEmailBannerDismissed] = useState(() => {
    try {
      return window.localStorage.getItem(
        `finanzas-email-banner-${user?.email ?? ""}`) === "1";
    } catch { return false; }
  });
  // D4: códigos de reserva recién creados (se enseñan una vez).
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [deviceCode, setDeviceCode] = useState("");
  const [deviceBusy, setDeviceBusy] = useState(false);
  const [deviceError, setDeviceError] = useState("");
  // D5: cuándo caduca el código de invitación enseñado.
  const [inviteExpiresAt, setInviteExpiresAt] = useState<number | null>(null);

  const household = households.find((h) => String(h.id) === String(activeHouseholdId))
    ?? households[0] ?? null;
  const isOwner = household?.isOwner === true;
  const householdIdNum = typeof household?.id === "number"
    ? household.id
    : household?.id != null && Number.isFinite(Number(household.id))
      ? Number(household.id) : null;

  const applyHouseholds = useCallback((res: unknown): Household | null => {
    const { households: list, activeId } = readHouseholds(res, user);
    setHouseholds(list);
    setActiveHouseholdId(activeId);
    return list.find((h) => String(h.id) === String(activeId)) ?? list[0] ?? null;
  }, [user]);

  const loadHousehold = useCallback(async () => {
    setHouseholdLoading(true);
    setHouseholdError("");
    try {
      const res = await callWithFallback("listHouseholds", {}, "getHousehold", {});
      applyHouseholds(res);
    } catch (e) {
      setHouseholdError(errText(e, tr("No se ha podido cargar tu hogar.")));
    } finally {
      setHouseholdLoading(false);
    }
  }, [applyHouseholds]);

  useEffect(() => { void loadHousehold(); }, [loadHousehold]);
  useEffect(() => { setProfileName(user?.name ?? ""); }, [user?.name]);
  useEffect(() => { setRenameName(household?.name ?? ""); }, [household?.id, household?.name]);

  if (!user) return null;

  const afterHouseholdChange = (res: unknown): Household | null => {
    const active = applyHouseholds(res);
    setInviteCode("");
    setInviteJoinUrl("");
    setInviteExpiresAt(null);
    setConfirmLeave(false);
    setConfirmRemove(null);
    // Puntero al hogar nuevo ANTES de avisar: la copia de arranque
    // que se pinte será la de este hogar, nunca la del anterior.
    writeActiveHouseholdId(window.localStorage, ownerKeyFor(user), active?.id);
    try { window.dispatchEvent(new Event(HOUSEHOLD_CHANGED_EVENT)); } catch { /* nada */ }
    void queryClient.invalidateQueries();
    return active;
  };

  const saveProfile = async () => {
    setProfileMsg("");
    setProfileError("");
    if (!profileName.trim()) {
      setProfileError(tr("Pon tu nombre, por favor."));
      return;
    }
    setSavingProfile(true);
    try {
      const res = await callAction<unknown>("updateProfile", {
        name: profileName.trim(),
        ...(profilePhoto
          ? { avatarImageBase64: profilePhoto.base64, avatarMimeType: profilePhoto.mimeType }
          : {}),
      });
      const updated = readUser(res);
      setUser(updated ?? {
        ...user,
        name: profileName.trim(),
        photoUrl: profilePhoto ? profilePhoto.preview : user.photoUrl,
      });
      setProfilePhoto(null);
      setProfileMsg(tr("Perfil guardado."));
      void loadHousehold();
    } catch (e) {
      setProfileError(errText(e, tr("No se ha podido guardar el perfil.")));
    } finally {
      setSavingProfile(false);
    }
  };

  const changePassword = async () => {
    setPwMsg("");
    setPwError("");
    if (!currentPw) { setPwError(tr("Escribe tu contraseña actual.")); return; }
    if (newPw.length < 8) { setPwError(tr("La contraseña nueva necesita al menos 8 caracteres.")); return; }
    if (newPw !== newPw2) { setPwError(tr("Las dos contraseñas nuevas no coinciden.")); return; }
    setPwBusy(true);
    try {
      await callAction<unknown>("changePassword", {
        currentPassword: currentPw, newPassword: newPw,
      });
      setCurrentPw("");
      setNewPw("");
      setNewPw2("");
      setPwMsg(tr("Contraseña cambiada. Se han cerrado las sesiones de tus otros dispositivos y te hemos mandado un aviso a tu correo."));
    } catch (e) {
      setPwError(errText(e, tr("No se ha podido cambiar la contraseña.")));
    } finally {
      setPwBusy(false);
    }
  };

  const startTwoFactor = async () => {
    setTwoFactorMsg("");
    setTwoFactorError("");
    if (!twoFactorPw) { setTwoFactorError(tr("Escribe tu contraseña para activar la verificación en dos pasos.")); return; }
    setTwoFactorBusy(true);
    try {
      const res = await callAction<unknown>("setupTwoFactor", { password: twoFactorPw });
      const secret = isRecord(res) ? str(res.secret) : null;
      const url = isRecord(res) ? str(res.otpauthUrl) : null;
      if (!secret) throw new Error(tr("No se ha podido crear la clave de activación. Vuelve a intentarlo."));
      setTotpSecret(secret);
      setTotpUrl(url ?? "");
      setTwoFactorMsg(tr("Añade la clave a tu app de códigos (Google Authenticator, 1Password…) y escribe abajo el código de 6 números que te enseñe. La clave caduca en 15 minutos."));
    } catch (e) {
      setTwoFactorError(errText(e, tr("No se ha podido empezar la activación.")));
    } finally {
      setTwoFactorBusy(false);
    }
  };

  const confirmTwoFactor = async () => {
    setTwoFactorMsg("");
    setTwoFactorError("");
    if (!totpCodeInput.trim()) { setTwoFactorError(tr("Escribe el código de 6 números de tu app de códigos.")); return; }
    setTwoFactorBusy(true);
    try {
      const res = await callAction<unknown>("enableTwoFactor", {
        password: twoFactorPw, code: totpCodeInput.trim(),
      });
      const codes = isRecord(res) && Array.isArray(res.recoveryCodes)
        ? res.recoveryCodes.filter((c): c is string => typeof c === "string") : [];
      setRecoveryCodes(codes);
      setUser({ ...user, twoFactorEnabled: true, recoveryCodesLeft: codes.length || 8 });
      setTotpSecret("");
      setTotpUrl("");
      setTotpCodeInput("");
      setTwoFactorPw("");
      setTwoFactorMsg(tr("Verificación en dos pasos activada. Guarda los códigos de reserva de abajo en papel: si pierdes el móvil, con uno de ellos puedes entrar. Te hemos mandado un aviso a tu correo."));
    } catch (e) {
      setTwoFactorError(errText(e, tr("No se ha podido activar. Revisa el código y prueba otra vez.")));
    } finally {
      setTwoFactorBusy(false);
    }
  };

  const disableTwoFactor = async () => {
    setTwoFactorMsg("");
    setTwoFactorError("");
    if (!twoFactorPw) { setTwoFactorError(tr("Escribe tu contraseña.")); return; }
    if (!totpCodeInput.trim()) { setTwoFactorError(tr("Escribe el código de tu app de códigos o un código de reserva.")); return; }
    setTwoFactorBusy(true);
    try {
      await callAction<unknown>("disableTwoFactor", {
        password: twoFactorPw, code: totpCodeInput.trim(),
      });
      setUser({ ...user, twoFactorEnabled: false, recoveryCodesLeft: null });
      setRecoveryCodes([]);
      setTotpCodeInput("");
      setTwoFactorPw("");
      setTwoFactorMsg(tr("Verificación en dos pasos desactivada y códigos de reserva borrados. Te hemos mandado un aviso a tu correo."));
    } catch (e) {
      setTwoFactorError(errText(e, tr("No se ha podido desactivar. Revisa la contraseña y el código.")));
    } finally {
      setTwoFactorBusy(false);
    }
  };

  const regenerateRecovery = async () => {
    setTwoFactorMsg("");
    setTwoFactorError("");
    if (!twoFactorPw) { setTwoFactorError(tr("Escribe tu contraseña.")); return; }
    if (!totpCodeInput.trim()) { setTwoFactorError(tr("Escribe el código de tu app de códigos.")); return; }
    setTwoFactorBusy(true);
    try {
      const res = await callAction<unknown>("regenerateRecoveryCodes", {
        password: twoFactorPw, code: totpCodeInput.trim(),
      });
      const codes = isRecord(res) && Array.isArray(res.recoveryCodes)
        ? res.recoveryCodes.filter((c): c is string => typeof c === "string") : [];
      setRecoveryCodes(codes);
      setUser({ ...user, recoveryCodesLeft: codes.length || 8 });
      setTotpCodeInput("");
      setTwoFactorPw("");
      setTwoFactorMsg(tr("Códigos de reserva nuevos creados: los anteriores ya no valen. Guárdalos en papel."));
    } catch (e) {
      setTwoFactorError(errText(e, tr("No se han podido crear códigos nuevos.")));
    } finally {
      setTwoFactorBusy(false);
    }
  };

  // Solo-Google: no hay contraseña que reintroducir; la palabra
  // de confirmación hace de freno extra (y el código de dos pasos
  // si está activado).
  const googleOnly = user.hasPassword === false || user.googleOnly === true;
  const deleteAccount = async () => {
    setDeleteError("");
    if (!confirmWordMatches(deleteWord,
        [tr(CONFIRM_WORDS.delete), CONFIRM_WORDS.delete])) {
      setDeleteError(tr("Escribe {0} para confirmar que quieres borrar tu cuenta.",
        [tr(CONFIRM_WORDS.delete)]));
      return;
    }
    if (!googleOnly && !deletePw) { setDeleteError(tr("Escribe tu contraseña para borrar la cuenta.")); return; }
    setDeleteBusy(true);
    try {
      await callAction<unknown>("deleteAccount", {
        ...(googleOnly ? {} : { password: deletePw }),
        confirmWord: CONFIRM_WORDS.delete,
        totpCode: sensitiveTotp.trim() || undefined,
      });
      await logout(tr("Tu cuenta se ha borrado. Hasta luego."));
    } catch (e) {
      setDeleteError(errText(e, tr("No se ha podido borrar la cuenta.")));
      setDeleteBusy(false);
    }
  };

  const verifyMyEmail = async () => {
    setEmailVerifyMsg("");
    setEmailVerifyError("");
    if (!emailCode.trim()) { setEmailVerifyError(tr("Escribe el código de 6 números.")); return; }
    setEmailVerifyBusy(true);
    try {
      await callAction<unknown>("verifyEmailCode", { code: emailCode.trim() });
      setUser({ ...user, emailVerified: true });
      setEmailCode("");
      setEmailVerifyMsg(tr("Correo confirmado. Gracias."));
    } catch (e) {
      setEmailVerifyError(errText(e, tr("No se ha podido confirmar. Revisa el código.")));
    } finally {
      setEmailVerifyBusy(false);
    }
  };

  const changeEmail = async () => {
    setEmailChangeMsg("");
    setEmailChangeError("");
    const clean = newEmail.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
      setEmailChangeError(tr("Ese correo no parece válido. Revísalo, por favor."));
      return;
    }
    if (clean.toLowerCase() === user.email.toLowerCase()) {
      setEmailChangeError(tr("Ese ya es tu correo."));
      return;
    }
    if (!newEmailPw) {
      setEmailChangeError(tr("Escribe tu contraseña para confirmar el cambio."));
      return;
    }
    if (!confirmNewEmail) { setConfirmNewEmail(true); return; }
    setEmailChangeBusy(true);
    try {
      const res = await callAction<unknown>("changeEmail", {
        newEmail: clean, email: clean,
        password: newEmailPw, currentPassword: newEmailPw,
        totpCode: sensitiveTotp.trim() || undefined,
      });
      const updated = readUser(res);
      setUser(updated ?? { ...user, email: clean, emailVerified: false });
      setNewEmail("");
      setNewEmailPw("");
      setConfirmNewEmail(false);
      setEmailChangeMsg(
        tr("Correo cambiado a {0}. A partir de ahora entra con ese correo{1}", [clean, (isRecord(res) && res.needsEmailVerification === true
          ? tr("; te hemos mandado un código para confirmarlo.")
          : ".")]));
    } catch (e) {
      setEmailChangeError(e instanceof ApiError
        && (e.code === "unknown_action" || e.status === 404)
        ? tr("Cambiar el correo todavía no está listo. Tu correo sigue siendo el de arriba.")
        : friendlyErrorMessage(e instanceof Error ? e.message : "",
            tr("No se ha podido cambiar el correo. Revisa tu contraseña y vuelve a intentarlo.")));
    } finally {
      setEmailChangeBusy(false);
    }
  };

  const resendMyEmailCode = async () => {
    setEmailVerifyMsg("");
    setEmailVerifyError("");
    setEmailVerifyBusy(true);
    try {
      const res = await callAction<unknown>("resendEmailVerification", {});
      setEmailVerifyMsg(isRecord(res) && res.emailVerificationSent === true
        ? tr("Código mandado a tu correo. Revisa también el no deseado.")
        : tr("Ahora mismo el correo de la app no puede llegar a todo el mundo, así que el código puede no llegarte. No pasa nada: puedes seguir usando la app y confirmarlo más adelante."));
    } catch (e) {
      setEmailVerifyError(errText(e, tr("No se ha podido mandar el código.")));
    } finally {
      setEmailVerifyBusy(false);
    }
  };

  const logoutAll = async () => {
    setLogoutAllError("");
    if (!logoutAllPw) { setLogoutAllError(tr("Escribe tu contraseña para confirmar.")); return; }
    setLogoutAllBusy(true);
    try {
      await callAction<unknown>("logoutAllSessions", { password: logoutAllPw });
      await logout(tr("Has cerrado sesión en todos tus dispositivos. Entra otra vez con tu contraseña."));
    } catch (e) {
      setLogoutAllError(errText(e, tr("No se ha podido cerrar sesión en todos los dispositivos.")));
      setLogoutAllBusy(false);
    }
  };

  const switchHousehold = async (id: number | string) => {
    setHouseMsg("");
    setHouseError("");
    setHouseBusy(true);
    try {
      const res = await callAction<unknown>("switchHousehold", { householdId: Number(id) });
      const active = afterHouseholdChange(res);
      setHouseMsg(active ? tr("Ahora estás en «{0}».", [active.name]) : tr("Hogar cambiado."));
    } catch (e) {
      setHouseError(errText(e, tr("No se ha podido cambiar de hogar.")));
    } finally {
      setHouseBusy(false);
    }
  };

  const createHousehold = async () => {
    const name = newHouseholdName.trim();
    setHouseMsg("");
    setHouseError("");
    if (!name) { setHouseError(tr("Pon un nombre al hogar nuevo, por ejemplo «Casa de mamá».")); return; }
    setHouseBusy(true);
    try {
      const res = await callAction<unknown>("createHousehold", { name });
      const active = afterHouseholdChange(res);
      setNewHouseholdName("");
      setHouseMsg(active ? tr("Hogar «{0}» creado y estás en él. Tus otros hogares siguen arriba para cambiar cuando quieras.", [active.name]) : tr("Hogar creado."));
    } catch (e) {
      setHouseError(errText(e, tr("No se ha podido crear el hogar.")));
    } finally {
      setHouseBusy(false);
    }
  };

  const renameHousehold = async () => {
    const name = renameName.trim();
    setHouseMsg("");
    setHouseError("");
    if (!name || householdIdNum === null) { setHouseError(tr("Pon un nombre al hogar.")); return; }
    setHouseBusy(true);
    try {
      const res = await callAction<unknown>("renameHousehold", {
        householdId: householdIdNum, name,
      });
      applyHouseholds(res);
      setHouseMsg(tr("Nombre del hogar guardado."));
    } catch (e) {
      setHouseError(errText(e, tr("No se ha podido cambiar el nombre del hogar.")));
    } finally {
      setHouseBusy(false);
    }
  };

  const createInvite = async (rotate = false) => {
    setHouseMsg("");
    setHouseError("");
    setInviteBusy(true);
    try {
      // 1.0.2: createInvite {level} devuelve código de un solo uso
      // para entrar en este hogar con ese nivel.
      let res: unknown;
      let oneUse = true;
      try {
        res = await callAction<unknown>(
          "createInvite", { level: inviteLevel, rotate });
      } catch (e) {
        if (e instanceof ApiError
          && (e.code === "unknown_action" || e.status === 404)) {
          // Degradación: código de antes, sin prometer nivel ni
          // un solo uso (se avisa abajo).
          oneUse = false;
          res = await callAction<unknown>("getInviteCode", { rotate });
        } else throw e;
      }
      const invite = readInvite(res);
      if (!invite.code) throw new Error(tr("No se ha podido crear el código de invitación. Vuelve a intentarlo."));
      setInviteCode(invite.code);
      setInviteJoinUrl(invite.joinUrl ?? "");
      setInviteExpiresAt(invite.expiresAt);
      setInviteOneUse(oneUse);
      setHouseMsg(oneUse
        ? tr("Código de un solo uso creado en «{0}»: quien lo use entrará en este hogar con ese nivel y el código dejará de valer.", [inviteLevelLabel(inviteLevel).toLowerCase()])
        : tr("Código creado. Ojo: todavía no se puede fijar el nivel al invitar ni que sea de un solo uso; revisa el nivel de quien entre en la lista de arriba."));
    } catch (e) {
      setHouseError(errText(e, tr("No se ha podido crear el código.")));
    } finally {
      setInviteBusy(false);
    }
  };

  // A9: enlace del servidor, nunca window.location.origin (en la APK
  // es capacitor://localhost y el enlace salía muerto).
  const inviteLink = inviteJoinUrl
    || (inviteCode ? `${SERVER_ORIGIN}/join?code=${encodeURIComponent(inviteCode)}` : "");

  const shareInvite = async () => {
    const expiry = inviteExpiresAt
      ? tr("\nVale hasta el {0}.", [new Date(inviteExpiresAt).toLocaleDateString(localeTag(), { day: "numeric", month: "long" })])
      : "";
    const text = tr("Únete a mi hogar en MoneyFlow con este código: {0}\n{1}{2}{3}", [inviteCode, inviteLink, expiry, (inviteOneUse
        ? tr("\nEntrarás en «{0}» y el código es de un solo uso.", [inviteLevelLabel(inviteLevel).toLowerCase()])
        : "")]);
    if (navigator.share) {
      try { await navigator.share({ title: "MoneyFlow", text }); return; }
      catch { /* si cancela, ofrecemos copiar */ }
    }
    onFlash(await copyText(text) ? tr("Invitación copiada: pégala donde quieras") : tr("No se ha podido copiar"));
  };

  const joinHousehold = async () => {
    const code = joinCode.trim().toUpperCase();
    setHouseMsg("");
    setHouseError("");
    if (!code) {
      setHouseError(tr("Escribe el código de invitación que te han pasado."));
      return;
    }
    setJoinBusy(true);
    try {
      const res = await callAction<unknown>("joinHousehold", { code });
      clearPendingJoinCode();
      setJoinCode("");
      const active = afterHouseholdChange(res);
      setHouseMsg(active
        ? tr("Ya estás en «{0}». Ahora veis las mismas finanzas. Tu hogar de antes sigue arriba, en «Tus hogares».", [active.name])
        : tr("Ya estás en el hogar. Ahora veis las mismas finanzas."));
    } catch (e) {
      setHouseError(e instanceof ApiError
        && (e.code === "invalid_invite" || /invitaci|código|invite|invitation|invitasjon|kode/i.test(e.message))
        ? tr("{0}. Pide uno nuevo a quien te invitó.", [tr(INVALID_INVITE_MESSAGE)])
        : errText(e, tr("No se ha podido unir al hogar con ese código.")));
    } finally {
      setJoinBusy(false);
    }
  };

  const leaveHousehold = async () => {
    setHouseMsg("");
    setHouseError("");
    setLeaveBusy(true);
    try {
      const res = await callAction<unknown>("leaveHousehold",
        householdIdNum !== null ? { householdId: householdIdNum } : {});
      const active = afterHouseholdChange(res);
      setHouseMsg(active
        ? tr("Has salido del hogar. Ahora estás en «{0}». El código de invitación de aquel hogar ha cambiado, así que lo que conocías ya no vale.", [active.name])
        : tr("Has salido del hogar."));
    } catch (e) {
      setHouseError(errText(e, tr("No se ha podido salir del hogar.")));
    } finally {
      setLeaveBusy(false);
    }
  };

  const [accessBusyId, setAccessBusyId] = useState<string | null>(null);
  const changeMemberAccess = async (
    member: HouseholdMember, level: AccessLevel,
  ) => {
    if (householdIdNum === null) return;
    setHouseMsg(""); setHouseError("");
    setAccessBusyId(String(member.id));
    try {
      const res = await api.setMemberAccess({
        householdId: householdIdNum, userId: Number(member.id),
        accessLevel: level });
      // Si el servidor devuelve los hogares, se aplican; si no, se
      // recarga la lista para enseñar el nivel real guardado.
      if (isRecord(res) && (Array.isArray(res.households) || isRecord(res.household))) {
        applyHouseholds(res);
      } else {
        await loadHousehold();
      }
      setHouseMsg(level === "read"
        ? tr("{0} ahora está en «solo mirar»: verá las finanzas pero no podrá apuntar ni borrar.", [member.name])
        : tr("{0} ahora puede apuntar en este hogar.", [member.name]));
      try { window.dispatchEvent(new Event(HOUSEHOLD_CHANGED_EVENT)); } catch { /* nada */ }
    } catch (e) {
      setHouseError(errText(e, tr("No se ha podido cambiar el nivel de esa persona.")));
    } finally {
      setAccessBusyId(null);
    }
  };

  const removeMember = async () => {
    if (!confirmRemove || householdIdNum === null) return;
    setHouseMsg("");
    setHouseError("");
    setRemoveBusy(true);
    try {
      const res = await callAction<unknown>("removeMember", {
        householdId: householdIdNum, userId: Number(confirmRemove.id),
      });
      const name = confirmRemove.name;
      afterHouseholdChange(res);
      setHouseMsg(tr("{0} ya no está en el hogar. El código de invitación ha cambiado solo, así que no podrá volver con lo que conocía.", [name]));
    } catch (e) {
      setHouseError(errText(e, tr("No se ha podido echar a esa persona del hogar.")));
    } finally {
      setRemoveBusy(false);
    }
  };

  const cardCls = "rounded-[28px] bg-[var(--surface)] p-5 shadow-sm";
  const summaryCls = "flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 rounded-[28px] bg-[var(--surface)] px-5 py-4 text-lg font-extrabold tracking-tight shadow-sm [&::-webkit-details-marker]:hidden";
  const chevron = (
    <span aria-hidden className="shrink-0 text-xl transition-transform group-open:rotate-180">▾</span>
  );
  const msgCls = "mt-3 rounded-2xl bg-[#30d158]/16 px-4 py-3 text-sm font-semibold";
  const errCls = "mt-3 rounded-2xl bg-[#ff375f]/12 px-4 py-3 text-sm font-semibold text-[#b3123f]";

  return (
    <div className="anim-tab space-y-4">
      <details open className="group">
        <summary className={summaryCls}>
          {tr("Hogar y personas")}
          {chevron}
        </summary>
        <div className="mt-3 space-y-4">
      <section aria-label={tr("Tus hogares")} className={cardCls}>
        <h2 className="text-lg font-extrabold tracking-tight">{tr("Tus hogares")}</h2>
        <p className="mt-1 text-sm text-[var(--dim)]">
          
{tr("Quien esté en un hogar ve las mismas finanzas que tú en ese hogar. Puedes estar en varios y cambiar de uno a otro cuando quieras: cada hogar guarda lo suyo por separado.")}
</p>

        {householdLoading && <p role="status" className="mt-4 text-sm font-semibold text-[var(--dim)]">{tr("Cargando tus hogares…")}</p>}
        {householdError && (
          <div className={errCls} role="alert">
            <p>{householdError}</p>
            <button type="button" onClick={() => void loadHousehold()}
              className="spring mt-2 rounded-full bg-[var(--surface)] px-4 py-2 font-bold text-[var(--text)]"
              aria-label={tr("Reintentar cargar los hogares")}>
              
{tr("Reintentar")}
</button>
          </div>
        )}

        {households.length > 1 && (
          <ul className="mt-4 space-y-2" aria-label={tr("Cambiar de hogar")}>
            {households.map((h) => {
              const active = String(h.id) === String(household?.id);
              return (
                <li key={String(h.id)}>
                  <button type="button" disabled={houseBusy || active}
                    onClick={() => h.id !== null && void switchHousehold(h.id)}
                    className={`spring flex w-full items-center gap-3 rounded-2xl px-4 py-3 text-left font-bold ${active ? "bg-[var(--accent)] text-white" : "bg-[var(--surface-2)]"}`}
                    aria-label={active ? tr("Hogar actual: {0}", [h.name]) : tr("Cambiar al hogar {0}", [h.name])}
                    aria-current={active ? "true" : undefined}>
                    <span className="min-w-0 flex-1 truncate">{h.name}</span>
                    <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${active ? "bg-white/25 text-white" : "bg-[var(--surface)] text-[var(--dim)]"}`}>
                      {active ? tr("Estás aquí") : `${h.members.length} ${h.members.length === 1 ? tr("persona") : tr("personas")}`}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {household && (
          <>
            <p className="mt-4 text-sm font-bold">{household.name}</p>
            <p className="mt-1 text-xs font-semibold text-[var(--dim)]">
              
{tr("Niveles: «puede apuntar» apunta y edita o deshace sus apuntes; «solo mirar» lo ve todo pero no apunta ni borra. Exportar, la hoja, categorías, presupuestos, metas y ajustes del hogar son de quien lo creó.")}
{isOwner ? tr(" Como dueño, puedes cambiar el nivel de cada persona.") : ""}
              {" "}{tr(REMEMBERED_LEVEL_EXPLANATION)}</p>
            <ul className="mt-2 space-y-2">
              {household.members.length === 0 && (
                <li className="rounded-2xl bg-[var(--surface-2)] px-4 py-3 text-sm font-semibold">
                  
{tr("De momento solo estás tú.")}
</li>
              )}
              {household.members.map((member) => (
                <li key={String(member.id)} className="flex items-center gap-3 rounded-2xl bg-[var(--surface-2)] px-3 py-2.5">
                  <Avatar name={member.name} photoUrl={member.photoUrl} size={38} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-bold">
                      {member.name}{member.isMe ? tr(" (tú)") : ""}
                    </span>
                    {member.email && <span className="block truncate text-xs text-[var(--dim)]">{member.email}</span>}
                  </span>
                  {(() => {
                    const level = normalizeAccessLevel({
                      accessLevel: member.accessLevel, level: member.level,
                      role: member.role,
                      canWrite: member.canWrite,
                      isOwner: member.isOwner
                        || (household.ownerId != null
                          && String(household.ownerId) === String(member.id)),
                    });
                    const isHouseOwner = member.isOwner === true
                      || member.role === "owner"
                      || (household.ownerId != null
                        && String(household.ownerId) === String(member.id));
                    return (
                      <span className="flex shrink-0 flex-col items-end gap-1">
                        <span className="rounded-full bg-[var(--surface)] px-2.5 py-1 text-xs font-bold text-[var(--dim)]">
                          {isHouseOwner ? tr("Dueño · ") : ""}{accessLevelLabel(level)}
                        </span>
                        {isOwner && !member.isMe && !isHouseOwner && (
                          <span className="flex gap-1">
                            {(["write", "read"] as AccessLevel[]).map((lv) => (
                              <button key={lv} type="button"
                                disabled={accessBusyId === String(member.id) || level === lv}
                                onClick={() => void changeMemberAccess(member, lv)}
                                aria-pressed={level === lv}
                                aria-label={tr("Poner a {0} en «{1}»", [member.name, accessLevelLabel(lv).toLowerCase()])}
                                className="spring rounded-full px-2.5 py-1 text-[11px] font-bold disabled:opacity-60"
                                style={level === lv
                                  ? { background: "#6366f1", color: "#fff" }
                                  : { background: "var(--surface)", color: "var(--dim)" }}>
                                {accessLevelLabel(lv)}</button>
                            ))}
                          </span>
                        )}
                      </span>
                    );
                  })()}
                  {isOwner && !member.isMe && (
                    <button type="button" onClick={() => setConfirmRemove(member)}
                      className="spring shrink-0 rounded-full bg-[var(--surface)] px-3 py-1.5 text-xs font-bold text-[#d61c4e]"
                      aria-label={tr("Echar a {0} del hogar", [member.name])}>
                      {tr("Echar")}
                    </button>
                  )}
                </li>
              ))}
            </ul>
            {confirmRemove && (
              <div className="anim-rise mt-3 rounded-[22px] bg-[#ff375f]/10 p-4" role="alert">
                <p className="text-sm font-semibold">
                  
{tr("¿Echar a")} {confirmRemove.name}  {tr("de «")}{household.name}{tr("»? Dejará de ver estas finanzas y el código de invitación cambiará solos, así que no podrá volver con lo que conoce. Eso sí: los archivos que ya se hubiera descargado no se pueden des-ver.")}
</p>
                <div className="mt-3 flex gap-2">
                  <button type="button" disabled={removeBusy} onClick={() => void removeMember()}
                    className="spring flex-1 rounded-xl bg-[#101018] py-2.5 font-bold text-white disabled:opacity-50"
                    aria-label={tr("Sí, echar a {0}", [confirmRemove.name])}>
                    {removeBusy ? tr("Echando…") : tr("Sí, echar")}
                  </button>
                  <button type="button" onClick={() => setConfirmRemove(null)}
                    className="spring flex-1 rounded-xl bg-[var(--surface)] py-2.5 font-bold">
                    
{tr("Mejor no")}
</button>
                </div>
              </div>
            )}
            {isOwner && (
              <div className="mt-4 flex gap-2">
                <div className="min-w-0 flex-1">
                  <label htmlFor="rename-household" className="sr-only">{tr("Nombre del hogar")}</label>
                  <input id="rename-household" className={inputCls} value={renameName} maxLength={60}
                    onChange={(e) => setRenameName(e.target.value)} placeholder={tr("Nombre del hogar")} />
                </div>
                <button type="button" disabled={houseBusy} onClick={() => void renameHousehold()}
                  className="spring shrink-0 rounded-2xl bg-[var(--surface-2)] px-5 font-bold disabled:opacity-50"
                  aria-label={tr("Guardar el nombre del hogar")}>
                  
{tr("Renombrar")}
</button>
              </div>
            )}
          </>
        )}

        <div className="mt-5 border-t border-[var(--border)] pt-4">
          <h3 className="font-extrabold">{tr("Crear otro hogar")}</h3>
          <p className="mt-1 text-sm text-[var(--dim)]">
            
{tr("Por ejemplo, uno para ti y otro compartido. No se mezcla nada entre hogares.")}
</p>
          <div className="mt-3 flex gap-2">
            <div className="min-w-0 flex-1">
              <label htmlFor="new-household" className="sr-only">{tr("Nombre del hogar nuevo")}</label>
              <input id="new-household" className={inputCls} value={newHouseholdName} maxLength={60}
                onChange={(e) => setNewHouseholdName(e.target.value)} placeholder={tr("Nombre del hogar nuevo")} />
            </div>
            <button type="button" disabled={houseBusy} onClick={() => void createHousehold()}
              className="spring shrink-0 rounded-2xl bg-[#101018] px-5 font-bold text-white disabled:opacity-50"
              aria-label={tr("Crear hogar nuevo")}>
              
{tr("Crear")}
</button>
          </div>
        </div>

        <div className="mt-5 border-t border-[var(--border)] pt-4">
          <h3 className="font-extrabold">{tr("Invitar a alguien a este hogar")}</h3>
          {!isOwner ? (
            <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
              
{tr("Solo la persona que creó el hogar puede invitar a más gente. Pídele el código si quieres que entre alguien más.")}
</p>
          ) : !inviteCode ? (
            <div className="mt-3 space-y-3">
              <span className={labelCls}>
                
{tr("¿Con qué nivel entrará en este hogar?")}</span>
              <div className="grid grid-cols-2 gap-2" role="group"
                aria-label={tr("Nivel de la invitación")}>
                {(["editor", "viewer"] as const).map((level) => (
                  <button key={level} type="button"
                    aria-pressed={inviteLevel === level}
                    onClick={() => setInviteLevel(level)}
                    className="spring rounded-2xl py-3 font-extrabold"
                    style={inviteLevel === level
                      ? { background: "#6366f1", color: "#fff" }
                      : { background: "var(--surface-2)" }}>
                    {inviteLevelLabel(level)}</button>
                ))}
              </div>
              <p className="text-sm font-semibold text-[var(--dim)]">
                {inviteExplanation(inviteLevel)}</p>
              <button type="button" disabled={inviteBusy} onClick={() => void createInvite(false)}
                className="spring w-full rounded-2xl bg-[#101018] py-3.5 font-bold text-white disabled:opacity-50"
                aria-label={tr("Crear código de invitación")}>
                {inviteBusy ? tr("Creando código…")
                  : tr("Crear código «{0}» (un solo uso)", [inviteLevelLabel(inviteLevel).toLowerCase()])}
              </button>
            </div>
          ) : (
            <div className="anim-rise mt-3">
              <p className="rounded-2xl bg-[var(--surface-2)] px-4 py-4 text-center text-2xl font-black tracking-[0.2em]"
                aria-label={tr("Código de invitación {0}", [inviteCode])}>
                {inviteCode}
              </p>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <button type="button"
                  onClick={() => void copyText(inviteCode).then((ok) => onFlash(ok ? tr("Código copiado") : tr("No se ha podido copiar")))}
                  className="spring rounded-2xl bg-[var(--surface-2)] py-3 font-bold"
                  aria-label={tr("Copiar código de invitación")}>
                  
{tr("Copiar código")}
</button>
                <button type="button" onClick={() => void shareInvite()}
                  className="spring rounded-2xl bg-[var(--accent)] py-3 font-bold text-white"
                  aria-label={tr("Compartir invitación")}>
                  
{tr("Compartir")}
</button>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-[var(--dim)]">
                
{tr("Enlace para compartir:")} <span className="break-all font-semibold">{inviteLink}</span>
              </p>
              <p className="mt-1 text-xs font-semibold text-[var(--dim)]">
                {inviteOneUse
                  ? tr("Código de un solo uso en «{0}»: en cuanto alguien lo use, deja de valer. ", [inviteLevelLabel(inviteLevel).toLowerCase()])
                  : ""}
                {inviteExpiresAt
                  ? tr("Caduca el {0}.", [new Date(inviteExpiresAt).toLocaleDateString(localeTag(), { day: "numeric", month: "long" })])
                  : tr("Si caduca o ya se usó, crea uno nuevo.")}
              </p>
              <button type="button" disabled={inviteBusy} onClick={() => void createInvite(true)}
                className="spring mt-2 w-full py-1 text-sm font-bold text-[var(--accent)] disabled:opacity-50"
                aria-label={tr("Crear un código de invitación nuevo")}>
                
{tr("Crear un código nuevo (el de ahora dejará de valer)")}
</button>
            </div>
          )}
        </div>

        <div className="mt-5 border-t border-[var(--border)] pt-4">
          <h3 className="font-extrabold">{tr("Unirse a otro hogar")}</h3>
          <p className="mt-1 text-sm text-[var(--dim)]">
            
{tr("Si te han pasado un código, escríbelo aquí. Pasarás a ver las finanzas de ese hogar, con el nivel que te hayan dado, y tu hogar de antes seguirá en la lista de arriba. El código es de un solo uso.")}
</p>
          <div className="mt-3 flex gap-2">
            <label htmlFor="join-code" className="sr-only">
              
{tr("Código de invitación (obligatorio)")}</label>
            <input id="join-code" className={`${inputCls} uppercase`} value={joinCode}
              required aria-required="true"
              onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
              placeholder={tr("CÓDIGO")} autoComplete="off" maxLength={32} />
            <button type="button" disabled={joinBusy} onClick={() => void joinHousehold()}
              className="spring shrink-0 rounded-2xl bg-[#101018] px-5 font-bold text-white disabled:opacity-50"
              aria-label={tr("Unirse al hogar con el código")}>
              {joinBusy ? "…" : tr("Unirme")}
            </button>
          </div>
        </div>

        {houseMsg && <p role="status" className={msgCls}>{houseMsg}</p>}
        {houseError && <p role="alert" className={errCls}>{houseError}</p>}

        {household && household.members.length > 1 && (
          <div className="mt-5 border-t border-[var(--border)] pt-4">
            {!confirmLeave ? (
              <button type="button" onClick={() => setConfirmLeave(true)}
                className="spring w-full py-1 text-sm font-bold text-[#d61c4e]"
                aria-label={tr("Salir de este hogar")}>
                
{tr("Salir de este hogar")}
</button>
            ) : (
              <div className="anim-rise rounded-[22px] bg-[#ff375f]/10 p-4" role="alert">
                <p className="text-sm font-semibold">
                  {isOwner
                    ? leaveOwnerWarning({
                        householdName: household.name,
                        heir: heirCandidate(
                          household.members, household.ownerId) })
                    : tr("Si sales, dejarás de ver las finanzas de este hogar. Las finanzas se quedan con el hogar.")}
                  {" "}{tr("Si tienes otro hogar, volverás a él; si no, te creamos uno nuevo solo para ti.")} {tr(REMEMBERED_LEVEL_EXPLANATION)}
                </p>
                <div className="mt-3 flex gap-2">
                  <button type="button" disabled={leaveBusy} onClick={() => void leaveHousehold()}
                    className="spring flex-1 rounded-xl bg-[#101018] py-2.5 font-bold text-white disabled:opacity-50"
                    aria-label={tr("Sí, salir del hogar")}>
                    {leaveBusy ? tr("Saliendo…") : tr("Sí, salir")}
                  </button>
                  <button type="button" onClick={() => setConfirmLeave(false)}
                    className="spring flex-1 rounded-xl bg-[var(--surface)] py-2.5 font-bold">
                    
{tr("Mejor no")}
</button>
                </div>
              </div>
            )}
          </div>
        )}
      </section>
        </div>
      </details>

      <details className="group">
        <summary className={summaryCls}>
          {tr("Cuenta y seguridad")}
          {chevron}
        </summary>
        <div className="mt-3 space-y-4">
      <section aria-label={tr("Entrar en otro dispositivo")} className={cardCls}>
        <h2 className="text-lg font-extrabold tracking-tight">{tr("Entrar en otro dispositivo")}</h2>
        <p className="mt-1 text-sm text-[var(--dim)]">
          {tr("Para entrar en tu tablet u otro móvil sin contraseña: crea un código aquí y escríbelo allí con tu correo. Vale 10 minutos y una sola vez.")}
        </p>
        {deviceCode && (
          <p role="status" className="mt-4 rounded-2xl bg-[#30d158]/16 px-4 py-4 text-center">
            <span className="block text-4xl font-extrabold tracking-[0.3em]">{deviceCode}</span>
            <span className="mt-1 block text-sm font-semibold">{tr("Escríbelo en el otro dispositivo con tu correo.")}</span>
          </p>
        )}
        {deviceError && <p role="alert" className={errCls}>{deviceError}</p>}
        <button type="button" disabled={deviceBusy}
          onClick={async () => {
            setDeviceBusy(true); setDeviceError("");
            try {
              const res = await callAction<unknown>("createDeviceLoginCode", {});
              const created = isRecord(res) ? str(res.code) : null;
              if (!created) throw new Error(tr("No se ha podido crear el código. Vuelve a intentarlo."));
              setDeviceCode(created);
            } catch (e) {
              setDeviceError(errText(e, tr("No se ha podido crear el código.")));
            } finally { setDeviceBusy(false); }
          }}
          className="spring mt-4 w-full rounded-2xl bg-[var(--accent)] py-3.5 font-bold text-white shadow-lg shadow-[#0a84ff]/35 disabled:opacity-50">
          {deviceBusy ? tr("Creando…") : deviceCode ? tr("Crear otro código") : tr("Crear código para entrar")}
        </button>
      </section>
      <section aria-label={tr("Tu perfil")} className={cardCls}>
        <h2 className="text-lg font-extrabold tracking-tight">{tr("Tu cuenta")}</h2>
        <div className="mt-4">
          <PhotoPicker name={profileName || user.name} photoUrl={user.photoUrl}
            onPick={setProfilePhoto} label={tr("Cambiar foto de perfil")} optional={false} />
        </div>
        <div className="mt-4 space-y-4">
          <div>
            <label htmlFor="profile-name" className={labelCls}>{tr("Tu nombre")}</label>
            <input id="profile-name" className={inputCls} value={profileName} autoComplete="name"
              onChange={(e) => setProfileName(e.target.value)} maxLength={60} />
          </div>
          <div>
            <span className={labelCls}>{tr("Correo electrónico")}</span>
            <p className="rounded-2xl bg-[var(--surface-2)] px-4 py-3.5 font-semibold">{user.email}</p>
            <div className="mt-3 space-y-2">
              <label htmlFor="new-email" className={labelCls}>
                
{tr("Cambiar correo")}</label>
              <input id="new-email" className={inputCls} type="email"
                inputMode="email" autoComplete="email" value={newEmail}
                onChange={(e) => { setNewEmail(e.target.value); setConfirmNewEmail(false); }}
                placeholder={tr("tu-nuevo@correo.es")} maxLength={120} />
              <label htmlFor="new-email-password" className={labelCls}>
                
{tr("Tu contraseña para confirmar")}</label>
              <input id="new-email-password" className={inputCls}
                type="password" autoComplete="current-password"
                value={newEmailPw}
                onChange={(e) => setNewEmailPw(e.target.value)} />
              {user.twoFactorEnabled && (
                <>
                  <label htmlFor="new-email-totp" className={labelCls}>
                    
{tr("Código de tu app de códigos")}</label>
                  <input id="new-email-totp" className={inputCls}
                    inputMode="numeric" autoComplete="one-time-code"
                    value={sensitiveTotp}
                    onChange={(e) => setSensitiveTotp(e.target.value)}
                    placeholder="123456" maxLength={20} />
                </>
              )}
              {confirmNewEmail && (
                <p role="alert" className="rounded-2xl bg-[#ff9f0a]/14 px-4 py-3 text-sm font-semibold">
                  
{tr("¿Seguro? Tu correo pasará a ser")} {newEmail.trim()}  {tr("y entrarás con él. El de ahora (")}{user.email}{tr(") dejará de servir para entrar.")}</p>
              )}
              {emailChangeMsg && <p role="status" className={msgCls}>{emailChangeMsg}</p>}
              {emailChangeError && <p role="alert" className={errCls}>{emailChangeError}</p>}
              <button type="button" disabled={emailChangeBusy}
                onClick={() => void changeEmail()}
                className="spring w-full rounded-2xl bg-[var(--surface-2)] py-3 font-bold disabled:opacity-50"
                aria-label={tr("Cambiar mi correo")}>
                {emailChangeBusy ? tr("Cambiando…")
                  : confirmNewEmail ? tr("Sí, cambiar mi correo")
                  : tr("Cambiar correo")}</button>
            </div>
          </div>
        </div>
        {profileMsg && <p role="status" className={msgCls}>{profileMsg}</p>}
        {profileError && <p role="alert" className={errCls}>{profileError}</p>}
        <button type="button" disabled={savingProfile} onClick={() => void saveProfile()}
          className="spring mt-4 w-full rounded-2xl bg-[var(--accent)] py-3.5 font-bold text-white shadow-lg shadow-[#0a84ff]/35 disabled:opacity-50"
          aria-label={tr("Guardar perfil")}>
          {savingProfile ? tr("Guardando…") : tr("Guardar perfil")}
        </button>
        {user.emailVerified === false && !emailBannerDismissed && (
          <div className="anim-rise mt-4 rounded-[22px] bg-[#ff9f0a]/14 p-4">
            <p className="text-sm font-semibold">
              
{tr("Tu correo está por confirmar. Si te llega un código de 6 números a")} {user.email}{tr(", escríbelo aquí. Si no te llega, no pasa nada: puedes seguir usando la app y confirmarlo más adelante.")}
</p>
            <div className="mt-3 flex gap-2">
              <label htmlFor="my-email-code" className="sr-only">{tr("Código de confirmación de tu correo")}</label>
              <input id="my-email-code" className={`${inputCls} min-w-0 flex-1`} inputMode="numeric"
                autoComplete="one-time-code" maxLength={6} value={emailCode}
                onChange={(e) => setEmailCode(e.target.value)} placeholder={tr("Código de 6 números")} />
              <button type="button" disabled={emailVerifyBusy} onClick={() => void verifyMyEmail()}
                className="spring shrink-0 rounded-2xl bg-[#101018] px-5 font-bold text-white disabled:opacity-50"
                aria-label={tr("Confirmar mi correo con el código")}>
                {emailVerifyBusy ? "…" : tr("Confirmar")}
              </button>
            </div>
            <div className="mt-2 flex gap-2 text-sm font-bold">
              <button type="button" disabled={emailVerifyBusy} onClick={() => void resendMyEmailCode()}
                className="spring py-1 text-[var(--accent)] disabled:opacity-50">
                
{tr("Mandarme el código")}
</button>
              <button type="button"
                onClick={() => {
                  setEmailBannerDismissed(true);
                  try {
                    window.localStorage.setItem(
                      `finanzas-email-banner-${user.email}`, "1");
                  } catch { /* nada */ }
                }}
                className="spring py-1 text-[var(--dim)]">
                
{tr("Ahora no")}
</button>
            </div>
            {emailVerifyMsg && <p role="status" className={msgCls}>{emailVerifyMsg}</p>}
            {emailVerifyError && <p role="alert" className={errCls}>{emailVerifyError}</p>}
          </div>
        )}
        {user.emailVerified === false && emailVerifyMsg && emailBannerDismissed && (
          <p role="status" className={msgCls}>{emailVerifyMsg}</p>
        )}
        <p className="mt-4 text-xs leading-relaxed text-[var(--dim)]">
          
{tr("Tu sesión dura 90 días en este dispositivo. Si pierdes el móvil o quieres echar a todo el mundo de tu cuenta, cierra sesión en todos los dispositivos.")}
</p>
        {!confirmLogout ? (
          <button type="button" onClick={() => setConfirmLogout(true)}
            className="spring mt-3 w-full rounded-2xl bg-[var(--surface-2)] py-3 font-bold"
            aria-label={tr("Cerrar sesión")}>
            
{tr("Cerrar sesión")}
</button>
        ) : (
          <div className="anim-rise mt-3 rounded-[22px] bg-[#ff9f0a]/14 p-4" role="alert">
            <p className="text-sm font-semibold">{tr("¿Seguro que quieres cerrar sesión en este dispositivo?")}</p>
            <div className="mt-3 flex gap-2">
              <button type="button" onClick={() => void logout()}
                className="spring flex-1 rounded-xl bg-[#101018] py-2.5 font-bold text-white"
                aria-label={tr("Sí, cerrar sesión")}>
                
{tr("Sí, cerrar sesión")}
</button>
              <button type="button" onClick={() => setConfirmLogout(false)}
                className="spring flex-1 rounded-xl bg-[var(--surface)] py-2.5 font-bold">
                
{tr("Mejor no")}
</button>
            </div>
          </div>
        )}
        {!confirmLogoutAll ? (
          <button type="button" onClick={() => setConfirmLogoutAll(true)}
            className="spring mt-3 w-full rounded-2xl bg-[var(--surface-2)] py-3 font-bold"
            aria-label={tr("Cerrar sesión en todos los dispositivos")}>
            
{tr("Cerrar sesión en todos los dispositivos")}
</button>
        ) : (
          <div className="anim-rise mt-3 rounded-[22px] bg-[#ff375f]/10 p-4" role="alert">
            <p className="text-sm font-semibold">
              
{tr("Se cerrará tu sesión en este móvil y en todos los demás. Para volver a entrar necesitarás tu contraseña.")}
</p>
            <label htmlFor="logout-all-password" className={`${labelCls} mt-3`}>
              
{tr("Escribe tu contraseña para confirmar")}
</label>
            <input id="logout-all-password" className={inputCls} type="password"
              autoComplete="current-password" value={logoutAllPw}
              onChange={(e) => setLogoutAllPw(e.target.value)} />
            {logoutAllError && <p role="alert" className={errCls}>{logoutAllError}</p>}
            <div className="mt-3 flex gap-2">
              <button type="button" disabled={logoutAllBusy} onClick={() => void logoutAll()}
                className="spring flex-1 rounded-xl bg-[#101018] py-2.5 font-bold text-white disabled:opacity-50"
                aria-label={tr("Sí, cerrar sesión en todos los dispositivos")}>
                {logoutAllBusy ? tr("Cerrando…") : tr("Sí, cerrar en todos")}
              </button>
              <button type="button" onClick={() => { setConfirmLogoutAll(false); setLogoutAllPw(""); setLogoutAllError(""); }}
                className="spring flex-1 rounded-xl bg-[var(--surface)] py-2.5 font-bold">
                
{tr("Mejor no")}
</button>
            </div>
          </div>
        )}
      </section>

      <section aria-label={tr("Seguridad de tu cuenta")} className={cardCls}>
        <h2 className="text-lg font-extrabold tracking-tight">{tr("Seguridad")}</h2>

        <h3 className="mt-4 font-extrabold">{tr("Cambiar contraseña")}</h3>
        <div className="mt-3 space-y-3">
          <div>
            <label htmlFor="current-password" className={labelCls}>{tr("Contraseña actual")}</label>
            <input id="current-password" className={inputCls} type="password" autoComplete="current-password"
              value={currentPw} onChange={(e) => setCurrentPw(e.target.value)} />
          </div>
          <div>
            <label htmlFor="new-password" className={labelCls}>{tr("Contraseña nueva")}</label>
            <input id="new-password" className={inputCls} type="password" autoComplete="new-password"
              value={newPw} onChange={(e) => setNewPw(e.target.value)} placeholder={tr("Al menos 8 caracteres")} />
          </div>
          <div>
            <label htmlFor="new-password-2" className={labelCls}>{tr("Repite la contraseña nueva")}</label>
            <input id="new-password-2" className={inputCls} type="password" autoComplete="new-password"
              value={newPw2} onChange={(e) => setNewPw2(e.target.value)} />
          </div>
        </div>
        {pwMsg && <p role="status" className={msgCls}>{pwMsg}</p>}
        {pwError && <p role="alert" className={errCls}>{pwError}</p>}
        <button type="button" disabled={pwBusy} onClick={() => void changePassword()}
          className="spring mt-3 w-full rounded-2xl bg-[#101018] py-3.5 font-bold text-white disabled:opacity-50"
          aria-label={tr("Cambiar contraseña")}>
          {pwBusy ? tr("Cambiando…") : tr("Cambiar contraseña")}
        </button>
        <p className="mt-2 text-xs leading-relaxed text-[var(--dim)]">
          
{tr("Al cambiarla se cierran las sesiones de tus otros dispositivos y te mandamos un aviso a tu correo.")}
</p>

        <div className="mt-6 border-t border-[var(--border)] pt-4">
          <h3 className="font-extrabold">{tr("Verificación en dos pasos")}</h3>
          <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
            {user.twoFactorEnabled
              ? tr("Está activada: al entrar, además de la contraseña, te pedimos el código de tu app de códigos.")
              : tr("Un código de tu app de códigos (Google Authenticator, 1Password…) además de la contraseña. Si alguien te roba la contraseña o el correo, sin ese código no entra.")}
          </p>
          <div className="mt-3 space-y-3">
            <div>
              <label htmlFor="two-factor-password" className={labelCls}>{tr("Tu contraseña")}</label>
              <input id="two-factor-password" className={inputCls} type="password" autoComplete="current-password"
                value={twoFactorPw} onChange={(e) => setTwoFactorPw(e.target.value)} />
            </div>
            {!user.twoFactorEnabled && !totpSecret && (
              <button type="button" disabled={twoFactorBusy} onClick={() => void startTwoFactor()}
                className="spring w-full rounded-2xl bg-[var(--accent)] py-3.5 font-bold text-white disabled:opacity-50"
                aria-label={tr("Activar verificación en dos pasos")}>
                {twoFactorBusy ? tr("Un momento…") : tr("Activar verificación en dos pasos")}
              </button>
            )}
            {!user.twoFactorEnabled && totpSecret && (
              <div className="anim-rise space-y-3">
                <div className="rounded-2xl bg-[var(--surface-2)] px-4 py-3">
                  <p className="text-xs font-bold text-[var(--dim)]">{tr("Clave para tu app de códigos")}</p>
                  <p className="mt-1 break-all font-mono text-base font-bold tracking-wider" aria-label={tr("Clave de activación {0}", [totpSecret])}>
                    {totpSecret.replace(/(.{4})/g, "$1 ").trim()}
                  </p>
                  <p className="mt-2 text-xs leading-relaxed text-[var(--dim)]">
                    
{tr("En tu app de códigos elige «añadir cuenta» e introduce esta clave a mano, o toca el botón de abajo si la app está en este mismo móvil.")}
</p>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {totpUrl && (
                    <a href={totpUrl}
                      className="spring flex items-center justify-center rounded-2xl bg-[#101018] py-3 text-center font-bold text-white"
                      aria-label={tr("Añadir a mi app de códigos")}>
                      
{tr("Añadir a mi app")}
</a>
                  )}
                  <button type="button"
                    onClick={() => void copyText(totpSecret).then((ok) => onFlash(ok ? tr("Clave copiada") : tr("No se ha podido copiar")))}
                    className="spring rounded-2xl bg-[var(--surface-2)] py-3 font-bold"
                    aria-label={tr("Copiar clave de activación")}>
                    
{tr("Copiar clave")}
</button>
                </div>
                <div>
                  <label htmlFor="two-factor-code" className={labelCls}>{tr("Código de 6 números de tu app")}</label>
                  <input id="two-factor-code" className={inputCls} inputMode="numeric" autoComplete="one-time-code"
                    maxLength={10} value={totpCodeInput} onChange={(e) => setTotpCodeInput(e.target.value)}
                    placeholder={tr("El código que te enseña la app")} />
                </div>
                <button type="button" disabled={twoFactorBusy} onClick={() => void confirmTwoFactor()}
                  className="spring w-full rounded-2xl bg-[var(--accent)] py-3.5 font-bold text-white disabled:opacity-50"
                  aria-label={tr("Confirmar y activar la verificación en dos pasos")}>
                  {twoFactorBusy ? tr("Comprobando…") : tr("Confirmar y activar")}
                </button>
              </div>
            )}
            {user.twoFactorEnabled && (
              <>
                <p className="text-sm leading-relaxed text-[var(--dim)]">
                  {typeof user.recoveryCodesLeft === "number"
                    ? tr("Te quedan {0} de 8 códigos de reserva sin usar. Si pierdes el móvil de la app de códigos, entra con uno de ellos (cada uno vale una sola vez).", [user.recoveryCodesLeft])
                    : tr("Si pierdes el móvil de la app de códigos, puedes entrar con un código de reserva. Crea los tuyos con el botón de abajo.")}
                </p>
                <div>
                  <label htmlFor="two-factor-code-off" className={labelCls}>
                    
{tr("Código de tu app (o de reserva para desactivar)")}
</label>
                  <input id="two-factor-code-off" className={inputCls} autoComplete="one-time-code"
                    maxLength={12} value={totpCodeInput} onChange={(e) => setTotpCodeInput(e.target.value)}
                    placeholder={tr("Código de 6 números o de reserva")} />
                </div>
                <button type="button" disabled={twoFactorBusy} onClick={() => void regenerateRecovery()}
                  className="spring w-full rounded-2xl bg-[#101018] py-3.5 font-bold text-white disabled:opacity-50"
                  aria-label={tr("Crear códigos de reserva nuevos")}>
                  {twoFactorBusy ? tr("Un momento…") : tr("Crear códigos de reserva nuevos")}
                </button>
                <p className="text-xs leading-relaxed text-[var(--dim)]">
                  
{tr("Al crearlos, los códigos de reserva anteriores dejan de valer.")}
</p>
                <button type="button" disabled={twoFactorBusy} onClick={() => void disableTwoFactor()}
                  className="spring w-full rounded-2xl bg-[var(--surface-2)] py-3.5 font-bold disabled:opacity-50"
                  aria-label={tr("Desactivar verificación en dos pasos")}>
                  {twoFactorBusy ? tr("Un momento…") : tr("Desactivar verificación en dos pasos")}
                </button>
              </>
            )}
            {recoveryCodes.length > 0 && (
              <div className="anim-rise rounded-[22px] bg-[#30d158]/14 p-4" role="status">
                <p className="text-sm font-extrabold">{tr("Tus 8 códigos de reserva")}</p>
                <p className="mt-1 text-sm leading-relaxed">
                  
{tr("Apúntalos en papel y guárdalos en un sitio seguro. No se vuelven a enseñar. Cada uno vale una sola vez si pierdes el móvil.")}
</p>
                <ul className="mt-3 grid grid-cols-2 gap-2" aria-label={tr("Códigos de reserva")}>
                  {recoveryCodes.map((c) => (
                    <li key={c} className="rounded-xl bg-[var(--surface)] px-3 py-2 text-center font-mono font-bold tracking-wider">
                      {c}
                    </li>
                  ))}
                </ul>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <button type="button"
                    onClick={() => void copyText(recoveryCodes.join("\n")).then((ok) =>
                      onFlash(ok ? tr("Códigos de reserva copiados") : tr("No se han podido copiar")))}
                    className="spring rounded-2xl bg-[#101018] py-3 font-bold text-white"
                    aria-label={tr("Copiar códigos de reserva")}>
                    
{tr("Copiar códigos")}
</button>
                  <button type="button" onClick={() => setRecoveryCodes([])}
                    className="spring rounded-2xl bg-[var(--surface)] py-3 font-bold"
                    aria-label={tr("Ya los he guardado, ocultar códigos de reserva")}>
                    
{tr("Ya los he guardado")}
</button>
                </div>
              </div>
            )}
          </div>
          {twoFactorMsg && <p role="status" className={msgCls}>{twoFactorMsg}</p>}
          {twoFactorError && <p role="alert" className={errCls}>{twoFactorError}</p>}
        </div>

        <div className="mt-6 border-t border-[var(--border)] pt-4">
          <h3 className="font-extrabold text-[#d61c4e]">{tr("Borrar mi cuenta")}</h3>
          <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
            
{tr("Se borra tu cuenta y sales de todos tus hogares. Si un hogar se queda sin nadie, se borra entero con sus finanzas; si queda alguien, el hogar sigue con esa persona.")}
{isOwner && household
              ? tr(" En «{0}» eres quien lo creó: {1}", [household.name, heirCandidate(household.members, household.ownerId) ? tr("{0} pasará a ser la persona dueña.", [heirCandidate(household.members, household.ownerId)!.name]) : tr("no queda nadie más, así que podrá borrarse con sus finanzas.")])
              : ""}
            {" "}{tr("Esto no se puede deshacer.")}
</p>
          {!confirmDelete ? (
            <button type="button" onClick={() => setConfirmDelete(true)}
              className="spring mt-3 w-full py-1 text-sm font-bold text-[#d61c4e]"
              aria-label={tr("Borrar mi cuenta")}>
              
{tr("Borrar mi cuenta")}
</button>
          ) : (
            <div className="anim-rise mt-3 rounded-[22px] bg-[#ff375f]/10 p-4" role="alert">
              <label htmlFor="delete-word" className={labelCls}>
                {tr("Escribe {0} para confirmar", [tr(CONFIRM_WORDS.delete)])}</label>
              <input id="delete-word" className={`${inputCls} text-center font-extrabold tracking-[0.2em]`}
                autoComplete="off" autoCapitalize="characters"
                value={deleteWord} onChange={(e) => setDeleteWord(e.target.value)}
                placeholder={tr(CONFIRM_WORDS.delete)} />
              {googleOnly ? (
                <p className="mt-2 text-sm font-semibold">
                  {tr("Tu cuenta entra con Google y no tiene contraseña de MoneyFlow: con la palabra de arriba basta.")}</p>
              ) : (<>
              <label htmlFor="delete-password" className={`${labelCls} mt-3`}>{tr("Escribe tu contraseña para confirmar")}</label>
              <input id="delete-password" className={inputCls} type="password" autoComplete="current-password"
                value={deletePw} onChange={(e) => setDeletePw(e.target.value)} />
              </>)}
              {user.twoFactorEnabled && (
                <>
                  <label htmlFor="delete-totp" className={labelCls}>
                    
{tr("Código de tu app de códigos")}</label>
                  <input id="delete-totp" className={inputCls}
                    inputMode="numeric" autoComplete="one-time-code"
                    value={sensitiveTotp}
                    onChange={(e) => setSensitiveTotp(e.target.value)}
                    placeholder="123456" maxLength={20} />
                </>
              )}
              {deleteError && <p role="alert" className={errCls}>{deleteError}</p>}
              <div className="mt-3 flex gap-2">
                <button type="button" disabled={deleteBusy} onClick={() => void deleteAccount()}
                  className="spring flex-1 rounded-xl bg-[#d61c4e] py-2.5 font-bold text-white disabled:opacity-50"
                  aria-label={tr("Sí, borrar mi cuenta para siempre")}>
                  {deleteBusy ? tr("Borrando…") : tr("Sí, borrar para siempre")}
                </button>
                <button type="button" onClick={() => { setConfirmDelete(false); setDeletePw(""); setDeleteWord(""); setDeleteError(""); }}
                  className="spring flex-1 rounded-xl bg-[var(--surface)] py-2.5 font-bold">
                  
{tr("Mejor no")}
</button>
              </div>
            </div>
          )}
        </div>
      </section>
        </div>
      </details>

    </div>
  );
}
