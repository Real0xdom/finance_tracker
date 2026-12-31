import { categoryTotals, observations, summarize, topExpenses } from './analytics';
import { monthLabel, shiftMonth, todayISO } from './format';
import {
  accountBalances,
  accountById,
  activeAccounts,
  categoryById,
  knownMonths,
  loadMonth,
  outstandingLendings,
  effectiveGoal,
  portfolio,
  store,
  txOf
} from './store';
import { goalProgress, monthlyBillTotal, upcomingBills } from './wallet';
import type { ChatMessage } from './types';

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';
const MODEL = 'gemini-3.5-flash-lite';

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Build a compact factual brief for one month. Every number Gemini is allowed to
 * quote appears here, so it summarises and advises rather than inventing figures.
 */
const brief = (ym: string) => {
  const prev = shiftMonth(ym, -1);
  const s = summarize(ym);
  const cats = categoryTotals(ym, 'expense');
  const cur = store.settings.currency;

  const lines = [
    `Month: ${monthLabel(ym)}. Currency: ${cur}.`,
    `Income ${Math.round(s.income)}, expenses ${Math.round(s.expense)}, left after spending ${Math.round(s.net)}. Put aside (investments + emergency/savings transfers) ${Math.round(s.saved)}, of which invested ${Math.round(s.investment)}. Left over after spending and saving ${Math.round(s.leftover)}.`,
    `Lent out ${Math.round(s.lent)} (expected back, not an expense). Recovered ${Math.round(s.recovered)}.`,
    `${s.count} entries over ${s.days} days, averaging ${Math.round(s.perDay)} per day.`,
    '',
    'Expenses by category:',
    ...cats.map((c) => `- ${c.name}: ${Math.round(c.amount)} (${Math.round(c.share * 100)}%, ${c.count} entries)`),
    '',
    'Largest individual expenses:',
    ...topExpenses(ym, 6).map((t) => `- ${t.note || 'unnamed'}: ${Math.round(t.amount)} on ${t.occurred_on}`)
  ];

  const p = summarize(prev);
  if (p.count) {
    lines.push('', `Previous month (${monthLabel(prev)}): expenses ${Math.round(p.expense)}, income ${Math.round(p.income)}.`);
  }

  if (store.settings.monthly_budget) {
    lines.push('', `The user's monthly spending target is ${store.settings.monthly_budget}.`);
  }

  if (store.settings.monthly_income_target) {
    lines.push(`The user's monthly income target is ${store.settings.monthly_income_target}.`);
  }

  return lines.join('\n');
};

const SUMMARY_PROMPT = [
  'You are a blunt, practical personal-finance analyst for a single user in India.',
  'Using ONLY the figures provided, write a short analysis.',
  'Format: 3 to 5 single-sentence bullets starting with "- ", then one final line starting with "Do this: " naming one concrete action.',
  'Rules: quote only numbers present in the data; never invent categories or amounts.',
  'Treat investments as savings, not spending. Treat lent money as recoverable, not spending.',
  'Be specific about which category to cut and by how much. No preamble, no disclaimers, no markdown headings.'
].join(' ');

const CHAT_PROMPT = `You are a friendly, sharp personal finance assistant inside the user's mobile budgeting app "Money".
You have read-only access to the user's complete finance data, provided below as JSON.
Rules:
- Base every number strictly on the data. If something isn't in the data, say so clearly instead of guessing.
- Format amounts clearly in the user's currency (e.g. ₹12,500 for INR).
- Keep replies mobile-friendly and concise: short paragraphs, bullet points, and compact markdown tables when comparing numbers.
- Treat investments as wealth/savings (not spending) and lent money as recoverable (not spending).
- Give practical, specific suggestions (budget pacing, upcoming bills/card due dates, savings goals, income target gap, account usage).`;

export interface AnalysisResult {
  text: string;
  source: 'gemini' | 'local';
  error?: string;
}

/** Local fallback: the same observations the analysis tab shows without a key. */
const localAnalysis = (ym: string): AnalysisResult => ({
  text: observations(ym, shiftMonth(ym, -1))
    .map((o) => `- ${o}`)
    .join('\n'),
  source: 'local'
});

export const analyseMonth = async (ym: string): Promise<AnalysisResult> => {
  const key = store.settings.gemini_api_key?.trim();
  if (!key) return localAnalysis(ym);

  if (!summarize(ym).count) {
    return { text: '- No entries for this month yet.', source: 'local' };
  }

  try {
    const res = await fetch(`${ENDPOINT}/${MODEL}:generateContent?key=${encodeURIComponent(key)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SUMMARY_PROMPT }] },
        contents: [{ role: 'user', parts: [{ text: brief(ym) }] }],
        generationConfig: { temperature: 0.4, maxOutputTokens: 500 }
      })
    });

    if (!res.ok) {
      const detail = await res.text();
      const message = res.status === 400 || res.status === 403 ? 'Gemini rejected the API key.' : `Gemini error ${res.status}.`;
      console.error('gemini', res.status, detail);
      return { ...localAnalysis(ym), error: `${message} Showing local analysis instead.` };
    }

    const json = await res.json();
    const text: string = json?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? '').join('') ?? '';

    if (!text.trim()) return { ...localAnalysis(ym), error: 'Gemini returned nothing. Showing local analysis.' };

    return { text: text.trim(), source: 'gemini' };
  } catch (e) {
    console.error(e);
    return { ...localAnalysis(ym), error: 'Could not reach Gemini. Showing local analysis.' };
  }
};

/** Build a complete, compact JSON snapshot of the phone app's data for AI Chat. */
const buildChatSnapshot = async () => {
  // Ensure recent months (up to 6) are loaded so multi-month questions work
  const monthsToLoad = knownMonths.value.slice(0, 6);
  await Promise.all(monthsToLoad.map((m) => loadMonth(m)));

  const monthly = monthsToLoad.map((ym) => {
    const s = summarize(ym);
    return {
      month: ym,
      label: monthLabel(ym),
      income: r2(s.income),
      expense: r2(s.expense),
      investment: r2(s.investment),
      saved: r2(s.saved),
      leftover: r2(s.leftover),
      withdrawn: r2(s.withdrawn),
      lent: r2(s.lent),
      recovered: r2(s.recovered),
      net: r2(s.net),
      perDay: r2(s.perDay),
      categories: categoryTotals(ym, 'expense').map((c) => ({
        name: c.name,
        amount: r2(c.amount),
        sharePct: Math.round(c.share * 100),
        count: c.count
      }))
    };
  });

  const allLoadedTxs = monthsToLoad
    .flatMap((m) => txOf(m))
    .sort((a, b) => b.occurred_on.localeCompare(a.occurred_on) || b.created_at.localeCompare(a.created_at));

  const recentTransactions = allLoadedTxs.slice(0, 120).map((t) => ({
    date: t.occurred_on,
    kind: t.kind,
    amount: r2(t.amount),
    category: categoryById(t.category_id)?.name ?? null,
    account: accountById(t.account_id)?.name ?? null,
    ...(t.to_account_id ? { toAccount: accountById(t.to_account_id)?.name ?? null } : {}),
    note: t.note || undefined,
    person: t.person || undefined
  }));

  const accounts = activeAccounts.value.map((a) => ({
    name: a.name,
    type: a.type,
    purpose: a.purpose,
    balance: r2(accountBalances.value[a.id] ?? 0),
    ...(a.type === 'credit_card' ? { balanceMeaning: 'amount owed', creditLimit: a.credit_limit, dueDay: a.due_day } : {}),
    defaultFor: [a.is_default_expense ? 'expenses' : null, a.is_default_income ? 'income' : null].filter(Boolean)
  }));

  const bills = {
    monthlyRecurringTotal: r2(monthlyBillTotal(store.bills)),
    upcoming: upcomingBills(store.bills, 60).map((u) => ({
      name: u.bill.name,
      kind: u.bill.kind,
      amount: r2(u.bill.amount),
      frequency: u.bill.frequency,
      nextDueDate: u.date,
      daysLeft: u.daysLeft,
      chargedTo: accountById(u.bill.account_id)?.name ?? null
    }))
  };

  const goals = store.goals.map(effectiveGoal).map((g) => {
    const p = goalProgress(g);
    return {
      name: g.name,
      category: g.category,
      target: r2(g.target),
      saved: r2(g.saved),
      remaining: r2(p.remaining),
      percent: Math.round(p.percent),
      deadline: g.deadline,
      neededPerMonth: p.perMonthNeeded !== undefined ? r2(p.perMonthNeeded) : undefined,
      account: accountById(g.account_id)?.name ?? null
    };
  });

  const openLendings = outstandingLendings.value
    .filter((l) => l.tx.amount - l.repaid > 0.5)
    .map((l) => ({
      person: l.tx.person || l.tx.note,
      lent: r2(l.tx.amount),
      repaid: r2(l.repaid),
      remaining: r2(l.tx.amount - l.repaid),
      date: l.tx.occurred_on
    }));

  return {
    today: todayISO(),
    currency: store.settings.currency,
    targets: {
      monthlySpendingBudget: store.settings.monthly_budget,
      monthlyIncomeTarget: store.settings.monthly_income_target,
      monthlySavingsTarget: store.settings.monthly_savings_target
    },
    accounts,
    bills,
    goals,
    investmentPortfolio: {
      note: 'All-time. holding = invested minus withdrawn (cost basis). Withdrawals pay charges; the account receives amount minus charges.',
      invested: r2(portfolio.value.invested),
      withdrawn: r2(portfolio.value.withdrawn),
      chargesPaid: r2(portfolio.value.fees),
      stillInvested: r2(portfolio.value.holding),
      funds: portfolio.value.funds.map((f) => ({
        name: f.name,
        invested: r2(f.invested),
        withdrawn: r2(f.withdrawn),
        charges: r2(f.fees),
        holding: r2(f.holding)
      }))
    },
    openLendings,
    months: monthly,
    recentTransactions
  };
};

/** Conversational AI mode inside the Analysis tab. */
export const chatWithFinance = async (messages: ChatMessage[]): Promise<{ reply?: string; error?: string }> => {
  const key = store.settings.gemini_api_key?.trim();
  if (!key) return { error: 'Add your Google Gemini API key in Settings to use AI Chat.' };

  // Merge consecutive same-role turns (Gemini requires alternating user / model)
  const merged = messages
    .filter((m) => m.content.trim())
    .slice(-24)
    .reduce<ChatMessage[]>((acc, m) => {
      const last = acc[acc.length - 1];
      if (last?.role === m.role) last.content += `\n\n${m.content}`;
      else acc.push({ role: m.role, content: m.content });
      return acc;
    }, []);

  if (!merged.length || merged[merged.length - 1].role !== 'user') return { error: 'Please enter a question.' };

  try {
    const snapshot = await buildChatSnapshot();

    const res = await fetch(`${ENDPOINT}/${MODEL}:generateContent?key=${encodeURIComponent(key)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: `${CHAT_PROMPT}\n\nFINANCE DATA (JSON):\n${JSON.stringify(snapshot)}` }]
        },
        contents: merged.map((m) => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: m.content }]
        })),
        generationConfig: { temperature: 0.4, maxOutputTokens: 1200 }
      })
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      console.error('gemini chat', res.status, detail);
      if (res.status === 400 || res.status === 403) return { error: 'Gemini rejected your API key. Check Settings.' };
      if (res.status === 429) return { error: 'Rate limit reached on Gemini free tier. Try again in a moment.' };
      return { error: `Gemini error (HTTP ${res.status}).` };
    }

    const json = await res.json();
    const reply: string =
      json?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? '').join('').trim() ?? '';

    return { reply: reply || 'Sorry, I could not generate an answer.' };
  } catch (e) {
    console.error(e);
    return { error: 'Could not reach Gemini. Check your internet connection.' };
  }
};

/** Cheap key check used by the settings screen. */
export const verifyKey = async (key: string) => {
  try {
    const res = await fetch(`${ENDPOINT}/${MODEL}:generateContent?key=${encodeURIComponent(key)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: 'Reply with the single word: ok' }] }],
        generationConfig: { maxOutputTokens: 10 }
      })
    });

    if (res.ok) return null;
    const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    return body?.error?.message ?? `Key rejected (HTTP ${res.status}).`;
  } catch {
    return 'Could not reach Gemini.';
  }
};
