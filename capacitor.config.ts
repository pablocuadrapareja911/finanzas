import type { CapacitorConfig } from "@capacitor/cli";

// MoneyFlow (antes Finanzas, renombrada en la 1.0.9): appId y
// esquema finanzas:// se quedan para que la OTA llegue sola a
// Pablo y Rocío sin instalar nada.
const config: CapacitorConfig = {
  appId: "com.finanzas.app",
  appName: "MoneyFlow",
  webDir: "www",
  plugins: {
    // Actualización automática del contenido web (OTA), modo manual:
    // la decisión vive en src/ota.ts y el paquete sale de la web
    // oficial de GitHub Pages. Sin cuenta ni servidor de Capgo:
    // autoUpdate apagado (nada de comprobaciones a plugin.capgo.app)
    // y estadísticas desactivadas. resetWhenUpdate: al instalar una
    // APK nueva manda el paquete que trae la APK, no uno OTA viejo.
    // Si un paquete nuevo no confirma que arranca en 10 s
    // (notifyAppReady en ota-native.tsx), el plugin vuelve solo al
    // anterior.
    CapacitorUpdater: {
      autoUpdate: false,
      statsUrl: "",
      resetWhenUpdate: true,
      appReadyTimeout: 10_000,
      autoDeleteFailed: true,
      autoDeletePrevious: true,
    },
  },
};

export default config;
