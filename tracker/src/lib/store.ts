import { computed, reactive, ref } from 'vue';
import { currentMonth, setCurrency, todayISO } from './format';
import { market, quoteChangeIn, quotePriceIn, refreshQuotes } from './market';
import { supabase } from './supabase';
import { buildPortfolio, computeAccountBalances, goalContributionTotals, isSavingsAccount } from './wallet';
import type {
  Account,
  ApiToken,
  Bill,
  Category,
  CategoryKind,
  Goal,
  Kind,
  Recurring,
  Settings,
  Suggestion,
  Tx
} from './types';
import type { BalanceTx } from './wallet';

const NOTE_SEP = ' ';
const PAGE = 1000;

const DEFAULT_SETTINGS: Settings = {
  currency: 'INR',
  gemini_api_key: null,
  monthly_budget: null,
  monthly_income_target: null,
  monthly_savings_target: null,
  mcp_base_url: null
};

const isMissingTableOrColumn = (err: { code?: string; message?: string } | null) =>
  !!err &&
  (err.code === '42P01' ||
    err.code === '42703' ||
    err.code === 'PGRST205' ||
    err.code === 'PGRST204' ||
    err.code === 'PGRST200' ||
    /does not exist|schema cache|Could not find/i.test(err.message ?? ''));

/**
 * Single global store. Transactions are loaded per month and cached, so flipping
 * between months in the analysis tab is instant after the first visit.
 */
const state = reactive({
  ready: false,
  /** accounts / bills / goals / tokens exist (schema_v2.sql) */
  schemaV2Ready: true,
  /** withdrawals, fees, goal links, savings target (schema_v3.sql) */
  schemaV3Ready: false,
  /** stock symbols & units on transactions (schema_v4.sql) */
  schemaV4Ready: false,
  userId: '',
  email: '',
  categories: [] as Category[],
  accounts: [] as Account[],
  bills: [] as Bill[],
  goals: [] as Goal[],
  recurring: [] as Recurring[],
  settings: { ...DEFAULT_SETTINGS } as Settings,
  /** yyyy-mm -> transactions, cached */
  months: {} as Record<string, Tx[]>,
  /** every entry that touches an account or a goal, all time -- the source of live balances */
  balanceTxs: [] as (BalanceTx & { id: string })[],
  /** every investment and withdrawal, all time -- the source of the portfolio */
  investTxs: [] as Tx[],
  /** yyyy-mm currently being viewed in the analysis tab */
  viewMonth: currentMonth(),
  loadingMonth: false,
  error: ''
});

export const store = state;
export const session = ref<{ id: string; email: string } | null>(null);
export const knownMonths = ref<string[]>([]);
export const suggestions = ref<Suggestion[]>([]);
/** Expense category usage scores (frequency + recency) for smart ranking & auto-selection. */
export const categoryUsage = ref<Record<string, { uses: number; recentUses: number; lastDate: string }>>({});
export const outstandingLendings = ref<{ tx: Tx; repaid: number }[]>([]);
export const outstandingBorrowings = ref<{ tx: Tx; repaid: number }[]>([]);

// ------------------------------------------------------------------- helpers
const fail = (e: unknown) => {
  state.error = e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e);
  console.error(e);
};

export const clearError = () => (state.error = '');

/** PostgREST returns at most 1000 rows per request, so anything "all time" must be paged. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const fetchAll = async (build: (from: number, to: number) => PromiseLike<any>) => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows: any[] = [];

  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build(from, from + PAGE - 1);
    if (error) return { rows, error };
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) break;
  }

  return { rows, error: null };
};

const need3 = () => {
  if (!state.schemaV3Ready) {
    fail('Run tracker/supabase/schema_v3.sql in Supabase to enable this (withdrawals, charges, goal links).');
    return false;
  }
  return true;
};

export const categoryById = (id: string | null) => (id ? state.categories.find((c) => c.id === id) : undefined);

export const categoriesOf = (kind: CategoryKind) =>
  state.categories
    .filter((c) => c.kind === kind && !c.archived)
    .sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));

export const activeAccounts = computed(() =>
  state.accounts.filter((a) => !a.archived).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name))
);

export const accountById = (id?: string | null) => (id ? state.accounts.find((a) => a.id === id) : undefined);

export const defaultExpenseAccount = computed(
  () => activeAccounts.value.find((a) => a.is_default_expense) ?? activeAccounts.value[0]
);

export const defaultIncomeAccount = computed(
  () => activeAccounts.value.find((a) => a.is_default_income) ?? activeAccounts.value[0]
);

export const accountBalances = computed(() => computeAccountBalances(state.accounts, state.balanceTxs));

/** Money flowing into investments/emergency funds linked to each goal, on top of its manual amount. */
export const goalContributions = computed(() => goalContributionTotals(state.balanceTxs));

/** A goal with everything linked to it counted in. */
export const effectiveGoal = (g: Goal): Goal => ({
  ...g,
  saved: Math.max(0, Math.round((g.saved + (goalContributions.value[g.id] ?? 0)) * 100) / 100)
});

export const portfolio = computed(() => buildPortfolio(state.investTxs, (id) => categoryById(id)?.name ?? 'Uncategorised'));

export interface LiveStockHolding {
  symbol: string;
  name: string;
  categoryId: string | null;
  units: number;
  invested: number;
  withdrawn: number;
  fees: number;
  costBasis: number;
  avgBuyPrice: number;
  /** live price per share in user's currency (null if quote unavailable) */
  price: number | null;
  /** native quote price and currency when stock trades in a foreign currency */
  nativePrice: number | null;
  nativeCurrency: string | null;
  exchange: string;
  currentValue: number | null;
  pnl: number | null;
  pnlPct: number | null;
  dayChange: number | null;
  dayChangePct: number | null;
}

/** Portfolio enriched with live market prices for any stock/ETF holdings. */
export const livePortfolio = computed(() => {
  const base = portfolio.value;
  const targetCurrency = state.settings.currency || 'INR';

  let trackedNetCost = 0;
  let trackedCostBasis = 0;
  let trackedMarketValue = 0;
  let totalDayChange = 0;
  let hasLiveValues = false;

  const holdings: LiveStockHolding[] = base.holdings.map((h) => {
    const q = market.quotes[h.symbol];
    const price = q ? quotePriceIn(q, targetCurrency) : null;
    const currentValue = price !== null && h.units > 0 ? h.units * price : null;
    const pnl = currentValue !== null ? currentValue - h.costBasis : null;
    const pnlPct = pnl !== null && h.costBasis > 0 ? (pnl / h.costBasis) * 100 : null;
    const dayChange = q && h.units > 0 ? h.units * quoteChangeIn(q, targetCurrency) : null;

    if (currentValue !== null) {
      hasLiveValues = true;
      trackedNetCost += Math.max(0, h.invested - h.withdrawn);
      trackedCostBasis += h.costBasis;
      trackedMarketValue += currentValue;
      if (dayChange !== null) totalDayChange += dayChange;
    }

    return {
      symbol: h.symbol,
      name: q?.name || h.name,
      categoryId: h.categoryId,
      units: h.units,
      invested: h.invested,
      withdrawn: h.withdrawn,
      fees: h.fees,
      costBasis: h.costBasis,
      avgBuyPrice: h.avgBuyPrice,
      price,
      nativePrice: q && q.currency !== targetCurrency.toUpperCase() ? q.price : null,
      nativeCurrency: q && q.currency !== targetCurrency.toUpperCase() ? q.currency : null,
      exchange: q?.exchange ?? '',
      currentValue,
      pnl,
      pnlPct,
      dayChange,
      dayChangePct: q ? q.changePercent : null
    };
  });

  holdings.sort((a, b) => (b.currentValue ?? b.costBasis) - (a.currentValue ?? a.costBasis));

  const untrackedHolding = Math.max(0, base.holding - trackedNetCost);
  const totalCurrentValue = hasLiveValues ? untrackedHolding + trackedMarketValue : base.holding;
  const totalPnl = hasLiveValues ? trackedMarketValue - trackedCostBasis : 0;
  const totalPnlPct = hasLiveValues && trackedCostBasis > 0 ? (totalPnl / trackedCostBasis) * 100 : 0;

  return {
    ...base,
    holdings,
    hasLiveValues,
    trackedCostBasis,
    trackedMarketValue,
    untrackedHolding,
    totalCurrentValue,
    totalPnl,
    totalPnlPct,
    totalDayChange
  };
});

/** Refresh live market prices for all stocks/ETFs in the portfolio. */
export const refreshPortfolioPrices = async (force = false) => {
  const symbols = portfolio.value.holdings.map((h) => h.symbol);
  if (!symbols.length) return;
  await refreshQuotes(symbols, {
    force,
    targetCurrency: state.settings.currency || 'INR',
    apiBase: state.settings.mcp_base_url
  });
};

// -------------------------------------------- remember the last payment method
// Picking an account once should stick: the next entry of the same kind starts on it, instead of
// silently falling back to whatever account happens to be flagged "default".
const LAST_KEY = 'ft-last-account';

const readLast = (): Record<string, string> => {
  try {
    return JSON.parse(localStorage.getItem(LAST_KEY) ?? '{}') as Record<string, string>;
  } catch {
    return {};
  }
};

export const rememberAccount = (group: string, id: string | null) => {
  if (!id) return;
  try {
    localStorage.setItem(LAST_KEY, JSON.stringify({ ...readLast(), [group]: id }));
  } catch {
    /* storage unavailable -- the default account is used instead */
  }
};

/**
 * Last used account for a group (expense / income / investment / lending), else the matching default.
 * Whatever you picked last always wins. Only the automatic fallback avoids emergency-fund / savings
 * accounts for spending, so the app never routes spending there on its own.
 */
export const preferredAccountId = (group: string): string | null => {
  const spending = group === 'expense' || group === 'lending';
  const ok = (a: Account) => !(spending && isSavingsAccount(a));

  const last = readLast()[group];
  const lastAcc = last ? activeAccounts.value.find((a) => a.id === last) : undefined;
  if (lastAcc) return lastAcc.id;

  const def = group === 'income' ? defaultIncomeAccount.value : defaultExpenseAccount.value;
  if (def && ok(def)) return def.id;

  return (
    activeAccounts.value.find((a) => ok(a) && a.purpose === 'daily_spending')?.id ??
    activeAccounts.value.find(ok)?.id ??
    def?.id ??
    null
  );
};

export const txOf = (ym: string) => state.months[ym] ?? [];

export const currentTx = computed(() => txOf(state.viewMonth));

/** Last day of a yyyy-mm, as yyyy-mm-dd. */
const monthEnd = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  return `${ym}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
};

const normalizeTx = (t: Tx): Tx => ({
  ...t,
  amount: Number(t.amount),
  qty: Number(t.qty),
  fee: t.fee === undefined || t.fee === null ? 0 : Number(t.fee),
  symbol: t.symbol ? String(t.symbol).trim().toUpperCase() : null,
  units: t.units === undefined || t.units === null ? null : Number(t.units)
});

const normalizeAccount = (a: Record<string, unknown>): Account => ({
  id: String(a.id),
  name: String(a.name),
  type: a.type as Account['type'],
  purpose: (a.purpose as Account['purpose']) ?? 'daily_spending',
  opening_balance: Number(a.opening_balance ?? 0),
  credit_limit: a.credit_limit === null || a.credit_limit === undefined ? null : Number(a.credit_limit),
  due_day: a.due_day === null || a.due_day === undefined ? null : Number(a.due_day),
  is_default_expense: Boolean(a.is_default_expense),
  is_default_income: Boolean(a.is_default_income),
  archived: Boolean(a.archived),
  sort: Number(a.sort ?? 0),
  created_at: (a.created_at as string | undefined) ?? undefined
});

const normalizeBill = (b: Record<string, unknown>): Bill => ({
  id: String(b.id),
  name: String(b.name),
  kind: b.kind as Bill['kind'],
  amount: Number(b.amount ?? 0),
  account_id: (b.account_id as string | null) ?? null,
  frequency: (b.frequency as Bill['frequency']) ?? 'monthly',
  due_day: Number(b.due_day ?? 1),
  due_month: b.due_month === null || b.due_month === undefined ? null : Number(b.due_month),
  active: b.active !== false,
  note: String(b.note ?? '')
});

const normalizeGoal = (g: Record<string, unknown>): Goal => ({
  id: String(g.id),
  name: String(g.name),
  category: (g.category as Goal['category']) ?? 'other',
  target: Number(g.target ?? 0),
  saved: Number(g.saved ?? 0),
  account_id: (g.account_id as string | null) ?? null,
  deadline: (g.deadline as string | null) ?? null,
  note: String(g.note ?? '')
});

// ------------------------------------------------------------------- loading
export const loadCategories = async () => {
  const { data, error } = await supabase.from('ft_categories').select('*').order('sort');
  if (error) return fail(error);
  state.categories = data as Category[];
};

const seedDefaultAccounts = async () => {
  const starter = [
    {
      user_id: state.userId,
      name: 'Kotak',
      type: 'bank',
      purpose: 'daily_spending',
      opening_balance: 0,
      is_default_expense: true,
      is_default_income: true,
      sort: 0
    },
    {
      user_id: state.userId,
      name: 'Axis',
      type: 'bank',
      purpose: 'emergency_fund',
      opening_balance: 0,
      is_default_expense: false,
      is_default_income: false,
      sort: 1
    },
    {
      user_id: state.userId,
      name: 'Cash',
      type: 'cash',
      purpose: 'daily_spending',
      opening_balance: 0,
      is_default_expense: false,
      is_default_income: false,
      sort: 2
    },
    {
      user_id: state.userId,
      name: 'Credit card',
      type: 'credit_card',
      purpose: 'bills',
      opening_balance: 0,
      due_day: 5,
      is_default_expense: false,
      is_default_income: false,
      sort: 3
    }
  ];

  const { data, error } = await supabase.from('ft_accounts').insert(starter).select('*');
  if (error) return fail(error);
  state.accounts = (data as Record<string, unknown>[]).map(normalizeAccount);
};

export const loadAccounts = async () => {
  const { data, error } = await supabase.from('ft_accounts').select('*').order('sort').order('created_at');
  if (error) {
    if (isMissingTableOrColumn(error)) {
      state.schemaV2Ready = false;
      return;
    }
    return fail(error);
  }

  state.schemaV2Ready = true;
  state.accounts = (data as Record<string, unknown>[]).map(normalizeAccount);

  if (!state.accounts.length && state.userId) {
    await seedDefaultAccounts();
  }
};

/** Withdrawals, charges and goal links only exist once schema_v3.sql has been run. */
export const detectSchemaV3 = async () => {
  const { error } = await supabase.from('ft_transactions').select('fee, goal_id').limit(1);
  state.schemaV3Ready = !error;
};

/** Stock symbol & units columns only exist once schema_v4.sql has been run. */
export const detectSchemaV4 = async () => {
  const { error } = await supabase.from('ft_transactions').select('symbol, units').limit(1);
  state.schemaV4Ready = !error;
};

export const loadBalanceTxs = async () => {
  if (!state.schemaV2Ready) return;

  const cols = `id, kind, amount, occurred_on, account_id, to_account_id${state.schemaV3Ready ? ', fee, goal_id' : ''}`;

  const { rows, error } = await fetchAll((from, to) => {
    let q = supabase.from('ft_transactions').select(cols);
    q = state.schemaV3Ready ? q.or('account_id.not.is.null,goal_id.not.is.null') : q.not('account_id', 'is', null);
    return q.order('occurred_on').order('id').range(from, to);
  });

  if (error) {
    if (isMissingTableOrColumn(error)) {
      state.schemaV2Ready = false;
      return;
    }
    return fail(error);
  }

  state.balanceTxs = rows.map((r) => ({
    id: String(r.id),
    kind: r.kind as Kind,
    amount: Number(r.amount),
    fee: Number(r.fee ?? 0),
    occurred_on: String(r.occurred_on),
    account_id: (r.account_id as string | null) ?? null,
    to_account_id: (r.to_account_id as string | null) ?? null,
    goal_id: (r.goal_id as string | null) ?? null
  }));
};

/** Every investment and withdrawal ever made -- the portfolio is all-time, not per month. */
export const loadInvestments = async () => {
  const kinds = state.schemaV3Ready ? ['investment', 'withdrawal'] : ['investment'];

  const { rows, error } = await fetchAll((from, to) =>
    supabase
      .from('ft_transactions')
      .select('*')
      .in('kind', kinds)
      .order('occurred_on', { ascending: false })
      .order('created_at', { ascending: false })
      .range(from, to)
  );

  if (error) return fail(error);
  state.investTxs = (rows as Tx[]).map(normalizeTx);
  void refreshPortfolioPrices();
};

export const loadBills = async () => {
  if (!state.schemaV2Ready) return;
  const { data, error } = await supabase.from('ft_bills').select('*').order('due_day');
  if (error) {
    if (isMissingTableOrColumn(error)) {
      state.schemaV2Ready = false;
      return;
    }
    return fail(error);
  }
  state.bills = (data as Record<string, unknown>[]).map(normalizeBill);
};

export const loadGoals = async () => {
  if (!state.schemaV2Ready) return;
  const { data, error } = await supabase.from('ft_goals').select('*').order('created_at');
  if (error) {
    if (isMissingTableOrColumn(error)) {
      state.schemaV2Ready = false;
      return;
    }
    return fail(error);
  }
  state.goals = (data as Record<string, unknown>[]).map(normalizeGoal);
};

export const loadRecurring = async () => {
  const { data, error } = await supabase.from('ft_recurring').select('*');
  if (error) return fail(error);
  state.recurring = (data as Recurring[]).map((r) => ({ ...r, amount: Number(r.amount) }));
};

export const loadSettings = async () => {
  const { data, error } = await supabase.from('ft_settings').select('*').maybeSingle();
  if (error) return fail(error);

  const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

  if (data) {
    state.settings = {
      currency: data.currency ?? 'INR',
      gemini_api_key: data.gemini_api_key ?? null,
      monthly_budget: num(data.monthly_budget),
      monthly_income_target: num(data.monthly_income_target),
      monthly_savings_target: num(data.monthly_savings_target),
      mcp_base_url: data.mcp_base_url ?? null
    };
  }

  setCurrency(state.settings.currency);
};

export const saveSettings = async (patch: Partial<Settings>) => {
  Object.assign(state.settings, patch);
  setCurrency(state.settings.currency);

  const payload: Record<string, unknown> = {
    user_id: state.userId,
    currency: state.settings.currency,
    gemini_api_key: state.settings.gemini_api_key,
    monthly_budget: state.settings.monthly_budget
  };

  if (state.schemaV2Ready) {
    payload.monthly_income_target = state.settings.monthly_income_target;
    payload.mcp_base_url = state.settings.mcp_base_url;
  }

  if (state.schemaV3Ready) payload.monthly_savings_target = state.settings.monthly_savings_target;

  const { error } = await supabase.from('ft_settings').upsert(payload, { onConflict: 'user_id' });
  if (error) fail(error);
};

/** Load one month unless already cached; `force` refetches. */
export const loadMonth = async (ym: string, force = false) => {
  if (state.months[ym] && !force) return;

  state.loadingMonth = true;

  const { rows, error } = await fetchAll((from, to) =>
    supabase
      .from('ft_transactions')
      .select('*')
      .gte('occurred_on', `${ym}-01`)
      .lte('occurred_on', monthEnd(ym))
      .order('occurred_on', { ascending: false })
      .order('created_at', { ascending: false })
      .range(from, to)
  );

  state.loadingMonth = false;
  if (error) return fail(error);

  state.months[ym] = (rows as Tx[]).map(normalizeTx);
};

/** Months that have any data at all, for the month pickers. */
export const loadKnownMonths = async () => {
  const { rows, error } = await fetchAll((from, to) =>
    supabase.from('ft_transactions').select('occurred_on').order('occurred_on', { ascending: false }).range(from, to)
  );

  if (error) return fail(error);

  const set = new Set((rows as { occurred_on: string }[]).map((r) => r.occurred_on.slice(0, 7)));
  set.add(currentMonth());
  knownMonths.value = [...set].sort().reverse();
};

/**
 * Every category+note pair entered before, ranked by frequency + recency so both
 * frequent habits and recent purchases are one tap away. Also builds per-category
 * usage stats so the category chips surface what you actually use.
 */
export const loadSuggestions = async () => {
  const { data, error } = await supabase
    .from('ft_transactions')
    .select('category_id, note, amount, kind, occurred_on')
    .order('occurred_on', { ascending: false })
    .limit(1000);

  if (error) return fail(error);

  const nowMs = Date.now();
  const daysAgo = (iso: string) => Math.max(0, (nowMs - new Date(`${iso}T00:00:00`).getTime()) / 86_400_000);

  const map = new Map<string, Suggestion>();
  const catMap: Record<string, { uses: number; recentUses: number; lastDate: string }> = {};

  for (const row of data as Pick<Tx, 'category_id' | 'note' | 'amount' | 'kind' | 'occurred_on'>[]) {
    if (!row.category_id) continue;

    const age = daysAgo(row.occurred_on);
    if (row.kind === 'expense') {
      const c = (catMap[row.category_id] ??= { uses: 0, recentUses: 0, lastDate: row.occurred_on });
      c.uses += 1;
      if (age <= 30) c.recentUses += 1;
      if (row.occurred_on > c.lastDate) c.lastDate = row.occurred_on;
    }

    if (!row.note?.trim()) continue;

    const key = `${row.category_id}${NOTE_SEP}${row.note.trim().toLowerCase()}`;
    const hit = map.get(key);

    if (hit) {
      hit.uses += 1;
      if (row.occurred_on > hit.lastDate) hit.lastDate = row.occurred_on;
    } else {
      map.set(key, {
        categoryId: row.category_id,
        categoryName: categoryById(row.category_id)?.name ?? '',
        kind: row.kind,
        note: row.note.trim(),
        // rows arrive newest-first, so the first one seen carries the latest amount & date
        lastAmount: Number(row.amount),
        lastDate: row.occurred_on,
        uses: 1
      });
    }
  }

  const score = (s: Suggestion) => {
    const age = daysAgo(s.lastDate);
    const recencyBoost = age <= 7 ? 5 : age <= 30 ? 2.5 : age <= 90 ? 1 : 0;
    return s.uses + recencyBoost;
  };

  categoryUsage.value = catMap;
  suggestions.value = [...map.values()].sort((a, b) => score(b) - score(a) || b.lastDate.localeCompare(a.lastDate));
};

// ----------------------------------------------------------------- mutations
export interface NewTx {
  kind: Kind;
  categoryId: string | null;
  note: string;
  qty: number;
  amount: number;
  date?: string;
  person?: string | null;
  lendId?: string | null;
  /** undefined = use the default account, null = deliberately no account */
  accountId?: string | null;
  toAccountId?: string | null;
  goalId?: string | null;
  fee?: number;
  symbol?: string | null;
  units?: number | null;
}

export const addTx = async (input: NewTx) => {
  if (input.kind === 'withdrawal' && !need3()) return null;

  const resolvedAccountId =
    input.accountId !== undefined
      ? input.accountId
      : input.kind === 'income' ||
          input.kind === 'repayment' ||
          input.kind === 'withdrawal' ||
          input.kind === 'borrowing'
        ? (defaultIncomeAccount.value?.id ?? null)
        : (defaultExpenseAccount.value?.id ?? null);

  const row: Record<string, unknown> = {
    user_id: state.userId,
    occurred_on: input.date ?? todayISO(),
    kind: input.kind,
    category_id: input.categoryId,
    note: input.note.trim(),
    qty: input.qty || 1,
    amount: input.amount,
    person: input.person ?? null,
    lend_id: input.lendId ?? null,
    imported: false
  };

  if (state.schemaV2Ready) {
    row.account_id = resolvedAccountId;
    row.to_account_id = input.toAccountId ?? null;
  }

  if (state.schemaV3Ready) {
    row.fee = input.fee ?? 0;
    row.goal_id = input.goalId ?? null;
  }

  if (state.schemaV4Ready) {
    row.symbol = input.symbol ? input.symbol.trim().toUpperCase() : null;
    row.units = input.units !== undefined && input.units !== null && input.units > 0 ? input.units : null;
  }

  const { data, error } = await supabase.from('ft_transactions').insert(row).select('*').single();
  if (error) {
    fail(error);
    return null;
  }

  const tx = normalizeTx(data as Tx);
  const ym = tx.occurred_on.slice(0, 7);

  if (state.months[ym]) state.months[ym].unshift(tx);
  if (!knownMonths.value.includes(ym)) knownMonths.value = [...knownMonths.value, ym].sort().reverse();

  if (tx.account_id || tx.goal_id) {
    state.balanceTxs.push({
      id: tx.id,
      kind: tx.kind,
      amount: tx.amount,
      fee: tx.fee ?? 0,
      occurred_on: tx.occurred_on,
      account_id: tx.account_id ?? null,
      to_account_id: tx.to_account_id ?? null,
      goal_id: tx.goal_id ?? null
    });
  }

  if (tx.kind === 'investment' || tx.kind === 'withdrawal') {
    state.investTxs.unshift(tx);
    if (tx.symbol) void refreshPortfolioPrices();
  }

  void loadSuggestions();
  if (
    tx.kind === 'lending' ||
    tx.kind === 'repayment' ||
    tx.kind === 'borrowing' ||
    tx.kind === 'borrow_repayment'
  ) {
    void loadLendings();
  }

  return tx;
};

export interface TxPatch {
  amount?: number;
  date?: string;
  note?: string;
  categoryId?: string | null;
  accountId?: string | null;
  toAccountId?: string | null;
  goalId?: string | null;
  fee?: number;
  symbol?: string | null;
  units?: number | null;
}

/** Edit an existing entry (fix its amount, date, payment method, fund, charges...). */
export const updateTx = async (id: string, patch: TxPatch) => {
  const row: Record<string, unknown> = {};

  if (patch.amount !== undefined) row.amount = patch.amount;
  if (patch.date !== undefined) row.occurred_on = patch.date;
  if (patch.note !== undefined) row.note = patch.note.trim();
  if (patch.categoryId !== undefined) row.category_id = patch.categoryId;

  if (state.schemaV2Ready) {
    if (patch.accountId !== undefined) row.account_id = patch.accountId;
    if (patch.toAccountId !== undefined) row.to_account_id = patch.toAccountId;
  }

  if (state.schemaV3Ready) {
    if (patch.fee !== undefined) row.fee = patch.fee;
    if (patch.goalId !== undefined) row.goal_id = patch.goalId;
  }

  if (state.schemaV4Ready) {
    if (patch.symbol !== undefined) row.symbol = patch.symbol ? patch.symbol.trim().toUpperCase() : null;
    if (patch.units !== undefined) row.units = patch.units !== null && patch.units > 0 ? patch.units : null;
  }

  const { error } = await supabase.from('ft_transactions').update(row).eq('id', id);
  if (error) {
    fail(error);
    return false;
  }

  // the date may have moved the entry to another month, so refresh everything that is cached
  await Promise.all([
    ...Object.keys(state.months).map((ym) => loadMonth(ym, true)),
    loadBalanceTxs(),
    loadInvestments(),
    loadLendings(),
    loadKnownMonths()
  ]);
  void loadSuggestions();
  return true;
};

export const deleteTx = async (id: string) => {
  const { error } = await supabase.from('ft_transactions').delete().eq('id', id);
  if (error) return fail(error);

  for (const ym of Object.keys(state.months)) {
    state.months[ym] = state.months[ym].filter((t) => t.id !== id);
  }
  state.balanceTxs = state.balanceTxs.filter((t) => t.id !== id);
  state.investTxs = state.investTxs.filter((t) => t.id !== id);

  void loadLendings();
};

export const addCategory = async (name: string, kind: CategoryKind) => {
  const { data, error } = await supabase
    .from('ft_categories')
    .upsert({ user_id: state.userId, name: name.trim(), kind }, { onConflict: 'user_id,kind,name' })
    .select('*')
    .single();

  if (error) {
    fail(error);
    return null;
  }

  const cat = data as Category;
  if (!state.categories.some((c) => c.id === cat.id)) state.categories.push(cat);
  return cat;
};

export const deleteCategory = async (id: string) => {
  const { error } = await supabase.from('ft_categories').update({ archived: true }).eq('id', id);
  if (error) return fail(error);

  const cat = state.categories.find((c) => c.id === id);
  if (cat) cat.archived = true;
};

// ------------------------------------------------------------------ accounts
export const saveAccount = async (input: Partial<Account> & { name: string; type: Account['type'] }) => {
  if (!state.schemaV2Ready) return fail('Run tracker/supabase/schema_v2.sql in Supabase first.');

  // If setting as default, clear the flag on other accounts first
  if (input.is_default_expense) {
    await supabase
      .from('ft_accounts')
      .update({ is_default_expense: false })
      .eq('user_id', state.userId)
      .neq('id', input.id ?? '00000000-0000-0000-0000-000000000000');
    for (const a of state.accounts) if (a.id !== input.id) a.is_default_expense = false;
  }

  if (input.is_default_income) {
    await supabase
      .from('ft_accounts')
      .update({ is_default_income: false })
      .eq('user_id', state.userId)
      .neq('id', input.id ?? '00000000-0000-0000-0000-000000000000');
    for (const a of state.accounts) if (a.id !== input.id) a.is_default_income = false;
  }

  const row = {
    user_id: state.userId,
    ...(input.id ? { id: input.id } : {}),
    name: input.name.trim(),
    type: input.type,
    purpose: input.purpose ?? 'daily_spending',
    opening_balance: Number(input.opening_balance ?? 0),
    credit_limit: input.type === 'credit_card' ? (input.credit_limit ?? null) : null,
    due_day: input.type === 'credit_card' ? (input.due_day ?? null) : null,
    is_default_expense: Boolean(input.is_default_expense),
    is_default_income: Boolean(input.is_default_income),
    sort: input.sort ?? state.accounts.length
  };

  const { data, error } = await supabase.from('ft_accounts').upsert(row).select('*').single();
  if (error) return fail(error);

  const acc = normalizeAccount(data as Record<string, unknown>);
  const idx = state.accounts.findIndex((a) => a.id === acc.id);
  if (idx >= 0) state.accounts[idx] = acc;
  else state.accounts.push(acc);
  return acc;
};

export const archiveAccount = async (id: string) => {
  const { error } = await supabase
    .from('ft_accounts')
    .update({ archived: true, is_default_expense: false, is_default_income: false })
    .eq('id', id);
  if (error) return fail(error);

  const acc = state.accounts.find((a) => a.id === id);
  if (acc) {
    acc.archived = true;
    acc.is_default_expense = false;
    acc.is_default_income = false;
  }
};

/** Accounts that hold saved money (emergency fund / savings): moving money here counts as saving. */
export const savingsAccountIds = computed(
  () => new Set(state.accounts.filter((a) => !a.archived && isSavingsAccount(a)).map((a) => a.id))
);

// --------------------------------------------------------------------- bills
export const saveBill = async (input: Partial<Bill> & { name: string; amount: number }) => {
  if (!state.schemaV2Ready) return fail('Run tracker/supabase/schema_v2.sql in Supabase first.');

  const row = {
    user_id: state.userId,
    ...(input.id ? { id: input.id } : {}),
    name: input.name.trim(),
    kind: input.kind ?? 'subscription',
    amount: Number(input.amount),
    account_id: input.account_id ?? null,
    frequency: input.frequency ?? 'monthly',
    due_day: Math.min(31, Math.max(1, Math.round(Number(input.due_day ?? 1)))),
    due_month: input.frequency === 'yearly' ? (input.due_month ?? 0) : null,
    active: input.active !== false,
    note: (input.note ?? '').trim()
  };

  const { data, error } = await supabase.from('ft_bills').upsert(row).select('*').single();
  if (error) return fail(error);

  const bill = normalizeBill(data as Record<string, unknown>);
  const idx = state.bills.findIndex((b) => b.id === bill.id);
  if (idx >= 0) state.bills[idx] = bill;
  else state.bills.push(bill);
};

export const deleteBill = async (id: string) => {
  const { error } = await supabase.from('ft_bills').delete().eq('id', id);
  if (error) return fail(error);
  state.bills = state.bills.filter((b) => b.id !== id);
};

// --------------------------------------------------------------------- goals
export const saveGoal = async (input: Partial<Goal> & { name: string; target: number }) => {
  if (!state.schemaV2Ready) return fail('Run tracker/supabase/schema_v2.sql in Supabase first.');

  const row = {
    user_id: state.userId,
    ...(input.id ? { id: input.id } : {}),
    name: input.name.trim(),
    category: input.category ?? 'other',
    target: Number(input.target),
    saved: Math.max(0, Number(input.saved ?? 0)),
    account_id: input.account_id ?? null,
    deadline: input.deadline || null,
    note: (input.note ?? '').trim()
  };

  const { data, error } = await supabase.from('ft_goals').upsert(row).select('*').single();
  if (error) return fail(error);

  const goal = normalizeGoal(data as Record<string, unknown>);
  const idx = state.goals.findIndex((g) => g.id === goal.id);
  if (idx >= 0) state.goals[idx] = goal;
  else state.goals.push(goal);
};

/** Adjust a goal's manual amount (entries linked to the goal keep counting on top). */
export const contributeGoal = async (id: string, delta: number) => {
  const goal = state.goals.find((g) => g.id === id);
  if (!goal) return;
  const saved = Math.max(0, Math.round((goal.saved + delta) * 100) / 100);
  const { error } = await supabase.from('ft_goals').update({ saved }).eq('id', id);
  if (error) return fail(error);
  goal.saved = saved;
};

export const deleteGoal = async (id: string) => {
  const { error } = await supabase.from('ft_goals').delete().eq('id', id);
  if (error) return fail(error);
  state.goals = state.goals.filter((g) => g.id !== id);
};

// ----------------------------------------------------------------- recurring
export const saveRecurring = async (input: Partial<Recurring> & { label: string; kind: Recurring['kind'] }) => {
  const payload: Record<string, unknown> = { user_id: state.userId, ...input };
  if (!state.schemaV3Ready) delete payload.account_id;
  if (!state.schemaV4Ready) delete payload.symbol;
  else if (payload.symbol) payload.symbol = String(payload.symbol).trim().toUpperCase();

  const { data, error } = await supabase.from('ft_recurring').upsert(payload).select('*').single();

  if (error) return fail(error);

  const rec = {
    ...(data as Recurring),
    amount: Number(data.amount),
    symbol: data.symbol ? String(data.symbol).trim().toUpperCase() : null
  };
  const i = state.recurring.findIndex((r) => r.id === rec.id);

  if (i >= 0) state.recurring[i] = rec;
  else state.recurring.push(rec);
};

/** Stop (active = false) or resume (active = true) a recurring item / SIP without losing past entries. */
export const setRecurringActive = async (id: string, active: boolean) => {
  const { error } = await supabase.from('ft_recurring').update({ active }).eq('id', id);
  if (error) return fail(error);
  const rec = state.recurring.find((r) => r.id === id);
  if (rec) rec.active = active;
};

export const deleteRecurring = async (id: string) => {
  const { error } = await supabase.from('ft_recurring').delete().eq('id', id);
  if (error) return fail(error);
  state.recurring = state.recurring.filter((r) => r.id !== id);
};

/**
 * Post every active recurring item due in `ym` that is not already there.
 * For investment SIPs linked to a stock or mutual fund (`symbol`), fetches the latest
 * market price / NAV so the posted installment automatically records its allotted units.
 */
export const applyRecurring = async (ym: string) => {
  await loadMonth(ym);
  const existing = txOf(ym);
  const active = state.recurring.filter((x) => x.active);

  // Pre-fetch quotes for any active SIPs that track a live ticker / mutual fund
  const sipSymbols = active
    .filter((r) => r.kind === 'investment' && r.symbol)
    .map((r) => r.symbol!.trim().toUpperCase());
  if (sipSymbols.length) {
    await refreshQuotes(sipSymbols, {
      targetCurrency: state.settings.currency || 'INR',
      apiBase: state.settings.mcp_base_url
    });
  }

  const targetCurrency = state.settings.currency || 'INR';
  let posted = 0;

  for (const r of active) {
    const [ay, am] = r.anchor_month.slice(0, 7).split('-').map(Number);
    const [ty, tm] = ym.split('-').map(Number);
    const gap = (ty - ay) * 12 + (tm - am);

    if (gap < 0 || gap % r.every_n_months !== 0) continue;
    if (existing.some((t) => t.note === r.label && t.kind === r.kind)) continue;

    const lastDay = new Date(ty, tm, 0).getDate();
    const day = String(Math.min(r.day_of_month, lastDay)).padStart(2, '0');

    const sym = r.kind === 'investment' && r.symbol ? r.symbol.trim().toUpperCase() : null;
    let units: number | null = null;
    if (sym) {
      const q = market.quotes[sym];
      const unitPrice = q ? quotePriceIn(q, targetCurrency) : 0;
      if (unitPrice > 0) {
        units = Math.round((Number(r.amount) / unitPrice) * 10000) / 10000;
      }
    }

    await addTx({
      kind: r.kind,
      categoryId: r.category_id,
      accountId: r.account_id ?? undefined,
      symbol: sym,
      units,
      note: r.label,
      qty: 1,
      amount: Number(r.amount),
      date: `${ym}-${day}`
    });

    posted += 1;
  }

  return posted;
};

// ------------------------------------------------------------------- lending & borrowing
/** Money lent out (and recovered) plus money borrowed (and paid back). */
export const loadLendings = async () => {
  const { rows, error } = await fetchAll((from, to) =>
    supabase
      .from('ft_transactions')
      .select('*')
      .in('kind', ['lending', 'repayment', 'borrowing', 'borrow_repayment'])
      .order('occurred_on', { ascending: false })
      .order('id')
      .range(from, to)
  );

  if (error) return fail(error);

  const all = (rows as Tx[]).map((t) => ({ ...t, amount: Number(t.amount) }));
  const repays = all.filter((r) => r.kind === 'repayment');
  const borrowRepays = all.filter((r) => r.kind === 'borrow_repayment');

  outstandingLendings.value = all
    .filter((r) => r.kind === 'lending')
    .map((tx) => ({
      tx,
      repaid: repays.filter((r) => r.lend_id === tx.id).reduce((s, r) => s + r.amount, 0)
    }));

  outstandingBorrowings.value = all
    .filter((r) => r.kind === 'borrowing')
    .map((tx) => ({
      tx,
      repaid: borrowRepays.filter((r) => r.lend_id === tx.id).reduce((s, r) => s + r.amount, 0)
    }));
};

// -------------------------------------------------------- MCP / API tokens
const sha256Hex = async (value: string) => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
};

export const listApiTokens = async (): Promise<{ data?: ApiToken[]; error?: string }> => {
  const { data, error } = await supabase
    .from('ft_api_tokens')
    .select('id, name, created_at, last_used_at')
    .order('created_at', { ascending: false });

  if (error) return { error: error.message };
  return { data: data as ApiToken[] };
};

export const createApiToken = async (name: string): Promise<{ token?: string; error?: string }> => {
  if (!state.userId) return { error: 'Not signed in' };
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = `ftk_${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
  const { error } = await supabase
    .from('ft_api_tokens')
    .insert({ user_id: state.userId, name: name.trim(), token_hash: await sha256Hex(token) });

  if (error) return { error: error.message };
  return { token };
};

export const deleteApiToken = async (id: string): Promise<{ error?: string }> => {
  const { error } = await supabase.from('ft_api_tokens').delete().eq('id', id);
  return error ? { error: error.message } : {};
};

// ------------------------------------------------------------------- session
export const bootstrap = async () => {
  const { data } = await supabase.auth.getSession();
  const user = data.session?.user;

  if (!user) {
    session.value = null;
    state.ready = true;
    return;
  }

  session.value = { id: user.id, email: user.email ?? '' };
  state.userId = user.id;
  state.email = user.email ?? '';
  state.viewMonth = currentMonth();

  await loadSettings();
  await loadCategories();
  await loadAccounts();
  await detectSchemaV3();
  await detectSchemaV4();
  await Promise.all([
    loadRecurring(),
    loadMonth(currentMonth()),
    loadKnownMonths(),
    loadLendings(),
    loadBills(),
    loadGoals(),
    loadBalanceTxs(),
    loadInvestments()
  ]);
  await loadSuggestions();

  state.ready = true;
};

export const signIn = async (email: string, password: string) => {
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) return error.message;

  await bootstrap();
  return null;
};

export const signOut = async () => {
  await supabase.auth.signOut();
  session.value = null;
  state.months = {};
  state.categories = [];
  state.accounts = [];
  state.bills = [];
  state.goals = [];
  state.balanceTxs = [];
  state.investTxs = [];
  state.recurring = [];
  state.settings = { ...DEFAULT_SETTINGS };
  state.schemaV2Ready = true;
  state.schemaV3Ready = false;
  state.schemaV4Ready = false;
  state.userId = '';
  state.email = '';
  state.viewMonth = currentMonth();
  state.error = '';
  knownMonths.value = [];
  suggestions.value = [];
  categoryUsage.value = {};
  outstandingLendings.value = [];
  outstandingBorrowings.value = [];
  setCurrency('INR');
};
