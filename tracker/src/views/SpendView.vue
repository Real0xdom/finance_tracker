<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import DeleteButton from '../components/DeleteButton.vue';
import Icon from '../components/Icon.vue';
import PaymentPicker from '../components/PaymentPicker.vue';
import TopBar from '../components/TopBar.vue';
import TxEditSheet from '../components/TxEditSheet.vue';
import { dayLabel, money, todayISO } from '../lib/format';
import {
  accountById,
  addCategory,
  addTx,
  categoriesOf,
  categoryById,
  defaultExpenseAccount,
  deleteTx,
  loadMonth,
  preferredAccountId,
  rememberAccount,
  store,
  suggestions,
  txOf
} from '../lib/store';
import type { Tx } from '../lib/types';
import type { Category, Suggestion } from '../lib/types';

/**
 * Fast expense entry. The search box is the only thing you must touch: it matches
 * both previously entered items ("egg") and categories ("grocery"), so a repeat
 * purchase is two taps and a number.
 */
const query = ref('');
const date = ref(todayISO());
const categoryId = ref<string | null>(null);
const accountId = ref<string | null>(preferredAccountId('expense'));
const editing = ref<Tx | null>(null);
const note = ref('');
const qty = ref('1');
const amount = ref('');
const toast = ref('');
const saving = ref(false);

watch(
  defaultExpenseAccount,
  (acc) => {
    if (!accountId.value && acc) accountId.value = acc.id;
  },
  { immediate: true }
);

const searchEl = ref<HTMLInputElement>();
const amountEl = ref<HTMLInputElement>();

onMounted(async () => {
  await loadMonth(date.value.slice(0, 7));
  searchEl.value?.focus();
});

const expenseCategories = computed(() => categoriesOf('expense'));
const chosen = computed(() => categoryById(categoryId.value));

const norm = (s: string) => s.toLowerCase().trim();

/** Past items whose note or category matches the query. Empty query = most used. */
const matchedItems = computed<Suggestion[]>(() => {
  const q = norm(query.value);
  const pool = suggestions.value.filter((s) => s.kind === 'expense');

  if (!q) return pool.slice(0, 8);

  return pool
    .filter((s) => norm(s.note).includes(q) || norm(s.categoryName).includes(q))
    .slice(0, 10);
});

const matchedCategories = computed<Category[]>(() => {
  const q = norm(query.value);
  if (!q) return showAllCategories.value ? expenseCategories.value : expenseCategories.value.slice(0, 10);
  return expenseCategories.value.filter((c) => norm(c.name).includes(q));
});

const showAllCategories = ref(false);
const hiddenCategoryCount = computed(() =>
  query.value.trim() || showAllCategories.value ? 0 : Math.max(0, expenseCategories.value.length - 10)
);

const isToday = computed(() => date.value === todayISO());

const goToday = async () => {
  date.value = todayISO();
  await loadMonth(date.value.slice(0, 7));
};

/** Offer to create a category only when the query looks deliberate and is unused. */
const canCreate = computed(() => {
  const q = norm(query.value);
  return q.length >= 2 && !expenseCategories.value.some((c) => norm(c.name) === q);
});

const focusAmount = async () => {
  await nextTick();
  amountEl.value?.focus();
  amountEl.value?.select();
};

const pickItem = async (s: Suggestion) => {
  categoryId.value = s.categoryId;
  note.value = s.note;
  amount.value = String(Math.round(s.lastAmount));
  query.value = '';
  await focusAmount();
};

const pickCategory = async (c: Category) => {
  categoryId.value = c.id;
  // the query was a category search, so it is not a useful note
  note.value = '';
  query.value = '';
  await focusAmount();
};

const createCategory = async () => {
  const cat = await addCategory(query.value, 'expense');
  if (cat) await pickCategory(cat);
};

const flash = (message: string) => {
  toast.value = message;
  setTimeout(() => (toast.value = ''), 1600);
};

const save = async () => {
  const value = Number(amount.value);
  if (!categoryId.value || !Number.isFinite(value) || value <= 0) return;

  saving.value = true;

  const tx = await addTx({
    kind: 'expense',
    categoryId: categoryId.value,
    accountId: accountId.value,
    note: note.value,
    qty: Number(qty.value) || 1,
    amount: value,
    date: date.value
  });

  saving.value = false;
  if (!tx) return;

  rememberAccount('expense', accountId.value);
  flash(`Added ${money(value)}`);

  // keep the category so the next item in the same shop is one field away
  note.value = '';
  qty.value = '1';
  amount.value = '';
  await nextTick();
  searchEl.value?.focus();
};

// ------------------------------------------------------------- day breakdown
const dayRows = computed(() =>
  txOf(date.value.slice(0, 7))
    .filter((t) => t.kind === 'expense' && t.occurred_on === date.value)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
);

const dayTotal = computed(() => dayRows.value.reduce((s, t) => s + t.amount, 0));

const changeDay = async (delta: number) => {
  const d = new Date(`${date.value}T00:00:00`);
  d.setDate(d.getDate() + delta);

  const pad = (n: number) => String(n).padStart(2, '0');
  date.value = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  await loadMonth(date.value.slice(0, 7));
};

const remove = async (id: string) => {
  await deleteTx(id);
  flash('Deleted');
};
</script>

<template>
  <div class="screen">
    <TopBar title="Add spend" :subtitle="`${money(dayTotal)} spent ${isToday ? 'today' : 'on ' + dayLabel(date)}`" back="/" />

    <div class="search-wrap">
      <Icon name="search" :size="20" />
      <input
        ref="searchEl"
        v-model="query"
        class="search"
        placeholder="Search item or category…"
        autocapitalize="none"
        autocomplete="off"
        enterkeyhint="search"
      />
    </div>

    <!-- previously entered items: the fastest path for anything repeated -->
    <template v-if="matchedItems.length">
      <div class="section-title">{{ query ? 'Matching items' : 'You add these often' }}</div>
      <div class="chips">
        <button v-for="s in matchedItems" :key="s.categoryId + s.note" class="chip" @click="pickItem(s)">
          {{ s.note }}
          <span class="amt">{{ s.categoryName }} · {{ money(s.lastAmount) }}</span>
        </button>
      </div>
    </template>

    <div class="section-title">Categories</div>
    <div class="chips">
      <button
        v-for="c in matchedCategories"
        :key="c.id"
        class="chip"
        :class="{ on: c.id === categoryId }"
        @click="pickCategory(c)"
      >
        <Icon v-if="c.id === categoryId" name="check" :size="16" />
        {{ c.name }}
      </button>

      <button v-if="hiddenCategoryCount" class="chip dashed" @click="showAllCategories = true">
        +{{ hiddenCategoryCount }} more
      </button>

      <button v-if="canCreate" class="chip dashed" @click="createCategory">
        <Icon name="plus" :size="16" /> Create “{{ query.trim() }}”
      </button>
    </div>

    <!-- entry form; enabled as soon as a category is chosen -->
    <div class="panel" style="margin-top: 16px">
      <div class="row" style="margin-bottom: 12px">
        <span class="avatar t-expense">{{ chosen ? chosen.name.charAt(0) : '?' }}</span>
        <div style="flex: 1; min-width: 0">
          <strong v-if="chosen" style="display: block">{{ chosen.name }}</strong>
          <span v-else class="muted">Pick a category above</span>
        </div>
        <button v-if="chosen" class="btn sm" @click="categoryId = null">Change</button>
      </div>

      <!-- the date the entry is saved on -->
      <div class="date-nav" style="margin-bottom: 12px">
        <button type="button" aria-label="Previous day" @click="changeDay(-1)">
          <Icon name="chevron-left" :size="20" />
        </button>
        <span class="label">
          <Icon name="calendar" :size="15" style="display: inline-block; vertical-align: -2px; margin-right: 4px" />
          {{ isToday ? 'Today' : dayLabel(date) }}
        </span>
        <button v-if="!isToday" type="button" class="today" style="width: auto; padding: 0 10px; font-size: 13px; font-weight: 650" @click="goToday">
          Today
        </button>
        <button type="button" aria-label="Next day" :disabled="date >= todayISO()" @click="changeDay(1)">
          <Icon name="chevron-right" :size="20" />
        </button>
      </div>

      <PaymentPicker v-model="accountId" label="Paid with" allow-none none-label="Not tracked" spending :date="date" />

      <label class="field">
        <span>Amount (total)</span>
        <div class="amount-field">
          <span class="cur">₹</span>
          <input
            ref="amountEl"
            v-model="amount"
            inputmode="decimal"
            placeholder="0"
            enterkeyhint="done"
            @keyup.enter="save"
          />
        </div>
      </label>

      <div class="grid2" style="grid-template-columns: 2fr 1fr">
        <label class="field">
          <span>Remarks</span>
          <input
            v-model="note"
            class="input"
            placeholder="e.g. eggs"
            autocapitalize="sentences"
            autocomplete="off"
            @keyup.enter="focusAmount"
          />
        </label>
        <label class="field">
          <span>Qty</span>
          <input v-model="qty" class="input" inputmode="decimal" />
        </label>
      </div>

      <button class="btn primary block lg" :disabled="!categoryId || !Number(amount) || saving" @click="save">
        <Icon v-if="!saving" name="check" :size="20" />
        {{ saving ? 'Saving…' : chosen && Number(amount) ? `Add ${money(Number(amount))}` : 'Add expense' }}
      </button>
    </div>

    <!-- per-day view of what was saved -->
    <div class="section-title">
      {{ isToday ? 'Today' : dayLabel(date) }}
      <span style="text-transform: none; letter-spacing: 0">{{ money(dayTotal) }}</span>
    </div>

    <div v-if="!dayRows.length" class="empty tiny">No spending recorded on this day.</div>

    <div v-else class="panel list">
      <div v-for="t in dayRows" :key="t.id" class="item t-expense">
        <span class="avatar">{{ (categoryById(t.category_id)?.name ?? '?').charAt(0) }}</span>
        <div class="body">
          <div class="title">{{ t.note || categoryById(t.category_id)?.name }}</div>
          <div class="meta">
            {{ categoryById(t.category_id)?.name
            }}<template v-if="accountById(t.account_id)"> · {{ accountById(t.account_id)?.name }}</template
            ><template v-if="t.qty !== 1"> · ×{{ t.qty }}</template>
          </div>
        </div>
        <div class="amt c-expense">{{ money(t.amount) }}</div>
        <button type="button" class="icon-btn" aria-label="Edit entry" @click="editing = t">
          <Icon name="edit" :size="16" />
        </button>
        <DeleteButton @confirm="remove(t.id)" />
      </div>
    </div>

    <TxEditSheet :tx="editing" @close="editing = null" />

    <div v-if="toast" class="toast"><Icon name="check" :size="18" /> {{ toast }}</div>
    <div v-if="store.loadingMonth" class="syncing pill">syncing…</div>
  </div>
</template>
