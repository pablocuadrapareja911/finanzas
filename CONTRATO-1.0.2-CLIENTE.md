# Contrato 1.0.2 del cliente (20 mejoras + Entrar con Google)

Cliente 1.0.2 (`package.json`), OTA sobre la carcasa nativa buena
1.0.1 (`ota.config.json`: `minNativeVersion 1.0.1`,
`requiresNativeUpdate false`; sin cambio nativo, sin APK nueva).
Servidor propio: `https://finanzas-server-axfi.onrender.com/actions`
(api.ts, build-client.mjs e index.html; la URL sin sufijo `-axfi`
es ajena y ya no aparece en el cliente).

## Acciones 1.0.2 que llama el cliente

- `createInvite {level: "editor"|"viewer", rotate}`: código de un
  solo uso (`rotate` anula el anterior sin gastar);
  `register`/`googleLogin` con `inviteCode` mete en el hogar de
  quien invitó con ese nivel. Código mal:
  «Ese código no vale o ha caducado». Si `createInvite` aún no
  existe, degrada al código de antes avisando de que el nivel y el
  un-solo-uso no se han podido fijar.
- `listEntries {query?, limit?, offset?}`: historial completo con
  buscador y `createdByName` («quién apuntó»). `editEntry
  {entryId, id, categoryId, amountCents, date, note}`,
  `redoEntry {entryId, id}`.
- `changeEmail {newEmail, email, password, currentPassword}` desde
  Cuenta, con confirmación. Si aún no existe, aviso claro.
- `restoreCategory {categoryId, id}`: recupera archivada con su
  presupuesto. `restoreBackup {backup, householdId, mode: "replace",
  confirmReplace: true}`: sustituye ESTE hogar (QA 1.0.2: sin
  `mode`/`confirmReplace` el servidor crearía un hogar nuevo y la
  pantalla promete sustituir este); si aún no existe, aviso de que
  no se ha tocado nada.
- Metas: importe libre sumar/restar (`updateGoal {addCents}` con
  signo), editar (`updateGoal {name, targetCents, deadline}`),
  borrar con confirmación, «conseguida» al llegar al objetivo.
- Ajustes por usuario: `updateUserSettings {visibleSections}` para
  las secciones visibles (solo para ti). Si aún no existe, se
  guarda como ajuste del hogar avisándolo. Moneda y ocio son del
  hogar; cambiar moneda no convierte importes (aviso + confirmación).
- Panel: se lee `householdName` (nombre del hogar en Inicio); si no
  viene, se saca de `listHouseholds`.
- Hoja: avisos al conectar/desconectar (otro hogar en
  `sheet.connectedElsewhere.householdName`, conexión a medias, y
  `connectSheet {moveSheet: true}` al moverla — QA 1.0.2: `replace`
  es sustituir la hoja de este hogar, no moverla de otro).

## Reglas de cliente (fin102.ts, tests fin102.test.ts)

- Validación antes de crear nada (apunte, categoría, meta, correo);
  errores en español con límite 100.000 €, nada de inglés/céntimos
  (los mensajes de fuera se traducen en api.ts/fin102.ts).
- Vista previa en grande («Vas a apuntar 1,50 €» para «1,500»),
  confirmación si ≥10.000 €, aviso de presupuesto y de fecha de
  otro año antes de guardar.
- «Solo mirar»: sin botón de exportar ni restaurar, y si la copia
  se bloquea NO se fabrica copia de reserva en el móvil. Nunca se
  dice «completa» si la copia salió incompleta.
- Bienvenida desde cero con plantilla sencilla, accesos rápidos
  (Comida, Salir a comer, Salario) y buscador de categorías.
- «Ahorrado» y metas explicados sin doble conteo; resumen de
  presupuestos en Inicio; categoría duplicada avisada y grupo que
  sigue al tipo; herencia del hogar y nivel recordado explicados;
  textos sin jerga de servidor.

## Entrar con Google (GIS)

- Botón real de Google Identity Services
  (`accounts.google.com/gsi/client`, `renderButton`, locale es)
  SOLO si se cumplen las tres cosas: `/health` del servidor propio
  dice `googleLogin: true` (QA 1.0.2: no hay acción `authConfig`;
  antes de entrar no hay sesión), hay client id web público (campo
  `googleClientId` de `/health` o constante de build
  `GOOGLE_CLIENT_ID` en build-client.mjs) y es web. Sin eso no se
  enseña ningún botón simulado.
- Al obtener el ID token: `googleLogin {idToken, inviteCode?}` y
  entra con la sesión normal; errores en español.
- Android/Capacitor: GIS web no funciona de forma fiable dentro de
  la carcasa (origen `capacitor://`), así que el botón va solo en
  web; en la APK se entra con correo. No se finge un flujo nativo.
- Configuración que falta para activarlo: crear el cliente OAuth
  web en Google Cloud (orígenes autorizados: la web de GitHub Pages
  y, si se prueba en local, localhost), poner ese client id público
  en el servidor (respuesta `googleLogin: true` + `googleClientId`)
  o compilar con `GOOGLE_CLIENT_ID=...`, y que el servidor verifique
  el ID token en `googleLogin`. El client id web es público, no un
  secreto; el secreto de cliente no va en el cliente.
