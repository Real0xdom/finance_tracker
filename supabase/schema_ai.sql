-- Ocular AI / MCP access schema.
-- Run this once in the supabase dashboard (SQL Editor -> New query -> paste -> Run),
-- after schema.sql.
--
-- Personal access tokens let external AI clients (ChatGPT connectors, Claude, any MCP client)
-- read your finance data. Only a SHA-256 hash of each token is stored; the plain token is shown once.

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.api_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);

alter table public.api_tokens enable row level security;

drop policy if exists "users read own tokens" on public.api_tokens;
create policy "users read own tokens" on public.api_tokens
  for select using ((select auth.uid()) = user_id);

drop policy if exists "users insert own tokens" on public.api_tokens;
create policy "users insert own tokens" on public.api_tokens
  for insert with check ((select auth.uid()) = user_id);

drop policy if exists "users delete own tokens" on public.api_tokens;
create policy "users delete own tokens" on public.api_tokens
  for delete using ((select auth.uid()) = user_id);

-- Resolve a plain token to the owner's data (read-only).
-- security definer so it can be called with the anon key by the MCP endpoint;
-- it only ever returns rows of the user owning the token.
create or replace function public.mcp_get_user_data(p_token text)
returns jsonb
language plpgsql
security definer set search_path = ''
as $$
declare
  v_user uuid;
  v_result jsonb;
begin
  if p_token is null or length(p_token) < 20 then
    return null;
  end if;

  update public.api_tokens
     set last_used_at = now()
   where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
  returning user_id into v_user;

  if v_user is null then
    return null;
  end if;

  select coalesce(jsonb_object_agg(d.key, d.data), '{}'::jsonb)
    into v_result
    from public.user_data d
   where d.user_id = v_user;

  return v_result;
end;
$$;

revoke all on function public.mcp_get_user_data(text) from public;
grant execute on function public.mcp_get_user_data(text) to anon, authenticated;
