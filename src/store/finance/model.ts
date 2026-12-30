// Finance extension state: accounts (payment methods), transactions, recurring bills,
// savings goals and the monthly income target.
// NOTE: this file must stay free of path aliases and vue imports, it is shared with the /api functions.

export type AccountType = 'cash' | 'bank' | 'credit_card';

/** What the account is used for, e.g. Kotak = daily spending, Axis = emergency fund. */
export type AccountPurpose = 'daily_spending' | 'savings' | 'emergency_fund' | 'salary' | 'bills' | 'other';

export interface Account {
  id: string;
  name: string;
  type: AccountType;
  purpose: AccountPurpose;
  /** Balance before any tracked transaction (for credit cards: outstanding amount owed). */
  openingBalance: number;
  /** Credit cards only */
  creditLimit?: number;
  /** Credit cards only - day of month the bill is due (1-31) */
  dueDay?: number;
  archived?: boolean;
}

export type TransactionKind = 'expense' | 'income' | 'transfer';

export interface Transaction {
  id: string;
  kind: TransactionKind;
  /** ISO date yyyy-mm-dd */
  date: string;
  amount: number;
  accountId: string;
  /** transfer only - target account (e.g. Kotak -> Axis, or paying the credit card bill) */
  toAccountId?: string;
  /** budget line this transaction was booked onto (expense / income) */
  budgetId?: string;
  budgetName?: string;
  groupName?: string;
  note?: string;
}

export type BillFrequency = 'monthly' | 'yearly';
export type BillKind = 'subscription' | 'credit_card' | 'bill' | 'emi';

export interface Bill {
  id: string;
  name: string;
  kind: BillKind;
  amount: number;
  accountId: string;
  frequency: BillFrequency;
  /** day of month the amount is charged (1-31) */
  dueDay: number;
  /** yearly only, 0 = january */
  dueMonth?: number;
  active: boolean;
  note?: string;
}

export interface Goal {
  id: string;
  name: string;
  category: 'emergency_fund' | 'trip' | 'purchase' | 'investment' | 'other';
  target: number;
  /** amount already saved towards the goal */
  saved: number;
  /** optional account the money is parked in */
  accountId?: string;
  /** ISO date yyyy-mm-dd */
  deadline?: string;
  note?: string;
}

export interface FinanceState {
  version: 1;
  accounts: Account[];
  transactions: Transaction[];
  bills: Bill[];
  goals: Goal[];
  defaultExpenseAccountId?: string;
  defaultIncomeAccountId?: string;
  monthlyIncomeTarget: number;
  monthlySavingsTarget: number;
}

const rid = () =>
  globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export const createDefaultFinanceState = (): FinanceState => {
  const cash: Account = { id: rid(), name: 'Cash', type: 'cash', purpose: 'daily_spending', openingBalance: 0 };
  const bank1: Account = { id: rid(), name: 'Kotak', type: 'bank', purpose: 'daily_spending', openingBalance: 0 };
  const bank2: Account = { id: rid(), name: 'Axis', type: 'bank', purpose: 'emergency_fund', openingBalance: 0 };
  const card: Account = {
    id: rid(),
    name: 'Credit card',
    type: 'credit_card',
    purpose: 'bills',
    openingBalance: 0,
    dueDay: 5
  };

  return {
    version: 1,
    accounts: [cash, bank1, bank2, card],
    transactions: [],
    bills: [],
    goals: [],
    defaultExpenseAccountId: bank1.id,
    defaultIncomeAccountId: bank1.id,
    monthlyIncomeTarget: 0,
    monthlySavingsTarget: 0
  };
};

/** Fill in missing fields of persisted / partial state. */
export const normalizeFinanceState = (data?: Partial<FinanceState> | null): FinanceState => {
  if (!data || typeof data !== 'object' || !Array.isArray(data.accounts)) {
    return createDefaultFinanceState();
  }

  return {
    version: 1,
    accounts: data.accounts ?? [],
    transactions: data.transactions ?? [],
    bills: data.bills ?? [],
    goals: data.goals ?? [],
    defaultExpenseAccountId: data.defaultExpenseAccountId,
    defaultIncomeAccountId: data.defaultIncomeAccountId,
    monthlyIncomeTarget: data.monthlyIncomeTarget ?? 0,
    monthlySavingsTarget: data.monthlySavingsTarget ?? 0
  };
};

export const parseDate = (date: string) => {
  const [y, m, d] = date.split('-').map(Number);
  return { year: y, month: m - 1, day: d };
};

export const toIsoDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * Current balance per account.
 * Cash / bank: opening + income - expenses - outgoing transfers + incoming transfers.
 * Credit card: amount owed = opening + expenses - payments received (transfers into the card).
 */
export const computeAccountBalances = (state: FinanceState): Record<string, number> => {
  const balances: Record<string, number> = {};
  const types: Record<string, AccountType> = {};

  for (const acc of state.accounts) {
    balances[acc.id] = acc.openingBalance ?? 0;
    types[acc.id] = acc.type;
  }

  const apply = (id: string | undefined, delta: number) => {
    if (id && id in balances) {
      // credit cards track debt, so the sign is inverted
      balances[id] += types[id] === 'credit_card' ? -delta : delta;
    }
  };

  for (const tx of state.transactions) {
    if (tx.kind === 'income') apply(tx.accountId, tx.amount);
    else if (tx.kind === 'expense') apply(tx.accountId, -tx.amount);
    else if (tx.kind === 'transfer') {
      apply(tx.accountId, -tx.amount);
      apply(tx.toAccountId, tx.amount);
    }
  }

  return balances;
};

const daysInMonth = (year: number, month: number) => new Date(year, month + 1, 0).getDate();

/** Next date (>= from) on which a bill is charged. */
export const nextBillDate = (bill: Bill, from: Date = new Date()): Date => {
  const start = new Date(from.getFullYear(), from.getMonth(), from.getDate());

  for (let i = 0; i < 24; i++) {
    const y = start.getFullYear() + Math.floor((start.getMonth() + i) / 12);
    const m = (start.getMonth() + i) % 12;

    if (bill.frequency === 'yearly' && m !== (bill.dueMonth ?? 0)) continue;

    const date = new Date(y, m, Math.min(bill.dueDay, daysInMonth(y, m)));
    if (date >= start) return date;
  }

  return start;
};

export interface UpcomingBill {
  bill: Bill;
  date: string;
  daysLeft: number;
}

export const upcomingBills = (state: FinanceState, withinDays = 45, from: Date = new Date()): UpcomingBill[] => {
  const today = new Date(from.getFullYear(), from.getMonth(), from.getDate());

  return state.bills
    .filter((b) => b.active)
    .map((bill) => {
      const date = nextBillDate(bill, today);
      return { bill, date: toIsoDate(date), daysLeft: Math.round((date.getTime() - today.getTime()) / 86_400_000) };
    })
    .filter((v) => v.daysLeft <= withinDays)
    .sort((a, b) => a.daysLeft - b.daysLeft);
};

/** Monthly cost of all active recurring bills. */
export const monthlyRecurringCost = (state: FinanceState) =>
  state.bills.filter((b) => b.active).reduce((s, b) => s + (b.frequency === 'yearly' ? b.amount / 12 : b.amount), 0);

export const goalProgress = (goal: Goal, from: Date = new Date()) => {
  const remaining = Math.max(0, goal.target - goal.saved);
  const percent = goal.target > 0 ? Math.min(100, (goal.saved / goal.target) * 100) : 0;
  let monthsLeft: number | undefined;
  let perMonthNeeded: number | undefined;

  if (goal.deadline) {
    const d = parseDate(goal.deadline);
    monthsLeft = Math.max(1, (d.year - from.getFullYear()) * 12 + (d.month - from.getMonth()));
    perMonthNeeded = remaining / monthsLeft;
  }

  return { remaining, percent, monthsLeft, perMonthNeeded };
};
