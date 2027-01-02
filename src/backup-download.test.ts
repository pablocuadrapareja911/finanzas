import { describe, expect, test } from "bun:test";
import { saveBackupFile, type BackupDeliveryDeps } from "./backup-download";

const deps = (over: Partial<BackupDeliveryDeps>): BackupDeliveryDeps => ({
  isNative: async () => false,
  writeNativeFile: async () => "file:///cache/copia.json",
  shareNativeFile: async () => {},
  downloadWebFile: () => {},
  ...over,
});

describe("A3: descargar la copia en la APK y en web", () => {
  test("nativo: escribe con Filesystem y comparte con Share, en ese orden", async () => {
    const calls: string[] = [];
    await saveBackupFile("moneyflow-copia.json", "{}", deps({
      isNative: async () => true,
      writeNativeFile: async (name, text) => {
        calls.push(`write:${name}:${text}`);
        return "file:///cache/moneyflow-copia.json";
      },
      shareNativeFile: async (uri, name) => {
        calls.push(`share:${uri}:${name}`);
      },
      downloadWebFile: () => { calls.push("web"); },
    }));
    expect(calls).toEqual([
      "write:moneyflow-copia.json:{}",
      "share:file:///cache/moneyflow-copia.json:moneyflow-copia.json",
    ]);
  });
  test("nativo: si compartir se cancela o falla, no hay éxito", async () => {
    await expect(saveBackupFile("c.json", "{}", deps({
      isNative: async () => true,
      shareNativeFile: async () => { throw new Error("Share canceled"); },
    }))).rejects.toThrow();
    await expect(saveBackupFile("c.json", "{}", deps({
      isNative: async () => true,
      writeNativeFile: async () => { throw new Error("sin espacio"); },
    }))).rejects.toThrow();
  });
  test("web: descarga por enlace, sin tocar los plugins", async () => {
    const calls: string[] = [];
    await saveBackupFile("c.json", "{}", deps({
      downloadWebFile: (name) => { calls.push(`web:${name}`); },
      writeNativeFile: async () => { calls.push("write"); return ""; },
    }));
    expect(calls).toEqual(["web:c.json"]);
  });
});
