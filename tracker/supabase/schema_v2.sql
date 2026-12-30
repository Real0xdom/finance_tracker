-- Finance tracker v2 schema: accounts (payment methods), bills/subscriptions with due dates,
-- savings goals, monthly income target, and personal access tokens for MCP / ChatGPT.
--
-- Run once in Supabase dashboard -> SQL Editor -> New query -> paste -> Run (after schema.sql).
-- Completely additive: existing ft_* rows are preserved untouched.

create extension if not exists pgcrypto with schema extensions;

-- ------------------------------------------------------------------ accounts
-- Cash, banks (e.g. Kotak = daily spending, Axis = emergency fund), and credit cards.
create table if not exists public.ft_accounts (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references auth.users (id) on delete cascade,
  name               text not null,
  type               text not null check (type in ('cash', 'bank', 'credit_card')),
  purpose            text not null default 'daily_spending'
                     check (purpose in ('daily_spending', 'emergency_fund', 'savings', 'salary', 'bills', 'other')),
  opening_balance    numeric(14, 2) not null default 0,
  credit_limit       numeric(14, 2),
  due_day            integer check (due_day is null or due_day between 1 and 31),
  is_default_expense boolean not null default false,
  is_default_income  boolean not null default false,
  archived           boolean not null default false,
  sort               integer not null default 0,
  created_at         timestamptz not null default now()
);

create index if not exists ft_accounts_user_idx on public.ft_accounts (user_id);

-- ----------------------------------------------- transactions: payment method
alter table public.ft_transactions
  add column if not exists account_id uuid references public.ft_accounts (id) on delete set null,
  add column if not exists to_account_id uuid references public.ft_accounts (id) on delete set null;

-- allow 'transfer' (e.g. Kotak -> Axis emergency fund, or paying a credit card bill)
alter table public.ft_transactions drop constraint if exists ft_transactions_kind_check;
alter table public.ft_transactions
  add constraint ft_transactions_kind_check
  check (kind in ('expense', 'income', 'investment', 'lending', 'repayment', 'transfer'));

create index if not exists ft_tx_account_idx on public.ft_transactions (account_id);

-- -------------------------------------------------- bills & subscriptions
-- Credit card bills, subscriptions, EMIs and utilities with their due date.
create table if not exists public.ft_bills (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  name       text not null,
  kind       text not null default 'subscription'
             check (kind in ('subscription', 'credit_card', 'bill', 'emi')),
  amount     numeric(14, 2) not null check (amount >= 0),
  account_id uuid references public.ft_accounts (id) on delete set null,
  frequency  text not null default 'monthly' check (frequency in ('monthly', 'yearly')),
  due_day    integer not null default 1 check (due_day between 1 and 31),
  due_month  integer check (due_month is null or due_month between 0 and 11),
  active     boolean not null default true,
  note       text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists ft_bills_user_idx on public.ft_bills (user_id);

-- ------------------------------------------------------------ savings goals
-- Emergency fund, trip, buying something, investment targets.
create table if not exists public.ft_goals (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  name       text not null,
  category   text not null default 'other'
             check (category in ('emergency_fund', 'trip', 'purchase', 'investment', 'other')),
  target     numeric(14, 2) not null check (target > 0),
  saved      numeric(14, 2) not null default 0 check (saved >= 0),
  account_id uuid references public.ft_accounts (id) on delete set null,
  deadline   date,
  note       text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists ft_goals_user_idx on public.ft_goals (user_id);

-- ----------------------------------------------------- settings: targets/mcp
alter table public.ft_settings
  add column if not exists monthly_income_target numeric(14, 2),
  add column if not exists mcp_base_url text;

-- ---------------------------------------------------- personal access tokens
-- Read-only tokens for ChatGPT / Claude / any MCP client. Only the SHA-256 hash is stored.
create table if not exists public.ft_api_tokens (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  name         text not null,
  token_hash   text not null unique,
  created_at   timestamptz not null default now(),
  last_used_at timestamptz
);

create index if not exists ft_api_tokens_user_idx on public.ft_api_tokens (user_id);

-- ---------------------------------------------------------- row level security
do $$
declare
  t text;
begin
  for t in select unnest(array['ft_accounts', 'ft_bills', 'ft_goals', 'ft_api_tokens'])
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "own rows select" on public.%I', t);
    execute format('create policy "own rows select" on public.%I for select using ((select auth.uid()) = user_id)', t);
    execute format('drop policy if exists "own rows insert" on public.%I', t);
    execute format('create policy "own rows insert" on public.%I for insert with check ((select auth.uid()) = user_id)', t);
    execute format('drop policy if exists "own rows update" on public.%I', t);
    execute format('create policy "own rows update" on public.%I for update using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', t);
    execute format('drop policy if exists "own rows delete" on public.%I', t);
    execute format('create policy "own rows delete" on public.%I for delete using ((select auth.uid()) = user_id)', t);
  end loop;
end $$;

-- ------------------------------------------------------- MCP read-only RPC
-- Resolves a personal access token to all of that user's phone-app finance data.
-- security definer so the serverless MCP endpoint can call it with the anon key;
-- it only ever returns rows owned by the token's user.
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
        'monthly_income_target', s.monthly_income_target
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
        'is_default_income', a.is_default_income, 'archived', a.archived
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
        'day_of_month', r.day_of_month, 'active', r.active
      ))
      from public.ft_recurring r where r.user_id = v_user
    ), '[]'::jsonb),
    'transactions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'occurred_on', t.occurred_on, 'kind', t.kind,
        'category_id', t.category_id, 'account_id', t.account_id,
        'to_account_id', t.to_account_id, 'note', t.note,
        'qty', t.qty, 'amount', t.amount, 'person', t.person,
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
