# Contrato 1.0.1 del cliente (reconciliado con el servidor)

El servidor manda: ver `../CONTRATO-1.0.1.md`. El cliente 1.0.1 ya
habla los nombres/campos reales del servidor; los nombres que
esperaba al principio quedan solo como tolerancia si un servidor
viejo no conoce la acción nueva (se reintenta con el nombre viejo
solo tras `unknown_action`).

## Acciones que llama el cliente

- `setMemberLevel {householdId, userId, level:"editor"|"viewer"}`
  (tolerancia: `setMemberAccess`).
- `createNextYearSheet {year}` (tolerancia: `createSheetYearTab`).
- `assignCategorySheetRow {categoryId, inheritExistingMoney?}`: el
  servidor elige la fila «Otro» libre del mismo grupo/tipo; el
  cliente ya no pide número de fila ni lista de filas libres
  (`listUnassignedSheetRows` no hace falta y no se llama). Si la
  fila libre tiene dinero, error `no_free_sheet_row` con el importe
  en el mensaje: el cliente pide confirmación y reintenta con
  `inheritExistingMoney: true`.
- `createCategory` manda `inheritExistingMoney`. Sin herencia, si la
  fila «Otro» libre tenía dinero, el servidor crea la categoría solo
  en la app y lo avisa en `warning`; el cliente ofrece quedárselo y
  al confirmar llama a `assignCategorySheetRow` heredando. Al
  rechazar, la categoría queda solo en la app.
- `register` manda `inviteCode`. Sin invitación (y sin ser la
  primera cuenta ni correo verificable), el servidor responde
  `403 registration_invite_required` y el cliente lo explica.
- `connectSheet` acepta `replace`; `disconnectSheet` acepta
  `userId` opcional. `exportFinanzas` devuelve copia completa con
  `complete: true` y `years`.

## Campos que lee el cliente

- Panel: `level` (`editor`/`viewer`), `isOwner`, `ownerId` y
  `sheetError {code, message, year, canCreateYearTab,
  canDisconnect}` (aviso con botones sin bloquear el resto).
- Categorías: `archived` (se enseña atenuada como «archivada»,
  cuenta en totales, no se apunta en ella).
- Apuntes: `createdBy` (deshacer solo autor/dueño), `status`,
  `undoStatus`.
- Hogares/miembros: `level` propio y `members[].level`.
- `sheetStatus`: `pendingExpiresAt`, `connectedByUserId`,
  `canDisconnect`.
- Auth (`register`/`login`/`me`/`verifyEmailCode`/`resetPassword`):
  `sessionExpiresAt` absoluto (ms); el cliente capa la cookie espejo
  a esa fecha y no renueva en local.

## Notas de cliente

- Versión 1.0.1 en `package.json`; OTA sigue sobre carcasa nativa
  1.0.0 (`ota.config.json` minNativeVersion 1.0.0, sin APK nueva).
- «Solo mirar» esconde apuntar/deshacer/borrar/editar en la UI, pero
  el servidor rechaza igual esas acciones (la UI no es seguridad).
