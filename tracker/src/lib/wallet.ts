import type { Account, AccountPurpose, AccountType, Bill, BillKind, Goal, GoalCategory, Kind, Tx } from './types';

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

export const toIsoDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Accounts whose money is "set aside": money moved in here counts as saving, not spending. */
export const isSavingsAccount = (a?: Pick<Account, 'purpose'> | null) =>
  !!a && (a.purpose === 'emergency_fund' || a.purpose === 'savings');

/**
 * The day an account started being tracked. The opening balance describes the account on this
 * day, so entries dated BEFORE it (e.g. an old investment entered today, dated last November)
 * must not change the balance -- the opening balance already includes their effect.
 */
export const accountAsOf = (a: Pick<Account, 'created_at'>): string =>
  a.created_at ? toIsoDate(new Date(a.created_at)) : '';

export interface BalanceTx {
  kind: Kind;
  amount: number;
  fee?: number;
  occurred_on?: string;
  account_id?: string | null;
  to_account_id?: string | null;
  goal_id?: string | null;
}

/**
 * Current balance per account.
 *   cash / bank:  opening
 *                 + income, repayments, withdrawals (amount - charges), incoming transfers
 *                 - expenses, investments, lendings, outgoing transfers
 *   credit card:  the amount OWED -- spending raises it, payments (transfers in) lower it.
 * Entries dated before the account was set up are ignored (see accountAsOf).
 */
export const computeAccountBalances = (accounts: Account[], txs: BalanceTx[]): Record<string, number> => {
  const balances: Record<string, number> = {};
  const types: Record<string, AccountType> = {};
  const since: Record<string, string> = {};

  for (const a of accounts) {
    balances[a.id] = Number(a.opening_balance) || 0;
    types[a.id] = a.type;
    since[a.id] = accountAsOf(a);
  }

  const apply = (id: string | null | undefined, date: string | undefined, delta: number) => {
    if (!id || !(id in balances)) return;
    if (date && since[id] && date < since[id]) return;
    // credit cards track debt owed, so the sign flips
    balances[id] += types[id] === 'credit_card' ? -delta : delta;
  };

  for (const tx of txs) {
    const amt = Number(tx.amount) || 0;
    const fee = Number(tx.fee) || 0;

    switch (tx.kind) {
      case 'income':
      case 'repayment':
      case 'borrowing':
        apply(tx.account_id, tx.occurred_on, amt);
        break;
      case 'withdrawal':
        apply(tx.account_id, tx.occurred_on, amt - fee);
        break;
      case 'expense':
      case 'investment':
      case 'lending':
      case 'borrow_repayment':
        apply(tx.account_id, tx.occurred_on, -amt);
        break;
      case 'transfer':
        apply(tx.account_id, tx.occurred_on, -amt);
        apply(tx.to_account_id, tx.occurred_on, amt);
        break;
    }
  }

  return balances;
};

/** Investment money linked to goals: contributions add, withdrawals subtract. */
export const goalContributionTotals = (txs: BalanceTx[]): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const t of txs) {
    if (!t.goal_id) continue;
    const amt = Number(t.amount) || 0;
    if (t.kind === 'investment' || t.kind === 'transfer') out[t.goal_id] = (out[t.goal_id] ?? 0) + amt;
    else if (t.kind === 'withdrawal') out[t.goal_id] = (out[t.goal_id] ?? 0) - amt;
  }
  return out;
};

export interface FundRow {
  id: string;
  name: string;
  invested: number;
  withdrawn: number;
  fees: number;
  /** cost basis still in the market: invested - withdrawn (never below 0) */
  holding: number;
  entries: number;
}

export interface StockHolding {
  symbol: string;
  name: string;
  categoryId: string | null;
  /** net shares / units currently held (bought - sold, never below 0) */
  units: number;
  boughtUnits: number;
  invested: number;
  withdrawn: number;
  fees: number;
  /** average-cost basis of remaining shares (or invested - withdrawn when units are not recorded) */
  costBasis: number;
  avgBuyPrice: number;
  entries: number;
}

export interface Portfolio {
  invested: number;
  withdrawn: number;
  fees: number;
  /** what you actually got into your accounts: withdrawn - fees */
  received: number;
  holding: number;
  funds: FundRow[];
  /** stock / ETF holdings grouped by ticker symbol */
  holdings: StockHolding[];
}

/** All-time investment position, per fund (category), per stock ticker, and in total. */
export const buildPortfolio = (txs: Tx[], nameOf: (id: string | null) => string): Portfolio => {
  const map = new Map<string, FundRow>();
  const stockMap = new Map<
    string,
    {
      symbol: string;
      name: string;
      categoryId: string | null;
      boughtUnits: number;
      soldUnits: number;
      invested: number;
      withdrawn: number;
      fees: number;
      entries: number;
    }
  >();

  for (const t of txs) {
    if (t.kind !== 'investment' && t.kind !== 'withdrawal') continue;
    const id = t.category_id ?? 'none';
    const row =
      map.get(id) ??
      ({ id, name: nameOf(t.category_id), invested: 0, withdrawn: 0, fees: 0, holding: 0, entries: 0 } as FundRow);

    if (t.kind === 'investment') row.invested += Number(t.amount) || 0;
    else {
      row.withdrawn += Number(t.amount) || 0;
      row.fees += Number(t.fee) || 0;
    }
    row.entries += 1;
    map.set(id, row);

    const sym = t.symbol?.trim().toUpperCase();
    if (sym) {
      const s =
        stockMap.get(sym) ?? {
          symbol: sym,
          name: t.note?.trim() || nameOf(t.category_id) || sym,
          categoryId: t.category_id,
          boughtUnits: 0,
          soldUnits: 0,
          invested: 0,
          withdrawn: 0,
          fees: 0,
          entries: 0
        };
      const u = Number(t.units ?? 0) || 0;
      if (t.kind === 'investment') {
        s.invested += Number(t.amount) || 0;
        s.boughtUnits += u;
      } else {
        s.withdrawn += Number(t.amount) || 0;
        s.fees += Number(t.fee) || 0;
        s.soldUnits += u;
      }
      s.entries += 1;
      stockMap.set(sym, s);
    }
  }

  const funds = [...map.values()]
    .map((f) => ({ ...f, holding: Math.max(0, f.invested - f.withdrawn) }))
    .sort((a, b) => b.holding - a.holding || b.invested - a.invested);

  const holdings: StockHolding[] = [...stockMap.values()]
    .map((s) => {
      const units = Math.max(0, Math.round((s.boughtUnits - s.soldUnits) * 10000) / 10000);
      const avgBuyPrice = s.boughtUnits > 0 ? s.invested / s.boughtUnits : 0;
      const costBasis =
        s.boughtUnits > 0 ? Math.max(0, units * avgBuyPrice) : Math.max(0, s.invested - s.withdrawn);
      return {
        symbol: s.symbol,
        name: s.name,
        categoryId: s.categoryId,
        units,
        boughtUnits: s.boughtUnits,
        invested: s.invested,
        withdrawn: s.withdrawn,
        fees: s.fees,
        costBasis,
        avgBuyPrice,
        entries: s.entries
      };
    })
    .filter((h) => h.units > 0 || h.costBasis > 0)
    .sort((a, b) => b.costBasis - a.costBasis || b.invested - a.invested);

  const invested = funds.reduce((s, f) => s + f.invested, 0);
  const withdrawn = funds.reduce((s, f) => s + f.withdrawn, 0);
  const fees = funds.reduce((s, f) => s + f.fees, 0);

  return {
    invested,
    withdrawn,
    fees,
    received: withdrawn - fees,
    holding: funds.reduce((s, f) => s + f.holding, 0),
    funds,
    holdings
  };
};

const daysInMonth = (year: number, month: number) => new Date(year, month + 1, 0).getDate();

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
