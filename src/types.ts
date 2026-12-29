// Contrato con el servidor de Finanzas (POST /actions {action, args}).
export type Currency = "EUR" | "USD" | "GBP" | "NOK";
export type FinKind = "income" | "income_x" | "expense" | "saving";
export type Tab = "inicio" | "meses" | "categorias" | "graficas" | "ajustes";

export type Category = {
  id: number; name: string; kind: FinKind; group: string; color: string;
  icon: string; sheetRow: number | null; monthsCents: number[];
  annualCents: number; budgetCents: number | null;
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
};
export type Dashboard = {
  mode: "local" | "sheet"; year: number; householdId: number;
  settings: FinSettings; categories: Category[]; months: MonthData[];
  summary: Summary; goals: Goal[]; entries: Entry[];
  sheet: SheetStatus; warnings: string[];
};

export type User = {
  id: number | string; name: string; email: string;
  photoUrl: string | null; twoFactorEnabled?: boolean;
  emailVerified?: boolean; recoveryCodesLeft?: number | null;
};
export type HouseholdMember = {
  id: number | string; name: string; email: string;
  photoUrl: string | null; role: string | null; isMe: boolean;
};
export type Household = {
  id: number | string | null; name: string; members: HouseholdMember[];
  ownerId?: number | string | null; isOwner?: boolean; role?: string | null;
};
export type AuthResult = { sessionToken: string | null; user: User | null };
