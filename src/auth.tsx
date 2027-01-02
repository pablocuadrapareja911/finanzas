// Cuenta y hogar compartido: núcleo de sesión (siempre cargado).
//
// Aquí vive solo lo que el arranque necesita: contexto de sesión,
// AuthProvider y las pantallas de «abriendo» / «sin conexión». La
// pantalla de acceso (auth-screen.tsx) y la sección «Cuenta» de
// Ajustes (account-section.tsx) se cargan aparte, solo cuando se
// ven: quien ya tiene sesión no paga su peso al abrir, y quien no
// la tiene no paga el de la app entera (velocidad, 2027-01-02).
//
// Acciones del servidor que usa el núcleo: register,
// verifyEmailCode, login, logout, me, googleLogin… (el resto, en
// auth-screen.tsx y account-section.tsx). Si alguna todavía no
// existe en el servidor, se enseña un mensaje claro y la app no se
// rompe (ver api.ts).

import {
  createContext, useCallback, useContext, useEffect, useState,
  type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  ApiError, SESSION_EXPIRED_EVENT,
  callAction, getSessionToken, requestPersistentStorage,
  setSessionToken,
} from "./api";
import { googleLoginArgs, readSessionExpiry } from "./api-helpers";
import type { Household, HouseholdMember, User } from "./types";
import {
  clearStartupSnapshots, initialAuthStatus,
} from "./startup-cache";
import { tr, useLang } from "./i18n";

// ---------- Lectura flexible de respuestas del servidor ----------
// El servidor es nuevo: aceptamos las formas razonables de respuesta
// ({user}, {me}, el usuario suelto, {sessionToken} o {token}…) para
// que un detalle de forma no deje a nadie fuera.

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
export const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

export function readUser(v: unknown): User | null {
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

export function readToken(v: unknown): string | null {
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

export function readOneHousehold(house: Record<string, unknown>, me: User | null): Household {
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

/** Foto de perfil ya reducida, lista para subir (auth-ui.tsx). */
export type PhotoPick = { base64: string; mimeType: string; preview: string };

// ---------- Contexto de sesión ----------

export type AuthState = {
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
