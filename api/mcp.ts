// /api/mcp - read-only Model Context Protocol server (Streamable HTTP, stateless, JSON responses).
// Connect from ChatGPT (Settings -> Connectors -> Create, "No authentication"):
//   https://<your-app>/api/mcp?token=<personal access token>
// or from any MCP client with header "Authorization: Bearer <personal access token>".
import { createFinanceView } from './_lib/finance-view.js';
import { CORS_HEADERS, HttpError, bearer, json, loadUserDataWithToken } from './_lib/http.js';
import type { RawUserData } from './_lib/finance-view.js';

type JsonRpcId = string | number | null;

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: JsonRpcId;
  method: string;
  params?: Record<string, unknown>;
}

const SUPPORTED_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

const SERVER_INSTRUCTIONS = `Read-only access to the user's personal finances from the Ocular budgeting app:
monthly income/expense budgets per category, accounts (cash, banks, credit cards) with balances,
a transaction log with payment methods, recurring bills/subscriptions with due dates,
savings goals and monthly income/savings targets. Start with get_financial_overview.`;

const yearProp = { type: 'integer', description: 'Calendar year, e.g. 2026. Defaults to the current year.' };

const TOOLS = [
  {
    name: 'get_financial_overview',
    title: 'Financial overview',
    description:
      'High level summary: yearly totals and monthly income/expenses, top expense categories, account balances, ' +
      'this month vs. income/savings targets, goals and bills due in the next 30 days.',
    inputSchema: { type: 'object', properties: { year: yearProp } }
  },
  {
    name: 'get_spending_breakdown',
    title: 'Spending / income breakdown',
    description: 'Totals per category and budget line for a year, or for a single month.',
    inputSchema: {
      type: 'object',
      properties: {
        year: yearProp,
        month: { type: 'integer', minimum: 1, maximum: 12, description: 'Month 1-12. Omit for the whole year.' },
        type: { type: 'string', enum: ['expenses', 'income'], description: 'Defaults to expenses.' }
      }
    }
  },
  {
    name: 'list_transactions',
    title: 'List transactions',
    description:
      'Detailed transaction log with payment method/account. Filter by date range, account name, category text or kind.',
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'Start date yyyy-mm-dd (inclusive)' },
        to: { type: 'string', description: 'End date yyyy-mm-dd (inclusive)' },
        account: { type: 'string', description: 'Account name contains, e.g. "kotak" or "credit"' },
        category: { type: 'string', description: 'Matches category, budget line or note text' },
        kind: { type: 'string', enum: ['expense', 'income', 'transfer'] },
        limit: { type: 'integer', minimum: 1, maximum: 500, description: 'Defaults to 100' }
      }
    }
  },
  {
    name: 'get_accounts',
    title: 'Accounts & balances',
    description: 'Cash, bank and credit card accounts with purpose (daily spending, emergency fund, ...) and balances.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'get_bills',
    title: 'Bills & subscriptions',
    description: 'Recurring bills, credit card payments and subscriptions with their next due dates.',
    inputSchema: {
      type: 'object',
      properties: { within_days: { type: 'integer', minimum: 1, description: 'Only bills due within N days' } }
    }
  },
  {
    name: 'get_goals_and_targets',
    title: 'Goals & targets',
    description: 'Savings goals (emergency fund, trips, purchases) with progress, and monthly income/savings targets.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'get_full_snapshot',
    title: 'Full data snapshot',
    description:
      'Everything in one compact JSON document (all years, categories, accounts, bills, goals, recent transactions).',
    inputSchema: { type: 'object', properties: {} }
  }
].map((tool) => ({ ...tool, annotations: { readOnlyHint: true, openWorldHint: false } }));

const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v ? Number(v) : undefined);
const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);

const callTool = (raw: RawUserData, name: string, args: Record<string, unknown> = {}) => {
  const view = createFinanceView(raw);

  switch (name) {
    case 'get_financial_overview':
      return view.overview(num(args.year));
    case 'get_spending_breakdown':
      return view.breakdown({
        year: num(args.year),
        month: num(args.month),
        type: args.type === 'income' ? 'income' : 'expenses'
      });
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
      return { currency: view.currency, ...view.bills(num(args.within_days)) };
    case 'get_goals_and_targets':
      return { currency: view.currency, ...view.goalsAndTargets() };
    case 'get_full_snapshot':
      return view.snapshot();
    default:
      return undefined;
  }
};

const handle = async (msg: JsonRpcRequest, getData: () => Promise<RawUserData>) => {
  const ok = (result: unknown) => ({ jsonrpc: '2.0', id: msg.id ?? null, result });
  const fail = (code: number, message: string) => ({ jsonrpc: '2.0', id: msg.id ?? null, error: { code, message } });

  switch (msg.method) {
    case 'initialize': {
      await getData(); // validates the token early so misconfigured connectors fail fast
      const requested = String(msg.params?.protocolVersion ?? '');
      return ok({
        protocolVersion: SUPPORTED_VERSIONS.includes(requested) ? requested : SUPPORTED_VERSIONS[1],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'ocular-finance', title: 'Ocular Finance', version: '1.0.0' },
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

  let cached: Promise<RawUserData> | undefined;
  const getData = () => (cached ??= loadUserDataWithToken(token));

  const messages = Array.isArray(body) ? body : [body];

  try {
    const responses = [];
    for (const msg of messages) {
      // notifications (no id) never get a response
      if (msg.id === undefined || msg.method?.startsWith('notifications/')) continue;
      responses.push(await handle(msg, getData));
    }

    if (!responses.length) return new Response(null, { status: 202, headers: CORS_HEADERS });
    return json(Array.isArray(body) ? responses : responses[0]);
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 500;
    const message = err instanceof Error ? err.message : 'Unknown error';
    // eslint-disable-next-line no-console
    if (status === 500) console.error(err);
    return json(
      { jsonrpc: '2.0', id: Array.isArray(body) ? null : (body.id ?? null), error: { code: -32000, message } },
      status,
      status === 401 ? { 'WWW-Authenticate': 'Bearer' } : {}
    );
  }
};
