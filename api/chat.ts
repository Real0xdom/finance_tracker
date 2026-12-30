// POST /api/chat - in-app "AI mode": answers questions about the signed-in user's finances using Gemini.
// Auth: the user's supabase session token (Authorization: Bearer <jwt>).
// Env: GEMINI_API_KEY (required), GEMINI_MODEL (optional, default gemini-2.5-flash).
import { createFinanceView } from './_lib/finance-view.js';
import { CORS_HEADERS, HttpError, bearer, env, json, loadUserDataWithJwt } from './_lib/http.js';

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

const SYSTEM_PROMPT = `You are a friendly, sharp personal finance assistant inside the user's budgeting app "Ocular".
You have read-only access to the user's complete finance data, provided below as JSON.
Rules:
- Base every number on the data. If something isn't in the data, say so instead of guessing.
- Use the user's currency and format amounts clearly (e.g. ₹12,500 for INR).
- Be concise: short paragraphs, bullet points and small markdown tables where helpful.
- When useful, give practical, specific suggestions (savings opportunities, upcoming bills, goal pacing, income target gaps).
- Do not give regulated investment advice; general education is fine.`;

export const OPTIONS = () => new Response(null, { status: 204, headers: CORS_HEADERS });

export const POST = async (request: Request): Promise<Response> => {
  try {
    const apiKey = env('GEMINI_API_KEY');
    if (!apiKey) throw new HttpError(500, 'GEMINI_API_KEY is not configured on the server');

    const jwt = bearer(request);
    if (!jwt) throw new HttpError(401, 'Not authenticated');

    const body = (await request.json().catch(() => null)) as { messages?: ChatMessage[] } | null;
    const messages = (body?.messages ?? [])
      .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
      .slice(-30)
      .map((m) => ({ role: m.role, content: m.content.slice(0, 8000) }))
      // merge consecutive turns of the same role (e.g. a retried question after an error)
      .reduce<ChatMessage[]>((list, m) => {
        const last = list.at(-1);
        if (last?.role === m.role) last.content += `\n\n${m.content}`;
        else list.push({ ...m });
        return list;
      }, []);

    if (!messages.length || messages.at(-1)!.role !== 'user') throw new HttpError(400, 'No question provided');

    const raw = await loadUserDataWithJwt(jwt);
    const snapshot = createFinanceView(raw).snapshot();
    const model = env('GEMINI_MODEL') ?? 'gemini-2.5-flash';

    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: `${SYSTEM_PROMPT}\n\nFINANCE DATA (JSON):\n${JSON.stringify(snapshot)}` }]
        },
        contents: messages.map((m) => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: m.content }]
        })),
        generationConfig: { temperature: 0.4 }
      })
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      // eslint-disable-next-line no-console
      console.error('Gemini error', res.status, detail);
      throw new HttpError(502, `AI provider error (${res.status})`);
    }

    const result = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    };
    const reply = result.candidates?.[0]?.content?.parts
      ?.map((p) => p.text ?? '')
      .join('')
      .trim();

    return json({ reply: reply || 'Sorry, I could not generate an answer.' });
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 500;
    const message = err instanceof Error ? err.message : 'Unknown error';
    // eslint-disable-next-line no-console
    if (status === 500) console.error(err);
    return json({ error: message }, status);
  }
};
