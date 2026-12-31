// /api/mcp - Read-only Model Context Protocol (MCP) server for the Money phone app.
// Connects ChatGPT (Settings -> Apps & Connectors -> Create -> "No authentication"):
//   https://<your-vercel-app>/api/mcp?token=<ftk_...>
// or any MCP client (Claude, Cursor, etc.) with header:
//   Authorization: Bearer <ftk_...>

type JsonRpcId = string | number | null;

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: JsonRpcId;
  method: string;
  params?: Record<string, unknown>;
}

interface RawAccount {
  id: string;
  name: string;
  type: 'cash' | 'bank' | 'credit_card';
  purpose: string;
  opening_balance: number;
  credit_limit: number | null;
  due_day: number | null;
  is_default_expense: boolean;
  is_default_income: boolean;
  archived: boolean;
  created_at?: string;
}

interface RawBill {
  id: string;
  name: string;
  kind: string;
  amount: number;
  account_id: string | null;
  frequency: 'monthly' | 'yearly';
  due_day: number;
  due_month: number | null;
  active: boolean;
  note: string;
}

interface RawGoal {
  id: string;
  name: string;
  category: string;
  target: number;
  saved: number;
  account_id: string | null;
  deadline: string | null;
  note: string;
}

interface RawCategory {
  id: string;
  name: string;
  kind: string;
  archived: boolean;
}

interface RawTx {
  id: string;
  occurred_on: string;
  kind: 'expense' | 'income' | 'investment' | 'lending' | 'repayment' | 'transfer' | 'withdrawal';
  category_id: string | null;
  account_id: string | null;
  to_account_id: string | null;
  goal_id?: string | null;
  fee?: number;
  note: string;
  qty: number;
  amount: number;
  person: string | null;
  lend_id: string | null;
  imported: boolean;
}

interface PhoneUserData {
  settings: {
    currency?: string;
    monthly_budget?: number | null;
    monthly_income_target?: number | null;
    monthly_savings_target?: number | null;
  };
  categories: RawCategory[];
  accounts: RawAccount[];
  bills: RawBill[];
  goals: RawGoal[];
  recurring: unknown[];
  transactions: RawTx[];
}

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, Mcp-Session-Id, Mcp-Protocol-Version, Accept',
  'Access-Control-Expose-Headers': 'Mcp-Session-Id'
};

const SUPPORTED_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

const SERVER_INSTRUCTIONS = `Read-only access to the user's personal finance data from their Money mobile app:
daily/monthly expenses, income, investments, lendings & repayments, accounts (Cash, banks like Kotak & Axis, credit cards)
with live balances, recurring bills/subscriptions with due dates, savings goals (emergency fund, trips, purchases),
the all-time investment portfolio (with withdrawals and charges), and monthly income / spending / savings targets.
Start with get_financial_overview. Balances honour that each account only reflects entries dated on/after the day it
was set up. Withdrawals from investments pay charges (the account receives amount minus charges).`;

const r2 = (n: number) => Math.round(n * 100) / 100;

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS_HEADERS, ...headers }
  });

const bearer = (request: Request) => {
  const h = request.headers.get('authorization') ?? '';
  return h.toLowerCase().startsWith('bearer ') ? h.slice(7).trim() : undefined;
};

const supabaseConfig = () => {
  const url = process.env.FT_SUPABASE_URL || process.env.OCULAR_SUPABASE_URL || process.env.SUPABASE_URL;
  const anonKey =
    process.env.FT_SUPABASE_ANON_KEY || process.env.OCULAR_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
  if (!url || !anonKey) throw new Error('Supabase URL / anon key not configured on server');
  return { url: url.replace(/\/$/, ''), anonKey };
};

const loadPhoneUserData = async (token: string): Promise<PhoneUserData> => {
  const { url, anonKey } = supabaseConfig();
  const res = await fetch(`${url}/rest/v1/rpc/ft_mcp_get_user_data`, {
    method: 'POST',
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${anonKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ p_token: token })
  });

  if (!res.ok) throw new Error(`Supabase RPC error (${res.status})`);
  const data = (await res.json()) as PhoneUserData | null;
  if (!data) throw Object.assign(new Error('Invalid or revoked access token'), { status: 401 });
  return data;
};

const buildView = (raw: PhoneUserData, now = new Date()) => {
  const currency = raw.settings?.currency ?? 'INR';
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const currentYm = today.slice(0, 7);

  const catMap = new Map((raw.categories ?? []).map((c) => [c.id, c.name]));
  const accMap = new Map((raw.accounts ?? []).map((a) => [a.id, a]));
  const txs = (raw.transactions ?? []).map((t) => ({ ...t, amount: Number(t.amount) }));

  // Live account balances. Same rules as the app: an entry dated BEFORE the account was set up is
  // already part of its opening balance, so it must not change the balance again.
  const balances: Record<string, number> = {};
  const since: Record<string, string> = {};
  const localDate = (iso?: string) => {
    if (!iso) return '';
    const d = new Date(iso);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  for (const a of raw.accounts ?? []) {
    balances[a.id] = Number(a.opening_balance ?? 0);
    since[a.id] = localDate(a.created_at);
  }
  const apply = (id: string | null | undefined, date: string, delta: number) => {
    if (!id || !(id in balances)) return;
    if (since[id] && date < since[id]) return;
    const acc = accMap.get(id);
    balances[id] += acc?.type === 'credit_card' ? -delta : delta;
  };
  for (const t of txs) {
    const fee = Number(t.fee ?? 0);
    if (t.kind === 'income' || t.kind === 'repayment') apply(t.account_id, t.occurred_on, t.amount);
    else if (t.kind === 'withdrawal') apply(t.account_id, t.occurred_on, t.amount - fee);
    else if (t.kind === 'expense' || t.kind === 'investment' || t.kind === 'lending')
      apply(t.account_id, t.occurred_on, -t.amount);
    else if (t.kind === 'transfer') {
      apply(t.account_id, t.occurred_on, -t.amount);
      apply(t.to_account_id, t.occurred_on, t.amount);
    }
  }

  const isSavingsAcc = (id: string | null | undefined) => {
    const p = id ? accMap.get(id)?.purpose : undefined;
    return p === 'emergency_fund' || p === 'savings';
  };

  // Investment position, all time (cost basis)
  const portfolio = () => {
    const funds = new Map<string, { invested: number; withdrawn: number; charges: number }>();
    for (const t of txs) {
      if (t.kind !== 'investment' && t.kind !== 'withdrawal') continue;
      const name = (t.category_id && catMap.get(t.category_id)) || 'Uncategorised';
      const f = funds.get(name) ?? { invested: 0, withdrawn: 0, charges: 0 };
      if (t.kind === 'investment') f.invested += t.amount;
      else {
        f.withdrawn += t.amount;
        f.charges += Number(t.fee ?? 0);
      }
      funds.set(name, f);
    }
    const rows = [...funds.entries()]
      .map(([name, f]) => ({
        name,
        invested: r2(f.invested),
        withdrawn: r2(f.withdrawn),
        charges: r2(f.charges),
        holding: r2(Math.max(0, f.invested - f.withdrawn))
      }))
      .sort((a, b) => b.holding - a.holding);
    return {
      note: 'All-time. holding = invested minus withdrawn (cost basis). A withdrawal pays charges; the account receives amount minus charges.',
      invested: r2(rows.reduce((s, f) => s + f.invested, 0)),
      withdrawn: r2(rows.reduce((s, f) => s + f.withdrawn, 0)),
      chargesPaid: r2(rows.reduce((s, f) => s + f.charges, 0)),
      stillInvested: r2(rows.reduce((s, f) => s + f.holding, 0)),
      funds: rows
    };
  };

  const accounts = () =>
    (raw.accounts ?? [])
      .filter((a) => !a.archived)
      .map((a) => ({
        name: a.name,
        type: a.type,
        purpose: a.purpose,
        balance: r2(balances[a.id] ?? 0),
        ...(a.type === 'credit_card'
          ? { balanceMeaning: 'amount owed', creditLimit: a.credit_limit, billDueDay: a.due_day }
          : {}),
        defaultFor: [a.is_default_expense ? 'expenses' : null, a.is_default_income ? 'income' : null].filter(Boolean)
      }));

  const summarizeMonth = (ym: string) => {
    const rows = txs.filter((t) => t.occurred_on.startsWith(ym));
    const sumKind = (k: RawTx['kind']) => rows.filter((t) => t.kind === k).reduce((s, t) => s + t.amount, 0);
    const income = sumKind('income');
    const expense = sumKind('expense');
    const investment = sumKind('investment');
    const savedToAccounts = rows
      .filter((t) => t.kind === 'transfer' && isSavingsAcc(t.to_account_id) && !isSavingsAcc(t.account_id))
      .reduce((s, t) => s + t.amount, 0);
    const saved = investment + savedToAccounts;
    const lent = sumKind('lending');
    const recovered = sumKind('repayment');
    return {
      month: ym,
      income: r2(income),
      expense: r2(expense),
      investment: r2(investment),
      savedToEmergencyOrSavingsAccounts: r2(savedToAccounts),
      totalSavedOrInvested: r2(saved),
      withdrawnFromInvestments: r2(sumKind('withdrawal')),
      lent: r2(lent),
      recovered: r2(recovered),
      leftAfterSpending: r2(income - expense),
      leftOverAfterSpendingAndSaving: r2(income - expense - saved),
      count: rows.length
    };
  };

  const breakdown = (opts: { month?: string; year?: number; kind?: string } = {}) => {
    const kind = opts.kind ?? 'expense';
    const prefix = opts.month ?? (opts.year ? String(opts.year) : currentYm);
    const rows = txs.filter((t) => t.kind === kind && t.occurred_on.startsWith(prefix));
    const total = rows.reduce((s, t) => s + t.amount, 0);
    const byCat = new Map<string, { amount: number; count: number }>();

    for (const t of rows) {
      const name = (t.category_id && catMap.get(t.category_id)) || 'Uncategorised';
      const cur = byCat.get(name) ?? { amount: 0, count: 0 };
      cur.amount += t.amount;
      cur.count += 1;
      byCat.set(name, cur);
    }

    return {
      period: prefix,
      kind,
      currency,
      total: r2(total),
      categories: [...byCat.entries()]
        .map(([category, v]) => ({
          category,
          total: r2(v.amount),
          sharePct: total ? Math.round((v.amount / total) * 100) : 0,
          count: v.count
        }))
        .sort((a, b) => b.total - a.total)
    };
  };

  const bills = (withinDays = 400) => {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const nextDate = (b: RawBill) => {
      for (let i = 0; i < 24; i++) {
        const y = start.getFullYear() + Math.floor((start.getMonth() + i) / 12);
        const m = (start.getMonth() + i) % 12;
        if (b.frequency === 'yearly' && m !== (b.due_month ?? 0)) continue;
        const dim = new Date(y, m + 1, 0).getDate();
        const d = new Date(y, m, Math.min(b.due_day, dim));
        if (d >= start) return d;
      }
      return start;
    };

    const active = (raw.bills ?? []).filter((b) => b.active);
    const monthlyTotal = active.reduce((s, b) => s + (b.frequency === 'yearly' ? Number(b.amount) / 12 : Number(b.amount)), 0);

    const upcoming = active
      .map((b) => {
        const d = nextDate(b);
        const daysLeft = Math.round((d.getTime() - start.getTime()) / 86_400_000);
        const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        return {
          name: b.name,
          kind: b.kind,
          amount: r2(Number(b.amount)),
          frequency: b.frequency,
          nextDueDate: iso,
          daysLeft,
          chargedTo: b.account_id ? accMap.get(b.account_id)?.name ?? null : null,
          note: b.note || undefined
        };
      })
      .filter((u) => u.daysLeft <= withinDays)
      .sort((a, b) => a.daysLeft - b.daysLeft);

    return { currency, monthlyRecurringTotal: r2(monthlyTotal), upcoming };
  };

  const goalsAndTargets = () => {
    const thisMonth = summarizeMonth(currentYm);
    const incTarget = raw.settings?.monthly_income_target ? Number(raw.settings.monthly_income_target) : null;
    const spendBudget = raw.settings?.monthly_budget ? Number(raw.settings.monthly_budget) : null;
    const savingsTarget = raw.settings?.monthly_savings_target ? Number(raw.settings.monthly_savings_target) : null;

    // entries linked to a goal count toward it on top of its manual amount
    const linked: Record<string, number> = {};
    for (const t of txs) {
      if (!t.goal_id) continue;
      if (t.kind === 'investment' || t.kind === 'transfer') linked[t.goal_id] = (linked[t.goal_id] ?? 0) + t.amount;
      else if (t.kind === 'withdrawal') linked[t.goal_id] = (linked[t.goal_id] ?? 0) - t.amount;
    }

    return {
      currency,
      monthlyIncomeTarget: incTarget,
      monthlySpendingBudget: spendBudget,
      monthlySavingsTarget: savingsTarget,
      thisMonth: {
        ...thisMonth,
        incomeTargetProgressPct: incTarget ? Math.round((thisMonth.income / incTarget) * 100) : null,
        spendingBudgetUsedPct: spendBudget ? Math.round((thisMonth.expense / spendBudget) * 100) : null,
        savingsTargetProgressPct: savingsTarget ? Math.round((thisMonth.totalSavedOrInvested / savingsTarget) * 100) : null
      },
      goals: (raw.goals ?? []).map((g) => {
        const target = Number(g.target);
        const saved = Math.max(0, Number(g.saved) + (linked[g.id] ?? 0));
        const remaining = Math.max(0, target - saved);
        return {
          name: g.name,
          category: g.category,
          target: r2(target),
          saved: r2(saved),
          remaining: r2(remaining),
          percent: target > 0 ? Math.round((saved / target) * 100) : 0,
          deadline: g.deadline,
          account: g.account_id ? accMap.get(g.account_id)?.name ?? null : null,
          note: g.note || undefined
        };
      })
    };
  };

  const lending = () => {
    const repays = txs.filter((t) => t.kind === 'repayment');
    const items = txs
      .filter((t) => t.kind === 'lending')
      .map((l) => {
        const repaid = repays.filter((r) => r.lend_id === l.id).reduce((s, r) => s + r.amount, 0);
        return {
          person: l.person || l.note,
          date: l.occurred_on,
          lent: r2(l.amount),
          repaid: r2(repaid),
          remaining: r2(Math.max(0, l.amount - repaid))
        };
      });
    const open = items.filter((i) => i.remaining > 0.5);
    return {
      currency,
      totalOutstanding: r2(open.reduce((s, i) => s + i.remaining, 0)),
      open,
      settledCount: items.length - open.length
    };
  };

  const transactions = (
    opts: { from?: string; to?: string; account?: string; category?: string; kind?: string; limit?: number } = {}
  ) => {
    const accQ = opts.account?.toLowerCase();
    const catQ = opts.category?.toLowerCase();
    const filtered = txs
      .filter((t) => (!opts.from || t.occurred_on >= opts.from) && (!opts.to || t.occurred_on <= opts.to))
      .filter((t) => !opts.kind || t.kind === opts.kind)
      .filter((t) => {
        if (!accQ) return true;
        const a1 = (t.account_id && accMap.get(t.account_id)?.name.toLowerCase()) || '';
        const a2 = (t.to_account_id && accMap.get(t.to_account_id)?.name.toLowerCase()) || '';
        return a1.includes(accQ) || a2.includes(accQ);
      })
      .filter((t) => {
        if (!catQ) return true;
        const c = (t.category_id && catMap.get(t.category_id)?.toLowerCase()) || '';
        return `${c} ${t.note.toLowerCase()} ${(t.person ?? '').toLowerCase()}`.includes(catQ);
      });

    return {
      currency,
      count: filtered.length,
      totalAmount: r2(filtered.reduce((s, t) => s + t.amount, 0)),
      transactions: filtered.slice(0, Math.min(opts.limit ?? 100, 500)).map((t) => ({
        date: t.occurred_on,
        kind: t.kind,
        amount: r2(t.amount),
        category: t.category_id ? catMap.get(t.category_id) ?? null : null,
        account: t.account_id ? accMap.get(t.account_id)?.name ?? null : null,
        ...(t.to_account_id ? { toAccount: accMap.get(t.to_account_id)?.name ?? null } : {}),
        note: t.note || undefined,
        person: t.person || undefined
      }))
    };
  };

  const overview = (month?: string) => {
    const ym = month ?? currentYm;
    const monthsAvailable = [...new Set(txs.map((t) => t.occurred_on.slice(0, 7)))].sort().reverse();
    return {
      today,
      currency,
      monthsAvailable,
      month: summarizeMonth(ym),
      topExpenseCategories: breakdown({ month: ym, kind: 'expense' }).categories.slice(0, 8),
      accounts: accounts(),
      targets: goalsAndTargets(),
      investments: portfolio(),
      upcomingBills: bills(30).upcoming,
      lending: lending()
    };
  };

  const snapshot = () => {
    const monthsAvailable = [...new Set(txs.map((t) => t.occurred_on.slice(0, 7)))].sort().reverse();
    return {
      today,
      currency,
      monthlySummaries: monthsAvailable.slice(0, 12).map((ym) => ({
        ...summarizeMonth(ym),
        topCategories: breakdown({ month: ym, kind: 'expense' }).categories.slice(0, 6)
      })),
      accounts: accounts(),
      bills: bills(90),
      ...goalsAndTargets(),
      investments: portfolio(),
      lending: lending(),
      recentTransactions: transactions({ limit: 150 }).transactions
    };
  };

  return { overview, breakdown, transactions, accounts, bills, goalsAndTargets, lending, portfolio, snapshot, currency };
};

const TOOLS = [
  {
    name: 'get_financial_overview',
    title: 'Financial overview',
    description:
      'High-level summary for a month (defaults to current month): income, expenses, investments, net kept, top categories, account balances, income/spending targets, upcoming bills, goals, and lending.',
    inputSchema: {
      type: 'object',
      properties: { month: { type: 'string', description: 'Optional month in YYYY-MM format, e.g. 2026-12' } }
    }
  },
  {
    name: 'get_spending_breakdown',
    title: 'Spending / income breakdown',
    description: 'Totals per category for a month (YYYY-MM) or whole year.',
    inputSchema: {
      type: 'object',
      properties: {
        month: { type: 'string', description: 'YYYY-MM (e.g. 2026-12)' },
        year: { type: 'integer', description: 'Calendar year (e.g. 2026) if month is omitted' },
        kind: { type: 'string', enum: ['expense', 'income', 'investment', 'lending'], description: 'Defaults to expense' }
      }
    }
  },
  {
    name: 'list_transactions',
    title: 'List transactions',
    description: 'Search transactions with payment method/account, category, date range, or kind.',
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'Start date YYYY-MM-DD' },
        to: { type: 'string', description: 'End date YYYY-MM-DD' },
        account: { type: 'string', description: 'Account name contains, e.g. "kotak", "axis", "cash", "credit"' },
        category: { type: 'string', description: 'Matches category, note, or person' },
        kind: { type: 'string', enum: ['expense', 'income', 'investment', 'lending', 'repayment', 'transfer'] },
        limit: { type: 'integer', minimum: 1, maximum: 500 }
      }
    }
  },
  {
    name: 'get_accounts',
    title: 'Accounts & balances',
    description: 'Cash, banks (e.g. Kotak, Axis), and credit cards with purpose, live balance, and defaults.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'get_bills',
    title: 'Bills & subscriptions',
    description: 'Credit card bills, subscriptions, and EMIs with upcoming due dates.',
    inputSchema: {
      type: 'object',
      properties: { within_days: { type: 'integer', minimum: 1 } }
    }
  },
  {
    name: 'get_goals_and_targets',
    title: 'Goals & targets',
    description: 'Savings goals (emergency fund, trips, purchases) and monthly income/spending targets.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'get_lending',
    title: 'Lending & repayments',
    description: 'Money lent to friends and how much is still owed back.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'get_investments',
    title: 'Investment portfolio',
    description:
      'All-time investment position: total invested, withdrawn, charges paid and what is still invested, per fund.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'get_full_snapshot',
    title: 'Full data snapshot',
    description: 'Everything in one compact JSON document.',
    inputSchema: { type: 'object', properties: {} }
  }
].map((tool) => ({ ...tool, annotations: { readOnlyHint: true, openWorldHint: false } }));

const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v ? Number(v) : undefined);
const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);

const callTool = (raw: PhoneUserData, name: string, args: Record<string, unknown> = {}) => {
  const view = buildView(raw);
  switch (name) {
    case 'get_financial_overview':
      return view.overview(str(args.month));
    case 'get_spending_breakdown':
      return view.breakdown({ month: str(args.month), year: num(args.year), kind: str(args.kind) });
    case 'list_transactions':
      return view.transactions({
        from: str(args.from),
        to: str(args.to),
        account: str(args.account),
        category: str(args.category),
        kind: str(args.kind),
        limit: num(args.limit)
      });
    case 'get_accounts':
      return { currency: view.currency, accounts: view.accounts() };
    case 'get_bills':
      return view.bills(num(args.within_days));
    case 'get_goals_and_targets':
      return view.goalsAndTargets();
    case 'get_lending':
      return view.lending();
    case 'get_investments':
      return view.portfolio();
    case 'get_full_snapshot':
      return view.snapshot();
    default:
      return undefined;
  }
};

const handle = async (msg: JsonRpcRequest, getData: () => Promise<PhoneUserData>) => {
  const ok = (result: unknown) => ({ jsonrpc: '2.0', id: msg.id ?? null, result });
  const fail = (code: number, message: string) => ({ jsonrpc: '2.0', id: msg.id ?? null, error: { code, message } });

  switch (msg.method) {
    case 'initialize': {
      await getData();
      const requested = String(msg.params?.protocolVersion ?? '');
      return ok({
        protocolVersion: SUPPORTED_VERSIONS.includes(requested) ? requested : SUPPORTED_VERSIONS[1],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'money-tracker', title: 'Money Tracker', version: '2.0.0' },
        instructions: SERVER_INSTRUCTIONS
      });
    }
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok({ tools: TOOLS });
    case 'tools/call': {
      const name = String(msg.params?.name ?? '');
      const result = callTool(await getData(), name, (msg.params?.arguments as Record<string, unknown>) ?? {});
      if (result === undefined) return fail(-32602, `Unknown tool: ${name}`);
      return ok({
        content: [{ type: 'text', text: JSON.stringify(result) }],
        structuredContent: result,
        isError: false
      });
    }
    case 'resources/list':
      return ok({ resources: [] });
    case 'prompts/list':
      return ok({ prompts: [] });
    default:
      return fail(-32601, `Method not found: ${msg.method}`);
  }
};

export const OPTIONS = () => new Response(null, { status: 204, headers: CORS_HEADERS });

export const GET = () =>
  json({ error: 'This MCP server is stateless; use POST (Streamable HTTP).' }, 405, { Allow: 'POST, OPTIONS' });

export const DELETE = () => new Response(null, { status: 405, headers: { ...CORS_HEADERS, Allow: 'POST, OPTIONS' } });

export const POST = async (request: Request): Promise<Response> => {
  const token = bearer(request) ?? new URL(request.url).searchParams.get('token') ?? undefined;
  if (!token) {
    return json({ error: 'Missing access token. Use ?token=... or Authorization: Bearer ...' }, 401, {
      'WWW-Authenticate': 'Bearer'
    });
  }

  let body: JsonRpcRequest | JsonRpcRequest[];
  try {
    body = (await request.json()) as JsonRpcRequest | JsonRpcRequest[];
  } catch {
    return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400);
  }

  let cached: Promise<PhoneUserData> | undefined;
  const getData = () => (cached ??= loadPhoneUserData(token));
  const messages = Array.isArray(body) ? body : [body];

  try {
    const responses = [];
    for (const msg of messages) {
      if (msg.id === undefined || msg.method?.startsWith('notifications/')) continue;
      responses.push(await handle(msg, getData));
    }
    if (!responses.length) return new Response(null, { status: 202, headers: CORS_HEADERS });
    return json(Array.isArray(body) ? responses : responses[0]);
  } catch (err) {
    const status = (err as { status?: number })?.status ?? 500;
    const message = err instanceof Error ? err.message : 'Unknown error';
    return json(
      { jsonrpc: '2.0', id: Array.isArray(body) ? null : (body.id ?? null), error: { code: -32000, message } },
      status,
      status === 401 ? { 'WWW-Authenticate': 'Bearer' } : {}
    );
  }
};
