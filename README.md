# MoneyFlow — cliente

React 19 + TypeScript + Tailwind 4, build propio con Bun
(`build-client.mjs` → `www/`, ES2019 para WebViews viejos), Capacitor 7
(`com.finanzas.app`, esquema `finanzas://`), carcasa nativa congelada
desde la APK 1.0.0 con los mismos 22 plugins que Suscripciones y OTA
desde GitHub Pages (`ota.json` + zip con SHA-256, vuelta atrás sola si
no arranca). Arranque instantáneo con la última copia del panel.

- Web prevista: https://pablocuadrapareja911.github.io/finanzas/
- Servidor previsto: https://finanzas-server-axfi.onrender.com/actions
  (incrustado al compilar; el build falla si no es el de producción
  salvo `ALLOW_NONPROD_SERVER=1` para pruebas locales).

```bash
bun install
bun run test
bun x tsc --noEmit -p tsconfig.json
node scripts/check-native-shell.mjs
bun ./build-client.mjs        # genera www/
node scripts/make-ota.mjs www /tmp/ota-out
python3 scripts/generate-logo.py   # regenera iconos
```

Publicar: subir versión en `package.json`, reconstruir `www/`,
commit de `src/` + `www/` y push a `main` del repo `finanzas`
(workflow `build-apk.yml`: chequeos, APK, Pages+OTA y Release).
La APK se firma con un keystore propio de MoneyFlow (ver INFORME.md);
sin los secretos en GitHub, web+OTA salen igual y la APK firmada se
adjunta a mano, como la 1.0.4 de Suscripciones.

## 1.0.2

20 mejoras de simulación de usuarios + «Entrar con Google» (GIS,
solo web y solo si está activado de verdad). Contrato, degradaciones
y configuración de Google que falta: `CONTRATO-1.0.2-CLIENTE.md`.
OTA sobre la carcasa 1.0.1, sin APK nueva.
