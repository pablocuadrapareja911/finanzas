// Contrato con el servidor de Finanzas (POST /actions {action, args}).
// 1.0.1 reconciliado con el servidor real (CONTRATO-1.0.1.md en la
// raíz, que manda): level editor/viewer, createdBy, archived y
// sheetError. Los nombres que el cliente esperaba al principio
// (accessLevel, authorId, deletedCategories…) quedan como tolerancia
// opcional para un servidor viejo, pero ya no se piden ni se llaman.
export type Currency = "EUR" | "USD" | "GBP" | "NOK";
export type FinKind = "income" | "income_x" | "expense" | "saving";
/** Cómo cuenta una categoría: suma, resta o no cuenta (1.0.16). */
export type CountMode = "add" | "subtract" | "ignore";
export type Tab = "inicio" | "meses" | "categorias" | "graficas" | "ajustes";
/** Nivel de un miembro del hogar (1.0.1). */
export type AccessLevel = "write" | "read";

export type Category = {
  id: number; name: string; kind: FinKind; group: string; color: string;
  icon: string; sheetRow: number | null; monthsCents: number[];
  annualCents: number; budgetCents: number | null;
  /** 1.0.6: está en la hoja conectada aunque no tenga fila escribible. */
  inSheet?: boolean;
  /** Servidor 1.0.1: archivada con histórico (sigue contando). */
  archived?: boolean;
  countMode?: CountMode;
  /** 1.0.24: meses con celda segura en la hoja de Google. */
  writableMonths?: boolean[];
  deleted?: boolean;
  inheritedCents?: number | null;
};
export type MonthData = {
  month: number; incomeCents: number; incomeXCents: number;
  savingCents: number; expenseCents: number; leisureCents: number;
  balanceCents: number;
};
export type Summary = {
  incomeCents: number; incomeXCents: number; investmentsCents: number;
  expenseCents: number; savingsCents: number; leisureBudgetCents: number;
  leisureSpentCents: number; leisureBalanceCents: number;
};
export type Entry = {
  id: number; categoryId: number | null; kind: string; amountCents: number;
  date: string; note: string; source: string; sheetCell: string | null;
  beforeCents: number | null; afterCents: number | null; undone: boolean;
  createdAt: number; categoryName?: string; categoryColor?: string;
  categoryIcon?: string; categoryGroup?: string;
  /** Servidor 1.0.1: autor del apunte (deshacer solo autor/dueño). */
  createdBy?: number | string | null;
  /** Servidor 1.0.2: quién apuntó, para enseñarlo en el historial. */
  createdByName?: string | null;
  status?: string | null; undoStatus?: string | null;
  authorId?: number | string | null; userId?: number | string | null;
  createdById?: number | string | null; authorName?: string | null;
  canUndo?: boolean;
};
export type Goal = {
  id: number; name: string; color: string; icon: string;
  targetCents: number; savedCents: number; deadline: string | null;
  achieved?: boolean; completed?: boolean;
};
export type FinSettings = {
  currency: Currency; leisurePct: number; visibleSections: Tab[];
  /** 1.0.14: última vez que se hicieron las cuentas (ms) o null. */
  lastAccountsAt?: number | null;
  /** 1.0.2: "user" si la personalización es por persona. */
  scope?: "user" | "household" | string | null;
};
export type SheetStatus = {
  configured: boolean; serviceEmail: string | null; connected: boolean;
  pending: boolean; year: number | null; mine: boolean;
  /** Servidor 1.0.1. */
  pendingExpiresAt?: number | null; connectedByUserId?: number | null;
  canDisconnect?: boolean;
  /** 1.0.2: esa hoja estaba en otro hogar / conexión a medias. */
  otherHouseholdName?: string | null;
  previousHouseholdName?: string | null;
  /** Servidor 1.0.2: tu hoja conectada en otro de tus hogares. */
  connectedElsewhere?: { householdId: number;
    householdName: string } | null;
  pendingCancelled?: boolean;
  years?: number[]; availableYears?: number[];
  missingYear?: number | null; missingYearTab?: number | boolean | null;
  nextYear?: number | null;
  /** Decisión 2: primera hoja en hogar compartido, aprobación del dueño. */
  pendingOwnerApproval?: boolean; needsOwnerApproval?: boolean;
  canApproveSheet?: boolean; canRejectSheet?: boolean;
  canCancelOwnSheetRequest?: boolean;
  sheetApprovalRequests?: Array<{ requesterUserId: number;
    requesterName: string; status: string; codeVerified: boolean;
    mine: boolean; canApprove: boolean; canReject: boolean }>;
};
/** Servidor 1.0.5: cómo se ha interpretado la estructura de la hoja. */
export type SheetInterpretation = {
  layout: string; confidence: "high" | "medium" | "low";
  needsConfirmation: boolean; canConfirm: boolean; readOnly: boolean;
  writable?: boolean;
  signature: string; tabTitle: string; year: number;
  understood: string[]; questions: string[]; confirmed?: boolean;
};
/** Servidor 1.0.1: la hoja falla pero el panel sigue viniendo. */
export type SheetError = {
  code: string; message: string; year: number;
  canCreateYearTab: boolean; canDisconnect: boolean;
};
/** 1.0.24: selector de categorías de «+ Apuntar» a tu gusto. */
export type PickerPrefs = {
  layout: "grid" | "list" | "horizontal";
  sections: Array<{ id: string; title: string; categoryIds: number[] }>;
  hidden: number[]; favorites: number[];
};
export type Dashboard = {
  pickerPrefs?: PickerPrefs;
  mode: "local" | "sheet"; year: number; householdId: number;
  /** 1.0.2: nombre del hogar visible en Inicio. */
  householdName?: string | null; name?: string | null;
  settings: FinSettings; categories: Category[]; months: MonthData[];
  summary: Summary; goals: Goal[]; entries: Entry[];
  sheet: SheetStatus; warnings: string[];
  sheetInterpretation?: SheetInterpretation | null;
  sheetError?: SheetError | null;
  /** Servidor 1.0.1: mi nivel en este hogar. */
  level?: "editor" | "viewer" | string | null;
  myRole?: string | null; myAccessLevel?: AccessLevel | string | null;
  canWrite?: boolean; isOwner?: boolean; ownerId?: number | string | null;
  deletedCategories?: Category[];
  availableYears?: number[];
  missingYearTab?: number | boolean | null;
};

export type User = {
  id: number | string; name: string; email: string;
  photoUrl: string | null; twoFactorEnabled?: boolean;
  emailVerified?: boolean; recoveryCodesLeft?: number | null;
  /** false = cuenta solo-Google, sin contraseña de MoneyFlow:
   *  las confirmaciones sensibles piden palabra, no contraseña. */
  hasPassword?: boolean; googleOnly?: boolean;
};
export type HouseholdMember = {
  id: number | string; name: string; email: string;
  photoUrl: string | null; role: string | null; isMe: boolean;
  /** Servidor 1.0.1: "editor" (puede apuntar) / "viewer" (solo mirar). */
  level?: "editor" | "viewer" | string | null;
  accessLevel?: AccessLevel | string | null; canWrite?: boolean;
  isOwner?: boolean;
};
export type Household = {
  id: number | string | null; name: string; members: HouseholdMember[];
  ownerId?: number | string | null; isOwner?: boolean; role?: string | null;
  /** Servidor 1.0.1: mi nivel en este hogar. */
  level?: "editor" | "viewer" | string | null;
  myAccessLevel?: AccessLevel | string | null; canWrite?: boolean;
};
export type AuthResult = {
  sessionToken: string | null; user: User | null;
  sessionExpiresAt?: number | string | null;
  expiresAt?: number | string | null;
};
