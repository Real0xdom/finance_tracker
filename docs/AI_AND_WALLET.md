# Wallet, goals, AI mode & MCP — setup

## 1. Database (once)

In the supabase dashboard → **SQL Editor** → run [`supabase/schema_ai.sql`](../supabase/schema_ai.sql)
(after `schema.sql`). It creates the `api_tokens` table and the read-only `mcp_get_user_data` function.

Accounts, transactions, bills, goals and targets need no extra table: they are synced as the
`finance` document in the existing `user_data` table (same row-level security as budgets).

## 2. Environment variables (Vercel → Settings → Environment Variables, and `.env` locally)

| Variable | Required | Purpose |
| --- | --- | --- |
| `OCULAR_SUPABASE_URL`, `OCULAR_SUPABASE_ANON_KEY` | yes (already set) | also used by the `/api` functions |
| `GEMINI_API_KEY` | for AI mode | https://aistudio.google.com/apikey |
| `GEMINI_MODEL` | no | defaults to `gemini-2.5-flash` |

`pnpm dev` serves `/api/*` locally (see `plugins/vite-plugin-dev-api`), so AI mode works in development too.

## 3. Features

- **Payment method per entry** — click any cell on the Expenses/Income page → *Add with payment method…*.
  Pick Cash / Kotak / Axis / Credit card, amount, date and note. The amount is added to the cell; the entry
  is kept in the transaction log. Deleting an entry subtracts it again.
- **Wallet & goals page** (wallet icon in the navigation):
  accounts with purpose (daily spending, emergency fund, …), balances, default account for expenses and
  for income collection; bills/subscriptions/credit card bills with due dates; savings goals with progress
  and required monthly amount; monthly income and savings targets; transaction log with quick add and
  transfers (e.g. Kotak → Axis, or paying the credit card bill).
- **AI mode** — Dashboard → ✨ icon. A chat that answers questions using all of your data (Gemini).
- **MCP server** — `https://<your-app>/api/mcp`, read-only tools:
  `get_financial_overview`, `get_spending_breakdown`, `list_transactions`, `get_accounts`, `get_bills`,
  `get_goals_and_targets`, `get_full_snapshot`.

## 4. Connect ChatGPT

1. In the app: Dashboard → AI mode → plug icon → **Generate token**, copy the connector URL
   (`https://<your-app>/api/mcp?token=ocu_…`). It is shown only once.
2. ChatGPT → Settings → Apps & Connectors → Advanced → enable **Developer mode**.
3. **Create** connector → paste the URL → Authentication: **No authentication** → create.
4. In a chat, enable the connector and ask e.g. "How much did I spend on food in August?".

Other MCP clients (Claude Desktop, Cursor, …) can use `https://<your-app>/api/mcp` with header
`Authorization: Bearer ocu_…`. Revoke tokens any time from the same dialog.

> ChatGPT can only reach a public URL, so connect it to the deployed Vercel app, not `localhost`.
