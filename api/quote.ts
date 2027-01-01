// /api/quote - Lightweight market quote & ticker search proxy for the Money app.
// Uses Yahoo Finance public chart & search endpoints (no API key required).
//   GET /api/quote?symbols=TCS.NS,RELIANCE.NS,AAPL
//   GET /api/quote?search=reliance

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
};

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

interface QuoteItem {
  symbol: string;
  name: string;
  price: number;
  previousClose: number;
  change: number;
  changePercent: number;
  currency: string;
  exchange: string;
  marketTime: number;
}

interface SearchItem {
  symbol: string;
  name: string;
  exchange: string;
  type: string;
}

const json = (data: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS_HEADERS, ...extra }
  });

const fetchMfQuote = async (symbol: string): Promise<QuoteItem | null> => {
  const code = symbol.slice(3).trim();
  if (!/^\d+$/.test(code)) return null;
  const res = await fetch(`https://api.mfapi.in/mf/${code}/latest`, { headers: { 'User-Agent': UA } });
  if (!res.ok) return null;

  const data = (await res.json()) as {
    meta?: { scheme_name?: string; fund_house?: string };
    data?: { date?: string; nav?: string }[];
  };
  const nav = Number(data.data?.[0]?.nav);
  if (!Number.isFinite(nav) || nav <= 0) return null;

  return {
    symbol: `MF:${code}`,
    name: data.meta?.scheme_name ?? `Mutual Fund ${code}`,
    price: nav,
    previousClose: nav,
    change: 0,
    changePercent: 0,
    currency: 'INR',
    exchange: 'AMFI',
    marketTime: Date.now()
  };
};

const fetchSingleQuote = async (symbol: string): Promise<QuoteItem | null> => {
  if (symbol.toUpperCase().startsWith('MF:')) return fetchMfQuote(symbol.toUpperCase());

  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=1d`;
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!res.ok) return null;

  const data = (await res.json()) as {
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

  const meta = data.chart?.result?.[0]?.meta;
  if (!meta || typeof meta.regularMarketPrice !== 'number') return null;

  const price = meta.regularMarketPrice;
  const previousClose = meta.chartPreviousClose ?? meta.previousClose ?? price;
  const change = price - previousClose;
  const changePercent = previousClose > 0 ? (change / previousClose) * 100 : 0;

  return {
    symbol: (meta.symbol ?? symbol).toUpperCase(),
    name: meta.shortName ?? meta.longName ?? symbol,
    price,
    previousClose,
    change,
    changePercent,
    currency: (meta.currency ?? 'INR').toUpperCase(),
    exchange: meta.exchangeName ?? '',
    marketTime: (meta.regularMarketTime ?? Math.floor(Date.now() / 1000)) * 1000
  };
};

const searchMutualFunds = async (q: string): Promise<SearchItem[]> => {
  const res = await fetch(`https://api.mfapi.in/mf/search?q=${encodeURIComponent(q)}`, {
    headers: { 'User-Agent': UA }
  });
  if (!res.ok) return [];

  const data = (await res.json()) as { schemeCode?: number; schemeName?: string }[];
  const score = (name: string) => {
    const low = name.toLowerCase();
    let s = 0;
    if (low.includes('direct')) s -= 2;
    if (low.includes('growth')) s -= 2;
    if (low.includes('idcw') || low.includes('dividend')) s += 3;
    return s;
  };

  return (data ?? [])
    .filter((m) => m.schemeCode && m.schemeName)
    .sort((a, b) => score(a.schemeName!) - score(b.schemeName!))
    .slice(0, 12)
    .map((m) => ({
      symbol: `MF:${m.schemeCode}`,
      name: m.schemeName!,
      exchange: 'AMFI',
      type: 'MUTUALFUND'
    }));
};

const searchSymbols = async (q: string, kind: string): Promise<SearchItem[]> => {
  if (kind === 'mf') return searchMutualFunds(q);

  const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=10&newsCount=0`;
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!res.ok) return [];

  const data = (await res.json()) as {
    quotes?: {
      symbol?: string;
      shortname?: string;
      longname?: string;
      exchDisp?: string;
      exchange?: string;
      quoteType?: string;
    }[];
  };

  const allowed = new Set(['EQUITY', 'ETF', 'MUTUALFUND', 'INDEX']);
  const items: SearchItem[] = [];

  for (const item of data.quotes ?? []) {
    if (!item.symbol || !allowed.has(item.quoteType ?? '')) continue;
    items.push({
      symbol: item.symbol.toUpperCase(),
      name: item.shortname ?? item.longname ?? item.symbol,
      exchange: item.exchDisp ?? item.exchange ?? '',
      type: item.quoteType ?? 'EQUITY'
    });
  }

  return items;
};

export const OPTIONS = () => new Response(null, { status: 204, headers: CORS_HEADERS });

export const GET = async (request: Request): Promise<Response> => {
  const url = new URL(request.url);
  const search = url.searchParams.get('search')?.trim();
  const kind = url.searchParams.get('kind')?.trim() ?? 'stock';
  const symbolsParam = url.searchParams.get('symbols')?.trim();

  try {
    if (search) {
      const results = await searchSymbols(search, kind);
      return json({ results }, 200, { 'Cache-Control': 's-maxage=300, stale-while-revalidate=600' });
    }

    if (symbolsParam) {
      const symbols = [...new Set(symbolsParam.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean))].slice(
        0,
        40
      );
      if (!symbols.length) return json({ quotes: {} });

      const settled = await Promise.allSettled(symbols.map((s) => fetchSingleQuote(s)));
      const quotes: Record<string, QuoteItem> = {};
      for (const r of settled) {
        if (r.status === 'fulfilled' && r.value) {
          quotes[r.value.symbol] = r.value;
        }
      }

      return json({ quotes, fetchedAt: Date.now() }, 200, {
        'Cache-Control': 's-maxage=60, stale-while-revalidate=300'
      });
    }

    return json({ error: 'Provide ?symbols=TCS.NS,AAPL or ?search=query' }, 400);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Market data unavailable';
    return json({ error: message }, 502);
  }
};
