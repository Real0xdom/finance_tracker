<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import DeleteButton from '../components/DeleteButton.vue';
import Icon from '../components/Icon.vue';
import PaymentPicker from '../components/PaymentPicker.vue';
import StockPicker from '../components/StockPicker.vue';
import TopBar from '../components/TopBar.vue';
import TxEditSheet from '../components/TxEditSheet.vue';
import { currentMonth, dayLabel, money, monthLabel, todayISO } from '../lib/format';
import { isMutualFundSymbol, market, quotePriceIn, updatedAgo } from '../lib/market';
import type { StockQuote } from '../lib/market';
import {
  accountById,
  addCategory,
  addTx,
  applyRecurring,
  categoriesOf,
  categoryById,
  deleteRecurring,
  deleteTx,
  livePortfolio,
  loadInvestments,
  loadMonth,
  preferredAccountId,
  refreshPortfolioPrices,
  rememberAccount,
  saveRecurring,
  setRecurringActive,
  store
} from '../lib/store';
import type { Tx } from '../lib/types';

/**
 * Investments are money that leaves an account but stays yours, so they are reported separately
 * from spending. This screen shows the ALL-TIME position (what you put in, what you took out, the
 * charges, what is still invested) -- not just the current month.
 */
const ym = currentMonth();
const toast = ref('');
const mode = ref<'invest' | 'withdraw'>('invest');
const editing = ref<Tx | null>(null);
const shown = ref(25);

// --- add investment
const categoryId = ref<string | null>(null);
const accountId = ref<string | null>(preferredAccountId('investment'));
const goalId = ref('');
const symbol = ref('');
const units = ref('');
const unitsAutoFilled = ref(false);
const note = ref('');
const amount = ref('');
const amountAutoFilled = ref(false);
const date = ref(todayISO());
const newCategory = ref('');

// --- withdraw
const wCategoryId = ref<string | null>(null);
const wAccountId = ref<string | null>(preferredAccountId('income'));
const wGoalId = ref('');
const wSymbol = ref('');
const wUnits = ref('');
const wAmount = ref('');
const wAmountAutoFilled = ref(false);
const wFee = ref('');
const wNote = ref('');
const wDate = ref(todayISO());

// --- SIPs
const showSip = ref(false);
const sipLabel = ref('');
const sipSymbol = ref('');
const sipAmount = ref('');
const sipDay = ref('1');
const sipCategory = ref<string | null>(null);
const sipAccountId = ref<string | null>(preferredAccountId('investment'));

onMounted(async () => {
  await Promise.all([loadMonth(ym), loadInvestments()]);
  const cats = categoriesOf('investment');
  categoryId.value = cats[0]?.id ?? null;
  wCategoryId.value = cats[0]?.id ?? null;
  sipCategory.value = cats[0]?.id ?? null;
});

const cats = computed(() => categoriesOf('investment'));
const activeSips = computed(() => store.recurring.filter((r) => r.kind === 'investment' && r.active));
const stoppedSips = computed(() => store.recurring.filter((r) => r.kind === 'investment' && !r.active));
const sipTotal = computed(() => activeSips.value.reduce((s, r) => s + r.amount, 0));
const canWithdraw = computed(() => store.schemaV3Ready);
const heldSymbols = computed(() => livePortfolio.value.holdings.map((h) => h.symbol));
const currency = computed(() => store.settings.currency || 'INR');

const selectedWithdrawHolding = computed(() =>
  wSymbol.value ? livePortfolio.value.holdings.find((h) => h.symbol === wSymbol.value) ?? null : null
);

const wUnitsExceedHeld = computed(() => {
  const h = selectedWithdrawHolding.value;
  const u = Number(wUnits.value);
  return !!h && h.units > 0 && u > h.units + 0.0001;
});

watch(wUnits, (uStr) => {
  const h = selectedWithdrawHolding.value;
  const u = Number(uStr);
  if (h && h.price && u > 0 && (!wAmount.value || wAmountAutoFilled.value)) {
    wAmount.value = String(Math.round(u * h.price));
    wAmountAutoFilled.value = true;
  }
});

const pickWithdrawHolding = (sym: string) => {
  wSymbol.value = sym;
  wUnits.value = '';
  if (wAmountAutoFilled.value) {
    wAmount.value = '';
    wAmountAutoFilled.value = false;
  }
  const h = livePortfolio.value.holdings.find((x) => x.symbol === sym);
  if (h) {
    if (h.categoryId) wCategoryId.value = h.categoryId;
    if (!wNote.value.trim()) wNote.value = holdingDisplayName(h);
  }
};

const sellAllUnits = () => {
  const h = selectedWithdrawHolding.value;
  if (!h || h.units <= 0) return;
  wUnits.value = String(h.units);
  if (h.price) {
    wAmount.value = String(Math.round(h.units * h.price));
    wAmountAutoFilled.value = true;
  }
};

const selectedQuote = computed(() => {
  const sym = symbol.value.trim().toUpperCase();
  return sym ? market.quotes[sym] ?? null : null;
});

const selectedUnitPrice = computed(() =>
  selectedQuote.value ? quotePriceIn(selectedQuote.value, currency.value) : null
);

watch(units, (uStr) => {
  if (unitsAutoFilled.value) return;
  const u = Number(uStr);
  if (u > 0 && selectedUnitPrice.value && (!amount.value || amountAutoFilled.value)) {
    amount.value = String(Math.round(u * selectedUnitPrice.value));
    amountAutoFilled.value = true;
  }
});

watch(amount, (aStr) => {
  if (amountAutoFilled.value) return;
  const amt = Number(aStr);
  if (amt > 0 && selectedUnitPrice.value && selectedUnitPrice.value > 0 && (!units.value || unitsAutoFilled.value)) {
    units.value = String(Math.round((amt / selectedUnitPrice.value) * 10000) / 10000);
    unitsAutoFilled.value = true;
  }
});

const onStockSelected = (item: { symbol: string; name: string; quote: StockQuote | null }) => {
  if (!note.value.trim() && item.name) note.value = item.name;
  const unitPrice = item.quote ? quotePriceIn(item.quote, currency.value) : 0;
  const u = Number(units.value);
  const amt = Number(amount.value);
  if (u > 0 && unitPrice > 0 && (!amount.value || amountAutoFilled.value)) {
    amount.value = String(Math.round(u * unitPrice));
    amountAutoFilled.value = true;
  } else if (amt > 0 && unitPrice > 0 && (!units.value || unitsAutoFilled.value)) {
    units.value = String(Math.round((amt / unitPrice) * 10000) / 10000);
    unitsAutoFilled.value = true;
  }
};

const onSipStockSelected = (item: { symbol: string; name: string }) => {
  if (!sipLabel.value.trim() && item.name) {
    sipLabel.value = item.name.split(' - ')[0];
  }
};

const calcUnitsFromAmount = () => {
  const amt = Number(amount.value);
  if (amt > 0 && selectedUnitPrice.value && selectedUnitPrice.value > 0) {
    units.value = String(Math.round((amt / selectedUnitPrice.value) * 10000) / 10000);
    unitsAutoFilled.value = true;
  }
};

const holdingDisplayName = (h: { symbol: string; name: string }) =>
  isMutualFundSymbol(h.symbol) ? h.name : h.symbol.replace(/\.[A-Z]+$/, '');

const holdingAvatar = (h: { symbol: string }) =>
  isMutualFundSymbol(h.symbol) ? 'MF' : h.symbol.replace(/\.[A-Z]+$/, '').slice(0, 3);

const symbolLabel = (sym?: string | null) => {
  if (!sym) return '';
  if (isMutualFundSymbol(sym)) {
    return market.quotes[sym]?.name?.split(' - ')[0] ?? sym;
  }
  return sym.replace(/\.[A-Z]+$/, '');
};

const formatPrice = (n: number) => {
  const sym = currency.value === 'INR' ? '₹' : `${currency.value} `;
  return `${sym}${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
};

const formatUnits = (n: number) =>
  Number.isInteger(n) ? String(n) : n.toLocaleString('en-IN', { maximumFractionDigits: 4 });

const refreshPrices = async () => {
  await refreshPortfolioPrices(true);
  if (!market.error) flash('Prices updated');
};

const thisMonthInvested = computed(() =>
  store.investTxs
    .filter((t) => t.kind === 'investment' && t.occurred_on.startsWith(ym))
    .reduce((s, t) => s + t.amount, 0)
);

const history = computed(() => store.investTxs.slice(0, shown.value));
const received = computed(() => Math.max(0, (Number(wAmount.value) || 0) - (Number(wFee.value) || 0)));

const flash = (m: string) => {
  toast.value = m;
  setTimeout(() => (toast.value = ''), 1800);
};

const dateLabel = (iso: string) => (iso.startsWith(String(new Date().getFullYear())) ? dayLabel(iso) : `${dayLabel(iso)} ${iso.slice(0, 4)}`);

const addCat = async () => {
  const cat = await addCategory(newCategory.value, 'investment');
  if (cat) {
    categoryId.value = cat.id;
    wCategoryId.value = cat.id;
    sipCategory.value ??= cat.id;
    newCategory.value = '';
  }
};

const save = async () => {
  const value = Number(amount.value);
  if (!Number.isFinite(value) || value <= 0) return;

  const tx = await addTx({
    kind: 'investment',
    categoryId: categoryId.value,
    accountId: accountId.value,
    goalId: goalId.value || null,
    symbol: symbol.value.trim().toUpperCase() || null,
    units: Number(units.value) > 0 ? Number(units.value) : null,
    note: note.value,
    qty: 1,
    amount: value,
    date: date.value
  });

  if (!tx) return;

  rememberAccount('investment', accountId.value);
  flash(`Invested ${money(value)}`);
  symbol.value = '';
  units.value = '';
  unitsAutoFilled.value = false;
  note.value = '';
  amount.value = '';
  amountAutoFilled.value = false;
  goalId.value = '';
};

const withdraw = async () => {
  const value = Number(wAmount.value);
  const fee = Number(wFee.value) || 0;
  if (!Number.isFinite(value) || value <= 0 || fee < 0 || fee > value || wUnitsExceedHeld.value) return;

  const tx = await addTx({
    kind: 'withdrawal',
    categoryId: wCategoryId.value,
    accountId: wAccountId.value,
    goalId: wGoalId.value || null,
    symbol: wSymbol.value.trim().toUpperCase() || null,
    units: Number(wUnits.value) > 0 ? Number(wUnits.value) : null,
    note: wNote.value,
    qty: 1,
    amount: value,
    fee,
    date: wDate.value
  });

  if (!tx) return;

  rememberAccount('income', wAccountId.value);
  flash(`Withdrew ${money(value)} · received ${money(value - fee)}`);
  wSymbol.value = '';
  wUnits.value = '';
  wNote.value = '';
  wAmount.value = '';
  wAmountAutoFilled.value = false;
  wFee.value = '';
  wGoalId.value = '';
};

const saveSip = async () => {
  const value = Number(sipAmount.value);
  if (!sipLabel.value.trim() || !Number.isFinite(value) || value <= 0) return;

  await saveRecurring({
    label: sipLabel.value.trim(),
    kind: 'investment',
    category_id: sipCategory.value,
    account_id: sipAccountId.value,
    symbol: sipSymbol.value.trim().toUpperCase() || null,
    amount: value,
    every_n_months: 1,
    day_of_month: Math.min(28, Math.max(1, Number(sipDay.value) || 1)),
    anchor_month: `${ym}-01`,
    active: true
  });

  sipLabel.value = '';
  sipSymbol.value = '';
  sipAmount.value = '';
  showSip.value = false;
  flash('SIP saved');
};

const toggleSip = async (id: string, active: boolean) => {
  await setRecurringActive(id, active);
  flash(active ? 'SIP resumed' : 'SIP stopped — past units stay tracked');
};

const post = async () => {
  const n = await applyRecurring(ym);
  flash(n ? `Posted ${n} item${n > 1 ? 's' : ''}` : 'Already up to date');
};
</script>

<template>
  <div class="screen">
    <TopBar title="Investments" subtitle="All time" back="/" />

    <!-- all-time position -->
    <section class="hero" style="background: linear-gradient(135deg, #6f42c1, #3b2a96)">
      <div class="row" style="position: relative; z-index: 1; justify-content: space-between; align-items: center">
        <div class="k">{{ livePortfolio.hasLiveValues ? 'Current market value' : 'Currently invested (cost)' }}</div>
        <button
          v-if="livePortfolio.holdings.length"
          type="button"
          class="hero-refresh"
          :disabled="market.loading"
          aria-label="Refresh stock prices"
          @click="refreshPrices"
        >
          <Icon name="refresh" :size="14" :class="{ spin: market.loading }" />
          {{ market.loading ? 'Updating…' : updatedAgo(market.lastUpdated) || 'Refresh' }}
        </button>
      </div>

      <div class="big">{{ money(livePortfolio.totalCurrentValue) }}</div>

      <div v-if="livePortfolio.hasLiveValues" class="pnl-row">
        <span class="pnl-badge" :class="livePortfolio.totalPnl >= 0 ? 'up' : 'down'">
          {{ livePortfolio.totalPnl >= 0 ? '+' : '' }}{{ money(livePortfolio.totalPnl) }}
          ({{ livePortfolio.totalPnl >= 0 ? '+' : '' }}{{ livePortfolio.totalPnlPct.toFixed(1) }}%)
        </span>
        <span v-if="livePortfolio.totalDayChange" class="k">
          Today {{ livePortfolio.totalDayChange >= 0 ? '+' : '' }}{{ money(livePortfolio.totalDayChange) }}
        </span>
      </div>

      <div class="split">
        <div>
          <div class="k">{{ livePortfolio.hasLiveValues ? 'Invested (cost)' : 'Total invested' }}</div>
          <div class="v">{{ money(livePortfolio.hasLiveValues ? livePortfolio.holding : livePortfolio.invested) }}</div>
        </div>
        <div>
          <div class="k">Withdrawn</div>
          <div class="v">{{ money(livePortfolio.withdrawn) }}</div>
        </div>
      </div>

      <div class="row" style="position: relative; z-index: 1; justify-content: space-between; margin-top: 10px">
        <span class="k">{{ monthLabel(ym) }}: +{{ money(thisMonthInvested) }}</span>
        <span v-if="livePortfolio.fees" class="k">Charges paid: {{ money(livePortfolio.fees) }}</span>
      </div>
    </section>

    <!-- live stock & mutual fund holdings -->
    <template v-if="livePortfolio.holdings.length">
      <div class="section-title">
        Stocks &amp; funds · live market
        <button class="link" :disabled="market.loading" @click="refreshPrices">
          {{ market.loading ? 'Updating…' : 'Refresh' }}
        </button>
      </div>

      <div v-if="market.error" class="panel tiny c-expense" style="margin-bottom: 10px">
        {{ market.error }}
      </div>

      <div class="panel list">
        <div v-for="h in livePortfolio.holdings" :key="h.symbol" class="item t-invest">
          <span class="avatar stock-av">{{ holdingAvatar(h) }}</span>
          <div class="body">
            <div class="title stock-title">
              <span class="stock-name">{{ holdingDisplayName(h) }}</span>
              <span v-if="h.price !== null" class="tiny muted" style="font-weight: 500; flex: none">
                {{ isMutualFundSymbol(h.symbol) ? 'NAV ' : '' }}{{ formatPrice(h.price) }}
                <span
                  v-if="!isMutualFundSymbol(h.symbol) && h.dayChangePct !== null"
                  :class="h.dayChangePct >= 0 ? 'c-income' : 'c-expense'"
                >
                  {{ h.dayChangePct >= 0 ? '+' : '' }}{{ h.dayChangePct.toFixed(1) }}%
                </span>
              </span>
            </div>
            <div class="meta">
              <template v-if="h.units > 0">
                {{ formatUnits(h.units) }} {{ isMutualFundSymbol(h.symbol) ? 'units' : 'sh' }} · avg
                {{ formatPrice(h.avgBuyPrice) }} · cost {{ money(h.costBasis) }}
              </template>
              <template v-else>
                Cost {{ money(h.costBasis) }} · edit entry to add {{ isMutualFundSymbol(h.symbol) ? 'units' : 'shares' }}
              </template>
            </div>
          </div>
          <div class="stock-val">
            <div class="amt c-invest">{{ money(h.currentValue ?? h.costBasis) }}</div>
            <div v-if="h.pnl !== null && h.pnlPct !== null" class="tiny" :class="h.pnl >= 0 ? 'c-income' : 'c-expense'">
              {{ h.pnl >= 0 ? '+' : '' }}{{ money(h.pnl) }} ({{ h.pnl >= 0 ? '+' : '' }}{{ h.pnlPct.toFixed(1) }}%)
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- by fund -->
    <template v-if="livePortfolio.funds.length">
      <div class="section-title">By fund</div>
      <div class="panel list">
        <div v-for="f in livePortfolio.funds" :key="f.id" class="item t-invest">
          <span class="avatar">{{ f.name.charAt(0) }}</span>
          <div class="body">
            <div class="title">{{ f.name }}</div>
            <div class="meta">
              In {{ money(f.invested) }}<template v-if="f.withdrawn"> · out {{ money(f.withdrawn) }}</template
              ><template v-if="f.fees"> · charges {{ money(f.fees) }}</template>
            </div>
            <div v-if="f.withdrawn" class="meter">
              <i :style="{ width: `${Math.min(100, (f.withdrawn / (f.invested || 1)) * 100)}%` }"></i>
            </div>
          </div>
          <div class="amt c-invest">{{ money(f.holding) }}</div>
        </div>
      </div>
    </template>

    <!-- add / withdraw -->
    <div class="seg" role="tablist" style="margin-top: 18px">
      <button type="button" role="tab" :class="{ on: mode === 'invest' }" @click="mode = 'invest'">
        <Icon name="invest" :size="16" /> Invest
      </button>
      <button type="button" role="tab" :class="{ on: mode === 'withdraw' }" @click="mode = 'withdraw'">
        <Icon name="income" :size="16" /> Withdraw
      </button>
    </div>

    <div v-if="mode === 'invest'" class="panel">
      <div class="chips scroll" style="margin-bottom: 12px">
        <button
          v-for="c in cats"
          :key="c.id"
          class="chip"
          :class="{ on: c.id === categoryId }"
          @click="categoryId = c.id"
        >
          {{ c.name }}
        </button>
      </div>

      <div class="row" style="margin-bottom: 12px">
        <input v-model="newCategory" class="input" placeholder="New fund / category" />
        <button class="btn sm" :disabled="!newCategory.trim()" @click="addCat">Add</button>
      </div>

      <PaymentPicker v-model="accountId" label="Paid from" allow-none none-label="Old / no account" :date="date" />

      <template v-if="store.schemaV4Ready">
        <StockPicker v-model="symbol" :quick-symbols="heldSymbols" @select="onStockSelected" />

        <label v-if="symbol" class="field">
          <div class="row" style="justify-content: space-between">
            <span>{{ isMutualFundSymbol(symbol) ? 'Units allotted' : 'Shares / units' }}</span>
            <button
              v-if="Number(amount) > 0 && selectedUnitPrice"
              type="button"
              class="link"
              @click="calcUnitsFromAmount"
            >
              Calc from amount
            </button>
          </div>
          <input
            v-model="units"
            class="input"
            inputmode="decimal"
            :placeholder="isMutualFundSymbol(symbol) ? 'auto-calculated from NAV' : 'e.g. 5'"
            @input="unitsAutoFilled = false"
          />
        </label>
      </template>

      <label class="field">
        <span>Amount</span>
        <div class="amount-field">
          <span class="cur">₹</span>
          <input
            v-model="amount"
            inputmode="decimal"
            placeholder="0"
            enterkeyhint="done"
            @input="amountAutoFilled = false"
            @keyup.enter="save"
          />
        </div>
      </label>

      <div class="grid2">
        <label class="field">
          <span>Remarks</span>
          <input v-model="note" class="input" placeholder="optional" />
        </label>
        <label class="field">
          <span>Date</span>
          <input v-model="date" class="input" type="date" />
        </label>
      </div>

      <label v-if="store.schemaV3Ready && store.goals.length" class="field">
        <span>Counts toward goal</span>
        <select v-model="goalId" class="input">
          <option value="">— None —</option>
          <option v-for="g in store.goals" :key="g.id" :value="g.id">{{ g.name }}</option>
        </select>
      </label>

      <button class="btn primary block lg" :disabled="!Number(amount)" @click="save">
        <Icon name="check" :size="20" /> Add investment
      </button>

      <p v-if="!store.schemaV4Ready" class="tiny muted" style="margin: 10px 0 0">
        For live stock market values, run <code>tracker/supabase/schema_v4.sql</code> once in the Supabase SQL Editor.
      </p>
    </div>

    <div v-else class="panel">
      <div v-if="!canWithdraw" class="panel" style="background: var(--lend-soft); border-color: transparent">
        <strong style="color: var(--lend)">One-time backend update needed</strong>
        <p class="tiny" style="margin: 6px 0 0">
          Run <code>tracker/supabase/schema_v3.sql</code> in the Supabase SQL Editor to record withdrawals and charges.
        </p>
      </div>

      <template v-else>
        <div class="chips scroll" style="margin-bottom: 12px">
          <button
            v-for="c in cats"
            :key="c.id"
            class="chip"
            :class="{ on: c.id === wCategoryId }"
            @click="wCategoryId = c.id"
          >
            {{ c.name }}
          </button>
        </div>

        <PaymentPicker v-model="wAccountId" label="Received into" allow-none none-label="Not tracked" :date="wDate" />

        <template v-if="store.schemaV4Ready && livePortfolio.holdings.length">
          <div class="field">
            <span>Selling from your holdings</span>
            <div class="chips scroll">
              <button
                type="button"
                class="chip"
                :class="{ on: !wSymbol }"
                @click="pickWithdrawHolding('')"
              >
                Other / untracked
              </button>
              <button
                v-for="h in livePortfolio.holdings"
                :key="h.symbol"
                type="button"
                class="chip"
                :class="{ on: wSymbol === h.symbol }"
                @click="pickWithdrawHolding(h.symbol)"
              >
                {{ symbolLabel(h.symbol) }}
                <template v-if="h.units > 0">
                  · {{ formatUnits(h.units) }} {{ isMutualFundSymbol(h.symbol) ? 'u' : 'sh' }}
                </template>
              </button>
            </div>
          </div>

          <div v-if="selectedWithdrawHolding" class="holding-summary">
            <div class="tiny muted">
              Holding
              <strong style="color: var(--text)">
                {{ formatUnits(selectedWithdrawHolding.units) }}
                {{ isMutualFundSymbol(selectedWithdrawHolding.symbol) ? 'units' : 'shares' }}
              </strong>
              <template v-if="selectedWithdrawHolding.price !== null">
                · {{ isMutualFundSymbol(selectedWithdrawHolding.symbol) ? 'NAV ' : '' }}{{ formatPrice(selectedWithdrawHolding.price) }}
                · value <strong style="color: var(--text)">{{ money(selectedWithdrawHolding.currentValue ?? selectedWithdrawHolding.costBasis) }}</strong>
              </template>
            </div>
          </div>

          <label v-if="selectedWithdrawHolding" class="field">
            <div class="row" style="justify-content: space-between">
              <span>{{ isMutualFundSymbol(selectedWithdrawHolding.symbol) ? 'Units redeemed' : 'Shares sold' }}</span>
              <button
                v-if="selectedWithdrawHolding.units > 0"
                type="button"
                class="link"
                @click="sellAllUnits"
              >
                Sell all ({{ formatUnits(selectedWithdrawHolding.units) }})
              </button>
            </div>
            <input
              v-model="wUnits"
              class="input"
              inputmode="decimal"
              :placeholder="`Max ${formatUnits(selectedWithdrawHolding.units)}`"
            />
            <small v-if="wUnitsExceedHeld" class="tiny c-expense">
              You only hold {{ formatUnits(selectedWithdrawHolding.units) }}
              {{ isMutualFundSymbol(selectedWithdrawHolding.symbol) ? 'units' : 'shares' }}.
            </small>
          </label>
        </template>

        <div class="grid2">
          <label class="field">
            <span>Amount withdrawn</span>
            <input
              v-model="wAmount"
              class="input"
              inputmode="decimal"
              placeholder="0"
              @input="wAmountAutoFilled = false"
            />
          </label>
          <label class="field">
            <span>Charges / tax</span>
            <input v-model="wFee" class="input" inputmode="decimal" placeholder="0" />
          </label>
        </div>

        <div class="stat-hero t-income" style="padding: 10px 14px; margin-bottom: 12px">
          <div class="k">You receive</div>
          <div class="v" style="font-size: 22px">{{ money(received) }}</div>
        </div>

        <div class="grid2">
          <label class="field">
            <span>Remarks</span>
            <input v-model="wNote" class="input" placeholder="optional" />
          </label>
          <label class="field">
            <span>Date</span>
            <input v-model="wDate" class="input" type="date" />
          </label>
        </div>

        <label v-if="store.goals.length" class="field">
          <span>Reduces goal</span>
          <select v-model="wGoalId" class="input">
            <option value="">— None —</option>
            <option v-for="g in store.goals" :key="g.id" :value="g.id">{{ g.name }}</option>
          </select>
        </label>

        <button
          class="btn primary block lg"
          :disabled="!Number(wAmount) || Number(wFee) > Number(wAmount) || wUnitsExceedHeld"
          @click="withdraw"
        >
          <Icon name="check" :size="20" /> Record withdrawal
        </button>
      </template>
    </div>

    <!-- SIPs -->
    <div class="section-title">
      Monthly SIPs · {{ money(sipTotal) }}
      <button class="link" @click="showSip = !showSip">{{ showSip ? 'Cancel' : '+ Add SIP' }}</button>
    </div>

    <div class="panel">
      <div v-if="!activeSips.length && !stoppedSips.length && !showSip" class="muted tiny">
        Add each SIP once (linked to its mutual fund or stock), then post them every month with one tap.
      </div>

      <div v-if="activeSips.length" class="list">
        <div v-for="r in activeSips" :key="r.id" class="item t-invest">
          <span class="avatar"><Icon name="repeat" :size="18" /></span>
          <div class="body">
            <div class="title">{{ r.label }}</div>
            <div class="meta">
              {{ categoryById(r.category_id)?.name ?? 'Uncategorised'
              }}<template v-if="r.symbol"> · {{ symbolLabel(r.symbol) }}</template> · day {{ r.day_of_month
              }}<template v-if="accountById(r.account_id)"> · {{ accountById(r.account_id)?.name }}</template>
            </div>
          </div>
          <div class="amt">{{ money(r.amount) }}</div>
          <button type="button" class="btn sm sip-btn" @click="toggleSip(r.id, false)">Stop</button>
          <DeleteButton label="Delete SIP" @confirm="deleteRecurring(r.id)" />
        </div>
      </div>

      <button v-if="activeSips.length" class="btn primary block" style="margin-top: 10px" @click="post">
        Post to {{ monthLabel(ym) }}
      </button>

      <div v-if="stoppedSips.length" class="stopped-wrap">
        <div class="tiny muted" style="margin-bottom: 6px">
          Stopped SIPs · past units remain invested and keep updating
        </div>
        <div class="list">
          <div v-for="r in stoppedSips" :key="r.id" class="item stopped-item">
            <span class="avatar"><Icon name="repeat" :size="18" /></span>
            <div class="body">
              <div class="title">
                {{ r.label }} <span class="stopped-pill">Stopped</span>
              </div>
              <div class="meta">
                {{ money(r.amount) }}/mo<template v-if="r.symbol"> · {{ symbolLabel(r.symbol) }}</template>
              </div>
            </div>
            <button type="button" class="btn sm sip-btn" @click="toggleSip(r.id, true)">Resume</button>
            <DeleteButton label="Delete SIP" @confirm="deleteRecurring(r.id)" />
          </div>
        </div>
      </div>

      <div v-if="showSip" style="margin-top: 14px">
        <StockPicker
          v-if="store.schemaV4Ready"
          v-model="sipSymbol"
          default-kind="mf"
          label="Link mutual fund / stock (for live NAV)"
          :quick-symbols="heldSymbols"
          @select="onSipStockSelected"
        />

        <label class="field">
          <span>Fund name</span>
          <input v-model="sipLabel" class="input" placeholder="Parag Parikh Flexi Cap / Nifty 50" />
        </label>

        <div class="grid2">
          <label class="field">
            <span>Amount</span>
            <input v-model="sipAmount" class="input" inputmode="decimal" placeholder="0" />
          </label>
          <label class="field">
            <span>Day of month</span>
            <input v-model="sipDay" class="input" inputmode="numeric" />
          </label>
        </div>

        <label class="field">
          <span>Category</span>
          <select v-model="sipCategory" class="input">
            <option v-for="c in cats" :key="c.id" :value="c.id">{{ c.name }}</option>
          </select>
        </label>

        <PaymentPicker v-if="store.schemaV3Ready" v-model="sipAccountId" label="Paid from" allow-none />

        <button class="btn primary block" @click="saveSip">Save SIP</button>
      </div>
    </div>

    <!-- all-time history -->
    <div class="section-title">History · {{ store.investTxs.length }} entries</div>

    <div v-if="!store.investTxs.length" class="empty tiny">Nothing invested yet.</div>

    <div v-else class="panel list">
      <div v-for="t in history" :key="t.id" class="item" :class="t.kind === 'withdrawal' ? 't-income' : 't-invest'">
        <span class="avatar">
          <Icon :name="t.kind === 'withdrawal' ? 'income' : 'invest'" :size="18" />
        </span>
        <div class="body">
          <div class="title">{{ t.note || categoryById(t.category_id)?.name }}</div>
          <div class="meta">
            {{ t.kind === 'withdrawal' ? 'Withdrawal' : categoryById(t.category_id)?.name
            }}<template v-if="t.symbol"> · {{ symbolLabel(t.symbol) }}<template v-if="t.units"> ({{ formatUnits(t.units) }} {{ isMutualFundSymbol(t.symbol) ? 'u' : 'sh' }})</template></template> ·
            {{ accountById(t.account_id)?.name ?? 'no account' }} · {{ dateLabel(t.occurred_on)
            }}<template v-if="t.kind === 'withdrawal' && t.fee"> · charges {{ money(t.fee) }}</template>
          </div>
        </div>
        <div class="amt" :class="t.kind === 'withdrawal' ? 'c-income' : 'c-invest'">
          {{ t.kind === 'withdrawal' ? '+' : '' }}{{ money(t.kind === 'withdrawal' ? t.amount - (t.fee ?? 0) : t.amount) }}
        </div>
        <button type="button" class="icon-btn" aria-label="Edit entry" @click="editing = t">
          <Icon name="edit" :size="16" />
        </button>
        <DeleteButton @confirm="deleteTx(t.id)" />
      </div>

      <button v-if="store.investTxs.length > shown" class="btn block sm" style="margin: 8px 0" @click="shown += 25">
        Show more
      </button>
    </div>

    <TxEditSheet :tx="editing" @close="editing = null" />

    <div v-if="toast" class="toast"><Icon name="check" :size="18" /> {{ toast }}</div>
  </div>
</template>

<style scoped>
.seg {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px;
  padding: 4px;
  margin-bottom: 12px;
  border-radius: 14px;
  background: var(--surface-2);
}

.seg button {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 40px;
  border: 0;
  border-radius: 11px;
  background: transparent;
  color: var(--muted);
  font-weight: 650;
  font-size: 14px;
  cursor: pointer;
}

.seg button.on {
  background: var(--surface);
  color: var(--text);
  box-shadow: var(--shadow);
}

.icon-btn {
  display: grid;
  place-items: center;
  flex: none;
  width: 36px;
  height: 36px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
}

.icon-btn:active {
  background: var(--surface-2);
}

.hero-refresh {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 10px;
  border: 0;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.16);
  color: #fff;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.hero-refresh:disabled {
  opacity: 0.7;
}

.pnl-row {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-top: 4px;
}

.pnl-badge {
  display: inline-flex;
  align-items: center;
  padding: 3px 9px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 700;
}

.pnl-badge.up {
  background: rgba(53, 208, 127, 0.22);
  color: #b9ffd8;
}

.pnl-badge.down {
  background: rgba(255, 107, 107, 0.24);
  color: #ffd0d0;
}

.stock-av {
  font-size: 11px;
  font-weight: 800;
  letter-spacing: -0.02em;
}

.stock-title {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.stock-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.stock-val {
  text-align: right;
  flex: none;
}

.sip-btn {
  flex: none;
  padding: 5px 10px;
  font-size: 12px;
}

.stopped-wrap {
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid var(--line);
}

.stopped-item {
  opacity: 0.72;
}

.stopped-pill {
  display: inline-block;
  margin-left: 6px;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--surface-2);
  color: var(--muted);
  font-size: 11px;
  font-weight: 600;
  vertical-align: middle;
}

.holding-summary {
  padding: 8px 12px;
  margin-bottom: 12px;
  border-radius: 12px;
  background: var(--invest-soft);
}

.spin {
  animation: spin 0.9s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
