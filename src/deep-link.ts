// Enlaces profundos de la carcasa nativa (congelada en la 1.0.4):
// la APK acepta finanzas://… y enlaces https de la web oficial,
// y el código de invitación al hogar llega igual que por la web
// (?join=CODIGO). La parte nativa solo entrega la URL; qué hacer con
// ella es código web y puede cambiar por OTA sin tocar la APK.

export const PENDING_JOIN_KEY = "finanzas-pending-join-code";

/**
 * Saca el código de invitación de una URL de enlace profundo:
 *   finanzas://join/CODIGO
 *   finanzas://abrir?join=CODIGO
 *   https://pablocuadrapareja911.github.io/finanzas/?join=CODIGO
 * Cualquier otra cosa: null.
 */
export const joinCodeFromDeepLink = (rawUrl: string): string | null => {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  const isAppScheme = url.protocol === "finanzas:";
  const isOfficialWeb =
    url.protocol === "https:" &&
    url.hostname === "pablocuadrapareja911.github.io" &&
    url.pathname.startsWith("/finanzas");
  if (!isAppScheme && !isOfficialWeb) return null;

  const fromQuery = url.searchParams.get("join");
  if (fromQuery?.trim()) return fromQuery.trim().toUpperCase();

  if (isAppScheme && url.hostname === "join") {
    const code = url.pathname.replace(/^\/+/, "").split("/")[0] ?? "";
    if (code.trim()) return code.trim().toUpperCase();
  }
  return null;
};

// 1.0.3: vuelta a la APK tras Entrar con Google en el navegador del
// sistema: finanzas://google-auth?code=…&state=… El código es de un
// solo uso y solo vale con el verificador guardado en la app.
export const GOOGLE_APP_PENDING_KEY = "finanzas-google-app-pending";
export const GOOGLE_APP_RETURN_KEY = "finanzas-google-app-return";

export const googleAuthFromDeepLink = (
  rawUrl: string,
): { code: string; state: string } | null => {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "finanzas:" || url.hostname !== "google-auth") {
    return null;
  }
  const code = url.searchParams.get("code")?.trim() ?? "";
  const state = url.searchParams.get("state")?.trim() ?? "";
  if (code.length < 20 || !state) return null;
  return { code, state };
};
