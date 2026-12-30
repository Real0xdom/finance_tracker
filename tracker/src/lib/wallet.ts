import type { Account, AccountPurpose, AccountType, Bill, BillKind, Goal, GoalCategory, Kind } from './types';

export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  cash: 'Cash',
  bank: 'Bank',
  credit_card: 'Credit card'
};

export const ACCOUNT_PURPOSE_LABELS: Record<AccountPurpose, string> = {
  daily_spending: 'Daily spend',
  emergency_fund: 'Emergency fund',
  savings: 'Savings',
  salary: 'Salary account',
  bills: 'Bills & cards',
  other: 'Other'
};

export const BILL_KIND_LABELS: Record<BillKind, string> = {
  subscription: 'Subscription',
  credit_card: 'Credit card bill',
  bill: 'Bill',
  emi: 'EMI / Loan'
};

export const GOAL_CATEGORY_LABELS: Record<GoalCategory, string> = {
  emergency_fund: 'Emergency fund',
  trip: 'Trip',
  purchase: 'Buy something',
  investment: 'Investment',
  other: 'Other'
};

export interface BalanceTx {
  kind: Kind;
  amount: number;
  account_id?: string | null;
  to_account_id?: string | null;
}

/**
 * Current balance per account.
 * Cash / bank: opening + income + repayment - expense - investment - lending - outgoing transfer + incoming transfer.
 * Credit card: amount owed = opening + expense/investment/lending/outgoing transfer - incoming transfer/repayment/income.
 */
export const computeAccountBalances = (accounts: Account[], txs: BalanceTx[]): Record<string, number> => {
  const balances: Record<string, number> = {};
  const types: Record<string, AccountType> = {};

  for (const a of accounts) {
    balances[a.id] = Number(a.opening_balance) || 0;
    types[a.id] = a.type;
  }

  const apply = (id: string | null | undefined, delta: number) => {
    if (!id || !(id in balances)) return;
    // Credit cards track debt owed, so spending increases balance and payment decreases it
    balances[id] += types[id] === 'credit_card' ? -delta : delta;
  };

  for (const tx of txs) {
    const amt = Number(tx.amount) || 0;
    if (tx.kind === 'income' || tx.kind === 'repayment') {
      apply(tx.account_id, amt);
    } else if (tx.kind === 'expense' || tx.kind === 'investment' || tx.kind === 'lending') {
      apply(tx.account_id, -amt);
    } else if (tx.kind === 'transfer') {
      apply(tx.account_id, -amt);
      apply(tx.to_account_id, amt);
    }
  }

  return balances;
};

const daysInMonth = (year: number, month: number) => new Date(year, month + 1, 0).getDate();

export const toIsoDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Next date (>= from) on which a bill is charged. */
export const nextBillDate = (bill: Bill, from: Date = new Date()): Date => {
  const start = new Date(from.getFullYear(), from.getMonth(), from.getDate());

  for (let i = 0; i < 24; i++) {
    const y = start.getFullYear() + Math.floor((start.getMonth() + i) / 12);
    const m = (start.getMonth() + i) % 12;

    if (bill.frequency === 'yearly' && m !== (bill.due_month ?? 0)) continue;

    const date = new Date(y, m, Math.min(bill.due_day, daysInMonth(y, m)));
    if (date >= start) return date;
  }

  return start;
};

export interface UpcomingBill {
  bill: Bill;
  date: string;
  daysLeft: number;
}

export const upcomingBills = (bills: Bill[], withinDays = 45, from: Date = new Date()): UpcomingBill[] => {
  const today = new Date(from.getFullYear(), from.getMonth(), from.getDate());

  return bills
    .filter((b) => b.active)
    .map((bill) => {
      const date = nextBillDate(bill, today);
      return {
        bill,
        date: toIsoDate(date),
        daysLeft: Math.round((date.getTime() - today.getTime()) / 86_400_000)
      };
    })
    .filter((v) => v.daysLeft <= withinDays)
    .sort((a, b) => a.daysLeft - b.daysLeft);
};

export const monthlyBillTotal = (bills: Bill[]) =>
  bills.filter((b) => b.active).reduce((s, b) => s + (b.frequency === 'yearly' ? b.amount / 12 : b.amount), 0);

export const goalProgress = (goal: Goal, from: Date = new Date()) => {
  const remaining = Math.max(0, goal.target - goal.saved);
  const percent = goal.target > 0 ? Math.min(100, (goal.saved / goal.target) * 100) : 0;
  let monthsLeft: number | undefined;
  let perMonthNeeded: number | undefined;

  if (goal.deadline) {
    const [y, m] = goal.deadline.split('-').map(Number);
    monthsLeft = Math.max(1, (y - from.getFullYear()) * 12 + (m - 1 - from.getMonth()));
    perMonthNeeded = remaining / monthsLeft;
  }

  return { remaining, percent, monthsLeft, perMonthNeeded };
};
