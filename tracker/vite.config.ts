import vue from '@vitejs/plugin-vue';
import { defineConfig, loadEnv } from 'vite';
import type { Plugin } from 'vite';

/** Local dev middleware for /api/quote so live stock search & prices work under `npm run dev`. */
const localQuoteApi = (): Plugin => ({
  name: 'local-quote-api',
  configureServer(server) {
    server.middlewares.use('/api/quote', async (req, res) => {
      const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
      const url = new URL(req.url ?? '', 'http://localhost');
      const search = url.searchParams.get('search')?.trim();
      const kind = url.searchParams.get('kind')?.trim() ?? 'stock';
      const symbolsParam = url.searchParams.get('symbols')?.trim();

      res.setHeader('Content-Type', 'application/json');

      try {
        if (search) {
          if (kind === 'mf') {
            const r = await fetch(`https://api.mfapi.in/mf/search?q=${encodeURIComponent(search)}`, {
              headers: { 'User-Agent': UA }
            });
            const data = (await r.json()) as { schemeCode?: number; schemeName?: string }[];
            const score = (name: string) => {
              const low = name.toLowerCase();
              let s = 0;
              if (low.includes('direct')) s -= 2;
              if (low.includes('growth')) s -= 2;
              if (low.includes('idcw') || low.includes('dividend')) s += 3;
              return s;
            };
            const results = (data ?? [])
              .filter((m) => m.schemeCode && m.schemeName)
              .sort((a, b) => score(a.schemeName!) - score(b.schemeName!))
              .slice(0, 12)
              .map((m) => ({
                symbol: `MF:${m.schemeCode}`,
                name: m.schemeName!,
                exchange: 'AMFI',
                type: 'MUTUALFUND'
              }));
            res.end(JSON.stringify({ results }));
            return;
          }

          const r = await fetch(
            `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(search)}&quotesCount=10&newsCount=0`,
            { headers: { 'User-Agent': UA } }
          );
          const data = (await r.json()) as {
            quotes?: { symbol?: string; shortname?: string; longname?: string; exchDisp?: string; exchange?: string; quoteType?: string }[];
          };
          const allowed = new Set(['EQUITY', 'ETF', 'MUTUALFUND', 'INDEX']);
          const results = (data.quotes ?? [])
            .filter((q) => q.symbol && allowed.has(q.quoteType ?? ''))
            .map((q) => ({
              symbol: q.symbol!.toUpperCase(),
              name: q.shortname ?? q.longname ?? q.symbol!,
              exchange: q.exchDisp ?? q.exchange ?? '',
              type: q.quoteType ?? 'EQUITY'
            }));
          res.end(JSON.stringify({ results }));
          return;
        }

        if (symbolsParam) {
          const symbols = [...new Set(symbolsParam.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean))];
          const quotes: Record<string, unknown> = {};
          await Promise.allSettled(
            symbols.map(async (sym) => {
              if (sym.startsWith('MF:')) {
                const code = sym.slice(3).trim();
                if (!/^\d+$/.test(code)) return;
                const r = await fetch(`https://api.mfapi.in/mf/${code}/latest`, { headers: { 'User-Agent': UA } });
                if (!r.ok) return;
                const d = (await r.json()) as {
                  meta?: { scheme_name?: string };
                  data?: { nav?: string }[];
                };
                const nav = Number(d.data?.[0]?.nav);
                if (!Number.isFinite(nav) || nav <= 0) return;
                quotes[`MF:${code}`] = {
                  symbol: `MF:${code}`,
                  name: d.meta?.scheme_name ?? `Mutual Fund ${code}`,
                  price: nav,
                  previousClose: nav,
                  change: 0,
                  changePercent: 0,
                  currency: 'INR',
                  exchange: 'AMFI',
                  marketTime: Date.now()
                };
                return;
              }

              const r = await fetch(
                `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=1d&range=1d`,
                { headers: { 'User-Agent': UA } }
              );
              if (!r.ok) return;
              const d = (await r.json()) as {
                chart?: {
                  result?: {
                    meta?: {
                      symbol?: string;
                      shortName?: string;
                      longName?: string;
                      currency?: string;
                      exchangeName?: string;
                      regularMarketPrice?: number;
                      chartPreviousClose?: number;
                      previousClose?: number;
                      regularMarketTime?: number;
                    };
                  }[];
                };
              };
              const meta = d.chart?.result?.[0]?.meta;
              if (!meta || typeof meta.regularMarketPrice !== 'number') return;
              const price = meta.regularMarketPrice;
              const previousClose = meta.chartPreviousClose ?? meta.previousClose ?? price;
              const change = price - previousClose;
              const changePercent = previousClose > 0 ? (change / previousClose) * 100 : 0;
              quotes[(meta.symbol ?? sym).toUpperCase()] = {
                symbol: (meta.symbol ?? sym).toUpperCase(),
                name: meta.shortName ?? meta.longName ?? sym,
                price,
                previousClose,
                change,
                changePercent,
                currency: (meta.currency ?? 'INR').toUpperCase(),
                exchange: meta.exchangeName ?? '',
                marketTime: (meta.regularMarketTime ?? Math.floor(Date.now() / 1000)) * 1000
              };
            })
          );
          res.end(JSON.stringify({ quotes, fetchedAt: Date.now() }));
          return;
        }

        res.statusCode = 400;
        res.end(JSON.stringify({ error: 'Provide ?symbols=... or ?search=...' }));
      } catch (e) {
        res.statusCode = 502;
        res.end(JSON.stringify({ error: e instanceof Error ? e.message : 'Market fetch failed' }));
      }
    });
  }
});

// Env vars are exposed under the FT_ prefix so the supabase URL/key can be
// injected by CI without a .env file living in the repo.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'FT_');

  // Real environment variables win over the committed .env.production, so CI
  // secrets can still override; an empty variable is ignored rather than
  // clobbering the file value.
  const pick = (key: 'FT_SUPABASE_URL' | 'FT_SUPABASE_ANON_KEY') =>
    process.env[key]?.trim() || env[key]?.trim() || '';

  const url = pick('FT_SUPABASE_URL');
  const anonKey = pick('FT_SUPABASE_ANON_KEY');

  if (mode === 'production' && (!url || !anonKey || anonKey.startsWith('PASTE_'))) {
    throw new Error(
      'Supabase config missing. Set FT_SUPABASE_URL and FT_SUPABASE_ANON_KEY in tracker/.env.production (or as env vars).'
    );
  }

  return {
    plugins: [vue(), localQuoteApi()],
    envPrefix: 'FT_',
    // relative base so the built assets resolve inside the capacitor webview
    base: './',
    define: {
      __FT_SUPABASE_URL__: JSON.stringify(url),
      __FT_SUPABASE_ANON_KEY__: JSON.stringify(anonKey)
    },
    build: { outDir: 'dist', emptyOutDir: true, target: 'es2020' }
  };
});
