-- Finance tracker v3 schema: investment withdrawals (with charges), transaction -> goal links,
-- monthly savings target, recurring items remembering which account they use.
--
-- Run once in Supabase dashboard -> SQL Editor -> New query -> paste -> Run (after schema_v2.sql).
-- Additive: no existing row is changed.

-- ------------------------------------------------------ transactions: new kind
-- 'withdrawal' = money taken OUT of an investment and received into an account.
--   amount = gross amount redeemed, fee = charges (exit load, brokerage, tax...).
--   The account receives (amount - fee).
alter table public.ft_transactions drop constraint if exists ft_transactions_kind_check;
alter table public.ft_transactions
  add constraint ft_transactions_kind_check
  check (kind in ('expense', 'income', 'investment', 'lending', 'repayment', 'transfer', 'withdrawal'));

alter table public.ft_transactions
  add column if not exists fee numeric(14, 2) not null default 0 check (fee >= 0),
  add column if not exists goal_id uuid references public.ft_goals (id) on delete set null;

create index if not exists ft_tx_goal_idx on public.ft_transactions (goal_id);
create index if not exists ft_tx_kind_date_idx on public.ft_transactions (user_id, kind, occurred_on desc);

-- ------------------------------------------------------------------- settings
alter table public.ft_settings
  add column if not exists monthly_savings_target numeric(14, 2);

-- ------------------------------------------------------------------ recurring
alter table public.ft_recurring
  add column if not exists account_id uuid references public.ft_accounts (id) on delete set null;

-- ------------------------------------------------------------- MCP read-only RPC
-- Same contract as v2 plus the new fields (account created_at so balances honour the
-- "before this account existed" rule, fee, goal_id, savings target, recurring account).
create or replace function public.ft_mcp_get_user_data(p_token text)
returns jsonb
language plpgsql
security definer set search_path = ''
as $$
declare
  v_user uuid;
  v_hash text;
  v_result jsonb;
begin
  if p_token is null or length(p_token) < 20 then
    return null;
  end if;

  v_hash := encode(extensions.digest(p_token, 'sha256'), 'hex');

  update public.ft_api_tokens
     set last_used_at = now()
   where token_hash = v_hash
  returning user_id into v_user;

  if v_user is null then
    return null;
  end if;

  select jsonb_build_object(
    'settings', coalesce((
      select jsonb_build_object(
        'currency', s.currency,
        'monthly_budget', s.monthly_budget,
        'monthly_income_target', s.monthly_income_target,
        'monthly_savings_target', s.monthly_savings_target
      )
      from public.ft_settings s where s.user_id = v_user
    ), jsonb_build_object('currency', 'INR')),
    'categories', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'kind', c.kind, 'archived', c.archived))
      from public.ft_categories c where c.user_id = v_user
    ), '[]'::jsonb),
    'accounts', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.id, 'name', a.name, 'type', a.type, 'purpose', a.purpose,
        'opening_balance', a.opening_balance, 'credit_limit', a.credit_limit,
        'due_day', a.due_day, 'is_default_expense', a.is_default_expense,
        'is_default_income', a.is_default_income, 'archived', a.archived,
        'created_at', a.created_at
      ) order by a.sort, a.created_at)
      from public.ft_accounts a where a.user_id = v_user
    ), '[]'::jsonb),
    'bills', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', b.id, 'name', b.name, 'kind', b.kind, 'amount', b.amount,
        'account_id', b.account_id, 'frequency', b.frequency,
        'due_day', b.due_day, 'due_month', b.due_month,
        'active', b.active, 'note', b.note
      ) order by b.due_day)
      from public.ft_bills b where b.user_id = v_user
    ), '[]'::jsonb),
    'goals', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', g.id, 'name', g.name, 'category', g.category,
        'target', g.target, 'saved', g.saved, 'account_id', g.account_id,
        'deadline', g.deadline, 'note', g.note
      ) order by g.created_at)
      from public.ft_goals g where g.user_id = v_user
    ), '[]'::jsonb),
    'recurring', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id, 'label', r.label, 'kind', r.kind, 'category_id', r.category_id,
        'amount', r.amount, 'every_n_months', r.every_n_months,
        'day_of_month', r.day_of_month, 'active', r.active, 'account_id', r.account_id
      ))
      from public.ft_recurring r where r.user_id = v_user
    ), '[]'::jsonb),
    'transactions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'occurred_on', t.occurred_on, 'kind', t.kind,
        'category_id', t.category_id, 'account_id', t.account_id,
        'to_account_id', t.to_account_id, 'goal_id', t.goal_id, 'note', t.note,
        'qty', t.qty, 'amount', t.amount, 'fee', t.fee, 'person', t.person,
        'lend_id', t.lend_id, 'imported', t.imported
      ) order by t.occurred_on desc, t.created_at desc)
      from public.ft_transactions t where t.user_id = v_user
    ), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;

revoke all on function public.ft_mcp_get_user_data(text) from public;
grant execute on function public.ft_mcp_get_user_data(text) to anon, authenticated;
