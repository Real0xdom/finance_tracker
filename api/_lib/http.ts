// Small helpers shared by the serverless functions.
import type { RawUserData } from './finance-view.js';

export const env = (name: string): string | undefined => process.env[name] || undefined;

export const supabaseConfig = () => {
  const url = env('OCULAR_SUPABASE_URL') ?? env('SUPABASE_URL');
  const anonKey = env('OCULAR_SUPABASE_ANON_KEY') ?? env('SUPABASE_ANON_KEY');
  if (!url || !anonKey) throw new HttpError(500, 'Supabase is not configured on the server');
  return { url: url.replace(/\/$/, ''), anonKey };
};

export class HttpError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, Mcp-Session-Id, Mcp-Protocol-Version, Accept',
  'Access-Control-Expose-Headers': 'Mcp-Session-Id'
};

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS_HEADERS, ...headers }
  });

export const bearer = (request: Request) => {
  const header = request.headers.get('authorization') ?? '';
  return header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : undefined;
};

/** Load all user_data rows for a signed-in user (RLS applies via the user's JWT). */
export const loadUserDataWithJwt = async (jwt: string): Promise<RawUserData> => {
  const { url, anonKey } = supabaseConfig();
  const res = await fetch(`${url}/rest/v1/user_data?select=key,data`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${jwt}` }
  });

  if (res.status === 401 || res.status === 403) throw new HttpError(401, 'Not authenticated');
  if (!res.ok) throw new HttpError(502, `Failed to load data (${res.status})`);

  const rows = (await res.json()) as { key: string; data: unknown }[];
  return Object.fromEntries(rows.map((r) => [r.key, r.data])) as RawUserData;
};

/** Load all user_data for the owner of a personal access token (read-only, see supabase/schema_ai.sql). */
export const loadUserDataWithToken = async (token: string): Promise<RawUserData> => {
  const { url, anonKey } = supabaseConfig();
  const res = await fetch(`${url}/rest/v1/rpc/mcp_get_user_data`, {
    method: 'POST',
    headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_token: token })
  });

  if (!res.ok) throw new HttpError(502, `Failed to load data (${res.status})`);
  const data = (await res.json()) as RawUserData | null;
  if (!data) throw new HttpError(401, 'Invalid or revoked access token');
  return data;
};
