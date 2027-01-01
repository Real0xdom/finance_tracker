<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { isMutualFundSymbol, market, quotePriceIn, refreshQuotes, searchStocks } from '../lib/market';
import type { StockQuote, StockSearchResult } from '../lib/market';
import { store } from '../lib/store';
import Icon from './Icon.vue';

const props = withDefaults(
  defineProps<{
    modelValue: string;
    label?: string;
    /** Default search tab: 'stock' (NSE/BSE/US) or 'mf' (Indian AMFI mutual funds). */
    defaultKind?: 'stock' | 'mf';
    /** Existing held symbols to show as quick-pick chips. */
    quickSymbols?: string[];
  }>(),
  {
    label: 'Stock / Mutual fund (optional, for live value)',
    defaultKind: 'stock',
    quickSymbols: () => []
  }
);

const emit = defineEmits<{
  'update:modelValue': [value: string];
  select: [item: { symbol: string; name: string; quote: StockQuote | null }];
}>();

const searchKind = ref<'stock' | 'mf'>(props.defaultKind);
const query = ref('');
const results = ref<StockSearchResult[]>([]);
const searching = ref(false);
const open = ref(false);
let timer: ReturnType<typeof setTimeout> | null = null;

const currency = computed(() => store.settings.currency || 'INR');
const selectedSymbol = computed(() => props.modelValue.trim().toUpperCase());
const selectedIsMf = computed(() => isMutualFundSymbol(selectedSymbol.value));
const quote = computed(() => (selectedSymbol.value ? market.quotes[selectedSymbol.value] ?? null : null));

const displayPrice = computed(() => {
  if (!quote.value) return '';
  const p = quotePriceIn(quote.value, currency.value);
  const sym = currency.value === 'INR' ? '₹' : `${currency.value} `;
  return `${sym}${p.toLocaleString('en-IN', { maximumFractionDigits: selectedIsMf.value ? 4 : 2 })}`;
});

const shortChipLabel = (sym: string) => {
  if (isMutualFundSymbol(sym)) {
    const q = market.quotes[sym];
    return q ? q.name.split(' - ')[0].slice(0, 22) : sym;
  }
  return sym.replace(/\.[A-Z]+$/, '');
};

watch(
  selectedSymbol,
  (sym) => {
    if (sym && !market.quotes[sym]) {
      void refreshQuotes([sym], {
        targetCurrency: currency.value,
        apiBase: store.settings.mcp_base_url
      });
    }
  },
  { immediate: true }
);

const runSearch = () => {
  const q = query.value.trim();
  if (timer) clearTimeout(timer);
  if (q.length < 2) {
    results.value = [];
    searching.value = false;
    return;
  }
  searching.value = true;
  open.value = true;
  timer = setTimeout(async () => {
    results.value = await searchStocks(q, {
      kind: searchKind.value,
      preferredCurrency: currency.value,
      apiBase: store.settings.mcp_base_url
    });
    searching.value = false;
  }, 260);
};

const switchKind = (k: 'stock' | 'mf') => {
  if (searchKind.value === k) return;
  searchKind.value = k;
  results.value = [];
  if (query.value.trim().length >= 2) runSearch();
};

const pick = async (symbol: string, name = '') => {
  const sym = symbol.trim().toUpperCase();
  emit('update:modelValue', sym);
  query.value = '';
  results.value = [];
  open.value = false;

  await refreshQuotes([sym], {
    targetCurrency: currency.value,
    apiBase: store.settings.mcp_base_url
  });
  emit('select', { symbol: sym, name: market.quotes[sym]?.name || name || sym, quote: market.quotes[sym] ?? null });
};

const clear = () => {
  emit('update:modelValue', '');
  query.value = '';
  results.value = [];
  open.value = false;
};
</script>

<template>
  <div class="field">
    <span>{{ label }}</span>

    <!-- Selected stock or mutual fund badge -->
    <div v-if="selectedSymbol" class="picked">
      <div class="picked-info">
        <strong>{{ selectedIsMf ? (quote?.name ?? selectedSymbol) : selectedSymbol }}</strong>
        <span v-if="quote" class="tiny muted">
          <template v-if="selectedIsMf">
            NAV <strong style="color: var(--text)">{{ displayPrice }}</strong> · AMFI
          </template>
          <template v-else>
            {{ quote.name }} · <strong style="color: var(--text)">{{ displayPrice }}</strong>
            <span :class="quote.change >= 0 ? 'c-income' : 'c-expense'">
              ({{ quote.change >= 0 ? '+' : '' }}{{ quote.changePercent.toFixed(2) }}%)
            </span>
          </template>
        </span>
        <span v-else class="tiny muted">Fetching {{ selectedIsMf ? 'NAV' : 'price' }}…</span>
      </div>
      <button type="button" class="clear-btn" aria-label="Remove selection" @click="clear">
        <Icon name="x" :size="15" />
      </button>
    </div>

    <!-- Search box when none selected -->
    <template v-else>
      <div class="kind-tabs">
        <button type="button" :class="{ on: searchKind === 'stock' }" @click="switchKind('stock')">
          Stocks / ETFs
        </button>
        <button type="button" :class="{ on: searchKind === 'mf' }" @click="switchKind('mf')">
          Mutual funds
        </button>
      </div>

      <div v-if="quickSymbols.length" class="chips scroll" style="margin-bottom: 6px">
        <button
          v-for="sym in quickSymbols"
          :key="sym"
          type="button"
          class="chip"
          @click="pick(sym)"
        >
          {{ shortChipLabel(sym) }}
        </button>
      </div>

      <div class="search-wrap">
        <input
          v-model="query"
          class="input"
          :placeholder="
            searchKind === 'mf'
              ? 'Search mutual fund (e.g. Parag Parikh, Nifty 50, HDFC)'
              : 'Search stock or ETF (e.g. TCS, Reliance, Niftybees, AAPL)'
          "
          autocomplete="off"
          @input="runSearch"
          @focus="open = results.length > 0"
        />

        <div v-if="open && (searching || results.length)" class="dropdown">
          <div v-if="searching" class="drop-empty tiny muted">Searching…</div>
          <button
            v-for="r in results"
            :key="r.symbol"
            type="button"
            class="drop-item"
            @click="pick(r.symbol, r.name)"
          >
            <div class="drop-main">
              <strong>{{ r.type === 'MUTUALFUND' ? r.name : r.symbol }}</strong>
              <span v-if="r.type !== 'MUTUALFUND'" class="tiny muted drop-name">{{ r.name }}</span>
            </div>
            <span class="exch">{{ r.exchange }}</span>
          </button>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.kind-tabs {
  display: inline-flex;
  gap: 4px;
  padding: 3px;
  margin-bottom: 6px;
  border-radius: 10px;
  background: var(--surface-2);
  width: fit-content;
}

.kind-tabs button {
  padding: 4px 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--muted);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.kind-tabs button.on {
  background: var(--surface);
  color: var(--text);
  box-shadow: var(--shadow);
}

.picked {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 12px;
  background: var(--invest-soft);
  border: 1px solid color-mix(in srgb, var(--invest) 25%, transparent);
}

.picked-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.clear-btn {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
}

.search-wrap {
  position: relative;
}

.dropdown {
  margin-top: 6px;
  border-radius: 12px;
  background: var(--surface);
  border: 1px solid var(--line);
  box-shadow: var(--shadow);
  max-height: 240px;
  overflow-y: auto;
}

.drop-empty {
  padding: 10px 12px;
}

.drop-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  padding: 10px 12px;
  border: 0;
  border-bottom: 1px solid var(--line);
  background: transparent;
  text-align: left;
  cursor: pointer;
}

.drop-item:last-child {
  border-bottom: 0;
}

.drop-item:active {
  background: var(--surface-2);
}

.drop-main {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.drop-name {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.exch {
  flex: none;
  font-size: 11px;
  font-weight: 600;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--surface-2);
  color: var(--muted);
}
</style>
