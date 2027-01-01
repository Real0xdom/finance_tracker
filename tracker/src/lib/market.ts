import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { reactive } from 'vue';

export interface StockQuote {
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

export interface StockSearchResult {
  symbol: string;
  name: string;
  exchange: string;
  type: string;
}

const CACHE_KEY = 'ft-market-quotes-v1';
const STALE_MS = 5 * 60 * 1000; // 5 minutes
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

interface CachedMarket {
  quotes: Record<string, StockQuote>;
  fxRates: Record<string, number>;
  lastUpdated: number | null;
}

const loadCache = (): CachedMarket => {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return { quotes: {}, fxRates: {}, lastUpdated: null };
    const parsed = JSON.parse(raw) as Partial<CachedMarket>;
    return {
      quotes: parsed.quotes ?? {},
      fxRates: parsed.fxRates ?? {},
      lastUpdated: typeof parsed.lastUpdated === 'number' ? parsed.lastUpdated : null
    };
  } catch {
    return { quotes: {}, fxRates: {}, lastUpdated: null };
  }
};

const initial = loadCache();

export const market = reactive({
  quotes: initial.quotes as Record<string, StockQuote>,
  /** e.g. 'USD:INR' -> 84.5 */
  fxRates: initial.fxRates as Record<string, number>,
  lastUpdated: initial.lastUpdated as number | null,
  loading: false,
  error: ''
});

const saveCache = () => {
  try {
    localStorage.setItem(
      CACHE_KEY,
      JSON.stringify({
        quotes: market.quotes,
        fxRates: market.fxRates,
        lastUpdated: market.lastUpdated
      })
    );
  } catch {
    /* ignore storage quota errors */
  }
};

/** Direct AMFI / MFAPI fetch via Capacitor native HTTP for Indian mutual funds (MF:<code>). */
const nativeFetchMfQuote = async (symbol: string): Promise<StockQuote | null> => {
  const code = symbol.slice(3).trim();
  if (!/^\d+$/.test(code)) return null;
  const res = await CapacitorHttp.get({
    url: `https://api.mfapi.in/mf/${code}/latest`,
    headers: { 'User-Agent': UA }
  });
  if (res.status < 200 || res.status >= 300) return null;

  const data = typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
  const nav = Number(data?.data?.[0]?.nav);
  if (!Number.isFinite(nav) || nav <= 0) return null;

  return {
    symbol: `MF:${code}`,
    name: String(data?.meta?.scheme_name ?? `Mutual Fund ${code}`),
    price: nav,
    previousClose: nav,
    change: 0,
    changePercent: 0,
    currency: 'INR',
    exchange: 'AMFI',
    marketTime: Date.now()
  };
};

/** Direct Yahoo Finance / MFAPI fetch via Capacitor native HTTP (no CORS on Android/iOS). */
const nativeFetchQuote = async (symbol: string): Promise<StockQuote | null> => {
  if (symbol.toUpperCase().startsWith('MF:')) return nativeFetchMfQuote(symbol.toUpperCase());

  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=1d`;
  const res = await CapacitorHttp.get({ url, headers: { 'User-Agent': UA } });
  if (res.status < 200 || res.status >= 300) return null;

  const data = typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
  const meta = data?.chart?.result?.[0]?.meta;
  if (!meta || typeof meta.regularMarketPrice !== 'number') return null;

  const price = meta.regularMarketPrice;
  const previousClose = meta.chartPreviousClose ?? meta.previousClose ?? price;
  const change = price - previousClose;
  const changePercent = previousClose > 0 ? (change / previousClose) * 100 : 0;

  return {
    symbol: String(meta.symbol ?? symbol).toUpperCase(),
    name: String(meta.shortName ?? meta.longName ?? symbol),
    price,
    previousClose,
    change,
    changePercent,
    currency: String(meta.currency ?? 'INR').toUpperCase(),
    exchange: String(meta.exchangeName ?? ''),
    marketTime: (Number(meta.regularMarketTime) || Math.floor(Date.now() / 1000)) * 1000
  };
};

const nativeSearchMf = async (query: string): Promise<StockSearchResult[]> => {
  const url = `https://api.mfapi.in/mf/search?q=${encodeURIComponent(query)}`;
  const res = await CapacitorHttp.get({ url, headers: { 'User-Agent': UA } });
  if (res.status < 200 || res.status >= 300) return [];

  const data = (typeof res.data === 'string' ? JSON.parse(res.data) : res.data) as {
    schemeCode?: number;
    schemeName?: string;
  }[];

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

const nativeSearch = async (query: string, kind: 'stock' | 'mf'): Promise<StockSearchResult[]> => {
  if (kind === 'mf') return nativeSearchMf(query);

  const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(query)}&quotesCount=10&newsCount=0`;
  const res = await CapacitorHttp.get({ url, headers: { 'User-Agent': UA } });
  if (res.status < 200 || res.status >= 300) return [];

  const data = typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
  const allowed = new Set(['EQUITY', 'ETF', 'MUTUALFUND', 'INDEX']);
  const out: StockSearchResult[] = [];

  for (const item of data?.quotes ?? []) {
    if (!item?.symbol || !allowed.has(item.quoteType ?? '')) continue;
    out.push({
      symbol: String(item.symbol).toUpperCase(),
      name: String(item.shortname ?? item.longname ?? item.symbol),
      exchange: String(item.exchDisp ?? item.exchange ?? ''),
      type: String(item.quoteType ?? 'EQUITY')
    });
  }
  return out;
};

const apiOrigin = (customBase?: string | null) => {
  const trimmed = (customBase ?? '').trim().replace(/\/$/, '');
  if (trimmed) return trimmed;
  if (typeof location !== 'undefined' && location.protocol.startsWith('http')) return location.origin;
  return '';
};

const webFetchQuotes = async (symbols: string[], customBase?: string | null): Promise<Record<string, StockQuote>> => {
  const base = apiOrigin(customBase);
  const url = `${base}/api/quote?symbols=${encodeURIComponent(symbols.join(','))}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Quote fetch failed (${res.status})`);
  const data = (await res.json()) as { quotes?: Record<string, StockQuote>; error?: string };
  if (data.error) throw new Error(data.error);
  return data.quotes ?? {};
};

const webSearch = async (
  query: string,
  kind: 'stock' | 'mf',
  customBase?: string | null
): Promise<StockSearchResult[]> => {
  const base = apiOrigin(customBase);
  const url = `${base}/api/quote?search=${encodeURIComponent(query)}&kind=${kind}`;
  const res = await fetch(url);
  if (!res.ok) return [];
  const data = (await res.json()) as { results?: StockSearchResult[] };
  return data.results ?? [];
};

const fetchBatch = async (symbols: string[], customBase?: string | null): Promise<Record<string, StockQuote>> => {
  if (!symbols.length) return {};

  if (Capacitor.isNativePlatform()) {
    try {
      const settled = await Promise.allSettled(symbols.map((s) => nativeFetchQuote(s)));
      const out: Record<string, StockQuote> = {};
      for (const r of settled) {
        if (r.status === 'fulfilled' && r.value) out[r.value.symbol] = r.value;
      }
      if (Object.keys(out).length > 0) return out;
    } catch {
      /* fall through to web proxy if configured */
    }
    if (customBase) return webFetchQuotes(symbols, customBase);
    return {};
  }

  return webFetchQuotes(symbols, customBase);
};

/**
 * Fetch live market quotes for the given symbols.
 * Automatically fetches FX conversion pairs if any stock trades in a foreign currency.
 */
export const refreshQuotes = async (
  symbols: string[],
  options: { force?: boolean; targetCurrency?: string; apiBase?: string | null } = {}
) => {
  const clean = [...new Set(symbols.map((s) => s.trim().toUpperCase()).filter(Boolean))];
  if (!clean.length) return;

  const target = (options.targetCurrency ?? 'INR').toUpperCase();
  const isStale = !market.lastUpdated || Date.now() - market.lastUpdated > STALE_MS;
  const missing = clean.filter((s) => !market.quotes[s]);

  if (!options.force && !isStale && missing.length === 0) return;

  market.loading = true;
  market.error = '';

  try {
    const toFetch = options.force || isStale ? clean : missing;
    const fetched = await fetchBatch(toFetch, options.apiBase);

    for (const [sym, q] of Object.entries(fetched)) {
      market.quotes[sym] = q;
    }

    // Fetch FX conversion rates for any stock priced in a different currency (e.g. USD -> INR)
    const fxNeeded = new Set<string>();
    for (const sym of clean) {
      const q = market.quotes[sym];
      if (q && q.currency && q.currency !== target) {
        fxNeeded.add(`${q.currency}${target}=X`);
      }
    }

    if (fxNeeded.size > 0) {
      const fxQuotes = await fetchBatch([...fxNeeded], options.apiBase);
      for (const q of Object.values(fxQuotes)) {
        const m = q.symbol.match(/^([A-Z]{3})([A-Z]{3})=X$/);
        if (m && q.price > 0) {
          market.fxRates[`${m[1]}:${m[2]}`] = q.price;
        }
      }
    }

    if (Object.keys(fetched).length > 0) {
      market.lastUpdated = Date.now();
      saveCache();
    } else if (clean.length > 0 && Object.keys(market.quotes).length === 0) {
      market.error = 'Could not fetch live prices right now.';
    }
  } catch (err) {
    market.error = err instanceof Error ? err.message : 'Could not fetch live prices.';
  } finally {
    market.loading = false;
  }
};

/** Search for stock / ETF tickers or Indian mutual funds. Prioritizes NSE/BSE when currency is INR. */
export const searchStocks = async (
  query: string,
  options: { kind?: 'stock' | 'mf'; preferredCurrency?: string; apiBase?: string | null } = {}
): Promise<StockSearchResult[]> => {
  const q = query.trim();
  if (q.length < 2) return [];
  const kind = options.kind ?? 'stock';

  let results: StockSearchResult[] = [];
  try {
    if (Capacitor.isNativePlatform()) {
      results = await nativeSearch(q, kind);
      if (!results.length && options.apiBase) {
        results = await webSearch(q, kind, options.apiBase);
      }
    } else {
      results = await webSearch(q, kind, options.apiBase);
    }
  } catch {
    return [];
  }

  if (kind === 'stock' && (options.preferredCurrency ?? 'INR').toUpperCase() === 'INR') {
    const score = (r: StockSearchResult) => (r.symbol.endsWith('.NS') ? 0 : r.symbol.endsWith('.BO') ? 1 : 2);
    results.sort((a, b) => score(a) - score(b));
  }

  return results;
};

export const isMutualFundSymbol = (symbol?: string | null) => !!symbol && symbol.trim().toUpperCase().startsWith('MF:');

/** Convert a quote's price / day change into the user's display currency. */
export const fxMultiplier = (quoteCurrency: string, targetCurrency: string): number => {
  const from = quoteCurrency.toUpperCase();
  const to = targetCurrency.toUpperCase();
  if (from === to) return 1;
  return market.fxRates[`${from}:${to}`] ?? 1;
};

export const quotePriceIn = (q: StockQuote, targetCurrency: string): number =>
  q.price * fxMultiplier(q.currency, targetCurrency);

export const quoteChangeIn = (q: StockQuote, targetCurrency: string): number =>
  q.change * fxMultiplier(q.currency, targetCurrency);

/** Human-readable "just now", "2m ago", "1h ago" label. */
export const updatedAgo = (ts: number | null): string => {
  if (!ts) return '';
  const mins = Math.floor((Date.now() - ts) / 60_000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
};
