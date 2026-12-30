// Contrato con el servidor de Finanzas (POST /actions {action, args}).
// 1.0.1 reconciliado con el servidor real (CONTRATO-1.0.1.md en la
// raíz, que manda): level editor/viewer, createdBy, archived y
// sheetError. Los nombres que el cliente esperaba al principio
// (accessLevel, authorId, deletedCategories…) quedan como tolerancia
// opcional para un servidor viejo, pero ya no se piden ni se llaman.
export type Currency = "EUR" | "USD" | "GBP" | "NOK";
export type FinKind = "income" | "income_x" | "expense" | "saving";
export type Tab = "inicio" | "meses" | "categorias" | "graficas" | "ajustes";
/** Nivel de un miembro del hogar (1.0.1). */
export type AccessLevel = "write" | "read";

export type Category = {
  id: number; name: string; kind: FinKind; group: string; color: string;
  icon: string; sheetRow: number | null; monthsCents: number[];
  annualCents: number; budgetCents: number | null;
  /** Servidor 1.0.1: archivada con histórico (sigue contando). */
  archived?: boolean;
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
  status?: string | null; undoStatus?: string | null;
  authorId?: number | string | null; userId?: number | string | null;
  createdById?: number | string | null; authorName?: string | null;
  canUndo?: boolean;
};
export type Goal = {
  id: number; name: string; color: string; icon: string;
  targetCents: number; savedCents: number; deadline: string | null;
};
export type FinSettings = {
  currency: Currency; leisurePct: number; visibleSections: Tab[];
};
export type SheetStatus = {
  configured: boolean; serviceEmail: string | null; connected: boolean;
  pending: boolean; year: number | null; mine: boolean;
  /** Servidor 1.0.1. */
  pendingExpiresAt?: number | null; connectedByUserId?: number | null;
  canDisconnect?: boolean;
  years?: number[]; availableYears?: number[];
  missingYear?: number | null; missingYearTab?: number | boolean | null;
  nextYear?: number | null;
};
/** Servidor 1.0.1: la hoja falla pero el panel sigue viniendo. */
export type SheetError = {
  code: string; message: string; year: number;
  canCreateYearTab: boolean; canDisconnect: boolean;
};
export type Dashboard = {
  mode: "local" | "sheet"; year: number; householdId: number;
  settings: FinSettings; categories: Category[]; months: MonthData[];
  summary: Summary; goals: Goal[]; entries: Entry[];
  sheet: SheetStatus; warnings: string[];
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
