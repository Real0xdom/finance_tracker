// Builds AI-friendly views of a user's finance data. Shared by /api/chat and /api/mcp.
import {
  computeAccountBalances,
  goalProgress,
  monthlyRecurringCost,
  normalizeFinanceState,
  parseDate,
  upcomingBills
} from '../../src/store/finance/model.js';
import type { FinanceState } from '../../src/store/finance/model.js';

interface RawBudget {
  id: string;
  name: string;
  values: number[];
}

interface RawGroup {
  name: string;
  budgets: RawBudget[];
}

interface RawYear {
  year: number;
  expenses: RawGroup[];
  income: RawGroup[];
}

export interface RawUserData {
  data?: { years?: RawYear[]; currency?: string; locale?: string };
  finance?: Partial<FinanceState>;
  settings?: unknown;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const r2 = (v: number) => Math.round(v * 100) / 100;
const sum = (values: number[]) => values.reduce((a, b) => a + (Number(b) || 0), 0);

export const createFinanceView = (raw: RawUserData, now: Date = new Date()) => {
  const years = (raw.data?.years ?? []).toSorted((a, b) => a.year - b.year);
  const currency = raw.data?.currency ?? 'INR';
  const finance = normalizeFinanceState(raw.finance);
  const balances = computeAccountBalances(finance);
  const accountName = (id?: string) => finance.accounts.find((a) => a.id === id)?.name ?? 'unknown';

  const monthTotals = (groups: RawGroup[], month: number) =>
    sum(groups.flatMap((g) => g.budgets.map((b) => b.values?.[month] ?? 0)));

  const findYear = (year?: number) => years.find((y) => y.year === (year ?? now.getFullYear())) ?? years.at(-1);

  const yearsWithData = years.filter((y) =>
    [...y.expenses, ...y.income].some((g) => g.budgets.some((b) => b.values?.some((v) => v)))
  );

  const yearSummary = (y: RawYear) => {
    const monthly = MONTHS.map((month, i) => {
      const income = monthTotals(y.income, i);
      const expenses = monthTotals(y.expenses, i);
      return { month, income: r2(income), expenses: r2(expenses), net: r2(income - expenses) };
    }).filter((m) => m.income || m.expenses);

    const income = sum(monthly.map((m) => m.income));
    const expenses = sum(monthly.map((m) => m.expenses));
    return { year: y.year, totalIncome: r2(income), totalExpenses: r2(expenses), net: r2(income - expenses), monthly };
  };

  const breakdown = (opts: { year?: number; month?: number; type?: 'expenses' | 'income' } = {}) => {
    const y = findYear(opts.year);
    if (!y) return { year: opts.year, categories: [] };
    const groups = opts.type === 'income' ? y.income : y.expenses;
    const m = opts.month !== undefined ? opts.month - 1 : undefined;

    const categories = groups
      .map((g) => {
        const items = g.budgets
          .map((b) => {
            const values = b.values ?? [];
            const total = m !== undefined ? (values[m] ?? 0) : sum(values);
            const byMonth = Object.fromEntries(values.map((v, i) => [MONTHS[i], v] as const).filter(([, v]) => v));
            return { name: b.name, total: r2(total), ...(m === undefined ? { byMonth } : {}) };
          })
          .filter((b) => b.total)
          .sort((a, b) => b.total - a.total);
        return { category: g.name, total: r2(sum(items.map((i) => i.total))), items };
      })
      .filter((g) => g.total)
      .sort((a, b) => b.total - a.total);

    return {
      year: y.year,
      month: m !== undefined ? MONTHS[m] : 'all',
      type: opts.type ?? 'expenses',
      total: r2(sum(categories.map((c) => c.total))),
      categories
    };
  };

  const accounts = () =>
    finance.accounts
      .filter((a) => !a.archived)
      .map((a) => ({
        name: a.name,
        type: a.type,
        purpose: a.purpose,
        balance: r2(balances[a.id] ?? 0),
        ...(a.type === 'credit_card'
          ? { balanceMeaning: 'amount owed', creditLimit: a.creditLimit, billDueDay: a.dueDay }
          : {}),
        defaultFor: [
          finance.defaultExpenseAccountId === a.id ? 'expenses' : null,
          finance.defaultIncomeAccountId === a.id ? 'income' : null
        ].filter(Boolean)
      }));

  const bills = (withinDays = 400) => ({
    monthlyRecurringCost: r2(monthlyRecurringCost(finance)),
    upcoming: upcomingBills(finance, withinDays, now).map((u) => ({
      name: u.bill.name,
      kind: u.bill.kind,
      amount: u.bill.amount,
      frequency: u.bill.frequency,
      nextDueDate: u.date,
      daysLeft: u.daysLeft,
      chargedTo: accountName(u.bill.accountId),
      note: u.bill.note
    })),
    inactive: finance.bills.filter((b) => !b.active).map((b) => b.name)
  });

  const thisMonth = () => {
    const y = years.find((v) => v.year === now.getFullYear());
    const income = y ? monthTotals(y.income, now.getMonth()) : 0;
    const expenses = y ? monthTotals(y.expenses, now.getMonth()) : 0;
    return { month: `${MONTHS[now.getMonth()]} ${now.getFullYear()}`, income: r2(income), expenses: r2(expenses) };
  };

  const goalsAndTargets = () => {
    const m = thisMonth();
    return {
      monthlyIncomeTarget: finance.monthlyIncomeTarget,
      monthlySavingsTarget: finance.monthlySavingsTarget,
      thisMonth: {
        ...m,
        savings: r2(m.income - m.expenses),
        incomeTargetProgressPercent: finance.monthlyIncomeTarget
          ? r2((m.income / finance.monthlyIncomeTarget) * 100)
          : null,
        savingsTargetProgressPercent: finance.monthlySavingsTarget
          ? r2(((m.income - m.expenses) / finance.monthlySavingsTarget) * 100)
          : null
      },
      goals: finance.goals.map((g) => {
        const p = goalProgress(g, now);
        return {
          name: g.name,
          category: g.category,
          target: g.target,
          saved: g.saved,
          remaining: r2(p.remaining),
          percent: r2(p.percent),
          deadline: g.deadline,
          monthsLeft: p.monthsLeft,
          neededPerMonth: p.perMonthNeeded !== undefined ? r2(p.perMonthNeeded) : undefined,
          account: g.accountId ? accountName(g.accountId) : undefined,
          note: g.note
        };
      })
    };
  };

  const transactions = (
    opts: { from?: string; to?: string; account?: string; category?: string; kind?: string; limit?: number } = {}
  ) => {
    const acc = opts.account?.toLowerCase();
    const cat = opts.category?.toLowerCase();

    const list = finance.transactions
      .filter((t) => (!opts.from || t.date >= opts.from) && (!opts.to || t.date <= opts.to))
      .filter((t) => !opts.kind || t.kind === opts.kind)
      .filter(
        (t) =>
          !acc ||
          accountName(t.accountId).toLowerCase().includes(acc) ||
          accountName(t.toAccountId).toLowerCase().includes(acc)
      )
      .filter((t) => !cat || `${t.groupName ?? ''} ${t.budgetName ?? ''} ${t.note ?? ''}`.toLowerCase().includes(cat))
      .toSorted((a, b) => b.date.localeCompare(a.date));

    return {
      count: list.length,
      total: r2(sum(list.map((t) => (t.kind === 'expense' ? -t.amount : t.kind === 'income' ? t.amount : 0)))),
      transactions: list.slice(0, Math.min(opts.limit ?? 100, 500)).map((t) => ({
        date: t.date,
        kind: t.kind,
        amount: t.amount,
        account: accountName(t.accountId),
        ...(t.kind === 'transfer' ? { toAccount: accountName(t.toAccountId) } : {}),
        category: t.groupName,
        budget: t.budgetName,
        note: t.note
      }))
    };
  };

  const spendingByAccount = (year?: number, month?: number) => {
    const totals: Record<string, number> = {};
    for (const t of finance.transactions) {
      if (t.kind !== 'expense') continue;
      const d = parseDate(t.date);
      if (year && d.year !== year) continue;
      if (month && d.month !== month - 1) continue;
      const name = accountName(t.accountId);
      totals[name] = r2((totals[name] ?? 0) + t.amount);
    }
    return totals;
  };

  const overview = (year?: number) => {
    const y = findYear(year);
    return {
      today: now.toISOString().slice(0, 10),
      currency,
      yearsWithData: yearsWithData.map((v) => v.year),
      year: y ? yearSummary(y) : null,
      topExpenseCategories: breakdown({ year: y?.year })
        .categories.slice(0, 8)
        .map((c) => ({
          category: c.category,
          total: c.total
        })),
      accounts: accounts(),
      targets: goalsAndTargets(),
      upcomingBills: bills(30).upcoming,
      trackedSpendingByAccountThisYear: spendingByAccount(y?.year)
    };
  };

  /** Everything, compact - used as context for the in-app AI chat. */
  const snapshot = () => ({
    today: now.toISOString().slice(0, 10),
    currency,
    notes: [
      'Budget data stores monthly totals per budget line (category > item). Values are in the given currency.',
      'Transactions are the detailed log with payment method (account); not every budget amount has a transaction.',
      'Credit card balances are amounts owed.'
    ],
    years: yearsWithData.map((y) => ({
      ...yearSummary(y),
      expenseBreakdown: breakdown({ year: y.year, type: 'expenses' }).categories,
      incomeBreakdown: breakdown({ year: y.year, type: 'income' }).categories
    })),
    accounts: accounts(),
    bills: bills(),
    ...goalsAndTargets(),
    spendingByAccount: spendingByAccount(),
    recentTransactions: transactions({ limit: 150 }).transactions
  });

  return { overview, breakdown, accounts, bills, goalsAndTargets, transactions, snapshot, currency };
};
