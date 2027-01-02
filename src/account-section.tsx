// Sección «Cuenta» dentro de Ajustes (perfil, miembros del hogar,
// código de invitación para compartir con Rocío, unirse con un
// código, seguridad…). Se carga solo al abrir Ajustes: no pesa en
// el arranque (ver auth.tsx).

import { useCallback, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError, api, SERVER_ORIGIN, callAction } from "./api";
import {
  CONFIRM_WORDS, confirmWordMatches,
  friendlyErrorMessage, heirCandidate, INVALID_INVITE_MESSAGE,
  inviteExplanation, inviteLevelLabel, leaveOwnerWarning,
  REMEMBERED_LEVEL_EXPLANATION,
} from "./fin102";
import type {
  AccessLevel, Household, HouseholdMember, User,
} from "./types";
import {
  HOUSEHOLD_CHANGED_EVENT, ownerKeyFor, writeActiveHouseholdId,
} from "./startup-cache";
import { accessLevelLabel, normalizeAccessLevel } from "./fin101";
import { localeTag, tr, useLang } from "./i18n";
import {
  clearPendingJoinCode, isRecord, pendingJoinCode, readOneHousehold,
  readUser, str, useAuth, type PhotoPick,
} from "./auth";
import {
  Avatar, copyText, errText, inputCls, labelCls, PhotoPicker,
} from "./auth-ui";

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
  const [devicePw, setDevicePw] = useState("");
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
      // Solo enlaces otpauth:// de la app de códigos.
      setTotpUrl(url && url.startsWith("otpauth://") ? url : "");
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
        {!googleOnly && (
          <div className="mt-4">
            <label htmlFor="device-code-password" className={labelCls}>
              {tr("Tu contraseña para crear el código")}</label>
            <input id="device-code-password" className={inputCls}
              type="password" autoComplete="current-password"
              value={devicePw}
              onChange={(e) => setDevicePw(e.target.value)} />
            <p className="mt-1 text-sm text-[var(--dim)]">
              {tr("Te la pedimos aquí para que nadie cree un código con tu sesión abierta. En el otro dispositivo solo escribes el código.")}</p>
          </div>
        )}
        {deviceError && <p role="alert" className={errCls}>{deviceError}</p>}
        <button type="button" disabled={deviceBusy}
          onClick={async () => {
            // El servidor exige args.password si la cuenta tiene
            // contraseña; sin ella (solo Google) no se manda.
            if (!googleOnly && !devicePw) {
              setDeviceError(tr("Escribe tu contraseña para crear el código."));
              return;
            }
            setDeviceBusy(true); setDeviceError("");
            try {
              const res = await callAction<unknown>(
                "createDeviceLoginCode",
                googleOnly ? {} : { password: devicePw });
              const created = isRecord(res) ? str(res.code) : null;
              if (!created) throw new Error(tr("No se ha podido crear el código. Vuelve a intentarlo."));
              setDeviceCode(created);
              setDevicePw("");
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
                  {totpUrl.startsWith("otpauth://") && (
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
