// Piezas compartidas por la pantalla de acceso y la sección
// «Cuenta»: mensajes de error, foto de perfil y copiar texto.
// Solo se carga con esas pantallas (ver auth.tsx).

import { useRef, useState } from "react";
import { fileToBase64 } from "./api";
import type { PhotoPick } from "./auth";
import { tr, trServer, useLang } from "./i18n";

export const inputCls = "w-full rounded-2xl bg-[var(--surface-2)] px-4 py-3.5 text-base outline-none focus:ring-2 focus:ring-[var(--accent)]";
export const labelCls = "mb-1.5 block text-sm font-bold";

export const errText = (e: unknown, fallback: string) =>
  e instanceof Error && e.message ? trServer(e.message) : fallback;

// ---------- Foto de perfil: se reduce antes de subirla ----------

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

export function PhotoPicker({ name, photoUrl, onPick, label, optional = true }: {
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

export async function copyText(text: string): Promise<boolean> {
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
