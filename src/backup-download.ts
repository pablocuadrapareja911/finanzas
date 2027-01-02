// Entrega del archivo de copia de seguridad (A3).
//
// En la APK un enlace <a download> no guarda nada (el WebView lo
// ignora) y antes se decía «descargada» igualmente: la copia se
// perdía en silencio. Ahora en nativo se escribe el archivo con
// Filesystem (carpeta de caché) y se abre el menú de compartir
// con Share para que la persona elija dónde guardarlo; solo si
// eso termina bien se da por guardada. En web se descarga con un
// enlace temporal y la URL se revoca con retardo (revocarla al
// instante puede cancelar la descarga en algunos navegadores).
// Los plugins ya van en la carcasa nativa; se cargan bajo demanda
// para no pesar en el arranque web.

export interface BackupDeliveryDeps {
  isNative: () => Promise<boolean>;
  writeNativeFile: (filename: string, text: string) => Promise<string>;
  shareNativeFile: (uri: string, filename: string) => Promise<void>;
  downloadWebFile: (filename: string, text: string) => void;
}

/** Retardo antes de revocar la URL temporal en web. */
export const WEB_REVOKE_DELAY_MS = 30_000;

const defaultDeps: BackupDeliveryDeps = {
  isNative: async () => {
    try {
      const { Capacitor } = await import("@capacitor/core");
      return Capacitor.isNativePlatform();
    } catch {
      return false;
    }
  },
  writeNativeFile: async (filename, text) => {
    const { Directory, Encoding, Filesystem } =
      await import("@capacitor/filesystem");
    const written = await Filesystem.writeFile({
      path: filename, data: text,
      directory: Directory.Cache, encoding: Encoding.UTF8,
    });
    if (!written.uri) throw new Error("sin uri");
    return written.uri;
  },
  shareNativeFile: async (uri, filename) => {
    const { Share } = await import("@capacitor/share");
    await Share.share({ title: filename, url: uri, dialogTitle: filename });
  },
  downloadWebFile: (filename, text) => {
    const blob = new Blob([text], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), WEB_REVOKE_DELAY_MS);
  },
};

/**
 * Guarda la copia de verdad o lanza: quien llama solo enseña el
 * éxito cuando esta promesa se resuelve. Si la persona cancela el
 * menú de compartir, Share rechaza y aquí también se rechaza.
 */
export async function saveBackupFile(
  filename: string, text: string,
  deps: BackupDeliveryDeps = defaultDeps,
): Promise<void> {
  if (await deps.isNative()) {
    const uri = await deps.writeNativeFile(filename, text);
    await deps.shareNativeFile(uri, filename);
    return;
  }
  deps.downloadWebFile(filename, text);
}
