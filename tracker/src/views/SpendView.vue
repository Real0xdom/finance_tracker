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
  categoryUsage,
  defaultExpenseAccount,
  deleteTx,
  loadMonth,
  preferredAccountId,
  rememberAccount,
  store,
  suggestions,
  txOf
} from '../lib/store';
import type { Category, Suggestion, Tx } from '../lib/types';

/**
 * Fast expense entry with smart category ranking, auto-recommendation as you type,
 * recent spent quick-repeat, and frequent items.
 */
const query = ref('');
const date = ref(todayISO());
const categoryId = ref<string | null>(null);
/** True once the user explicitly taps a category; prevents auto-select from overriding their choice. */
const manualCategory = ref(false);
const autoSelected = ref(false);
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

const norm = (s: string) => s.toLowerCase().trim();

/** Keyword hints to match free-text remarks/search to the user's own category names. */
const KEYWORD_GROUPS: { keywords: string[]; catHints: string[] }[] = [
  {
    keywords: ['egg', 'milk', 'bread', 'veg', 'fruit', 'curd', 'paneer', 'rice', 'dal', 'atta', 'oil', 'blinkit', 'zepto', 'instamart', 'bigbasket', 'dmart', 'grocery', 'groceries', 'supermarket'],
    catHints: ['grocer', 'supermarket', 'kirana', 'kitchen', 'daily']
  },
  {
    keywords: ['swiggy', 'zomato', 'chai', 'tea', 'coffee', 'cafe', 'lunch', 'dinner', 'breakfast', 'snack', 'biryani', 'pizza', 'burger', 'dosa', 'idli', 'hotel', 'restaurant', 'canteen', 'food', 'juice', 'bakery'],
    catHints: ['food', 'dining', 'eat', 'meal', 'restaurant', 'snack', 'cafe']
  },
  {
    keywords: ['uber', 'ola', 'rapido', 'auto', 'cab', 'taxi', 'metro', 'bus', 'train', 'irctc', 'flight', 'petrol', 'diesel', 'fuel', 'parking', 'toll', 'fastag', 'ticket'],
    catHints: ['transport', 'travel', 'commute', 'fuel', 'petrol', 'cab', 'auto', 'vehicle']
  },
  {
    keywords: ['netflix', 'spotify', 'prime', 'hotstar', 'youtube', 'icloud', 'wifi', 'broadband', 'jio', 'airtel', 'vi', 'recharge', 'electricity', 'power', 'water', 'gas', 'cylinder', 'bill', 'emi'],
    catHints: ['bill', 'utilit', 'subscription', 'recharge', 'internet', 'phone', 'mobile']
  },
  {
    keywords: ['medicine', 'pharmacy', 'apollo', '1mg', 'pharmeasy', 'doctor', 'clinic', 'hospital', 'lab', 'test', 'xray', 'dental', 'tablet', 'med'],
    catHints: ['health', 'medic', 'doctor', 'hospital', 'pharma', 'care']
  },
  {
    keywords: ['amazon', 'flipkart', 'myntra', 'ajio', 'nykaa', 'shirt', 'shoes', 'clothes', 'jeans', 'dress', 'bag', 'watch', 'gift', 'shop'],
    catHints: ['shop', 'cloth', 'apparel', 'fashion', 'personal', 'gift']
  },
  {
    keywords: ['rent', 'maintenance', 'maid', 'cook', 'laundry', 'iron', 'cleaning', 'plumber', 'electrician'],
    catHints: ['rent', 'home', 'house', 'household', 'domestic']
  },
  {
    keywords: ['movie', 'bookmyshow', 'pvr', 'inox', 'game', 'club', 'bar', 'party', 'outing', 'trip'],
    catHints: ['entertain', 'fun', 'movie', 'outing', 'leisure', 'trip']
  },
  {
    keywords: ['salon', 'haircut', 'barber', 'gym', 'fitness', 'protein', 'shampoo', 'soap', 'cosmetic'],
    catHints: ['personal', 'groom', 'gym', 'fitness', 'self']
  }
];

/** Expense categories ranked by recent & frequent usage first. */
const expenseCategories = computed(() => {
  const usage = categoryUsage.value;
  return [...categoriesOf('expense')].sort((a, b) => {
    const ua = usage[a.id];
    const ub = usage[b.id];
    const scoreA = ua ? ua.recentUses * 3 + ua.uses : 0;
    const scoreB = ub ? ub.recentUses * 3 + ub.uses : 0;
    if (scoreB !== scoreA) return scoreB - scoreA;
    return a.sort - b.sort || a.name.localeCompare(b.name);
  });
});

const chosen = computed(() => categoryById(categoryId.value));

const expenseSuggestions = computed(() => suggestions.value.filter((s) => s.kind === 'expense'));

/** Smart category recommendation based on what the user typed in search or remarks. */
const recommendedCategory = computed<Category | null>(() => {
  const text = norm(query.value || note.value);
  if (text.length < 2) return null;

  // 1. Direct match on category name
  const directCat = expenseCategories.value.find((c) => norm(c.name) === text || norm(c.name).startsWith(text));
  if (directCat) return directCat;

  // 2. Match against user's own past items (exact -> startsWith -> includes)
  const exactItem = expenseSuggestions.value.find((s) => norm(s.note) === text);
  if (exactItem) return categoryById(exactItem.categoryId) ?? null;

  const prefixItem = expenseSuggestions.value.find((s) => norm(s.note).startsWith(text));
  if (prefixItem) return categoryById(prefixItem.categoryId) ?? null;

  const partialItem = expenseSuggestions.value.find((s) => norm(s.note).includes(text) || text.includes(norm(s.note)));
  if (partialItem) return categoryById(partialItem.categoryId) ?? null;

  // 3. Keyword-based match against user's existing categories
  for (const group of KEYWORD_GROUPS) {
    if (group.keywords.some((kw) => text.includes(kw))) {
      const cat = expenseCategories.value.find((c) => group.catHints.some((h) => norm(c.name).includes(h)));
      if (cat) return cat;
    }
  }

  return null;
});

/** Auto-pick top category on load when none is selected yet. */
const ensureSmartDefault = () => {
  if (!categoryId.value && !manualCategory.value && expenseCategories.value.length) {
    categoryId.value = expenseCategories.value[0].id;
    autoSelected.value = true;
  }
};

watch(expenseCategories, ensureSmartDefault, { immediate: true });

/** Auto-select recommended category while typing unless user explicitly locked another category. */
watch(recommendedCategory, (rec) => {
  if (rec && !manualCategory.value) {
    categoryId.value = rec.id;
    autoSelected.value = true;
  }
});

onMounted(async () => {
  await loadMonth(date.value.slice(0, 7));
  ensureSmartDefault();
  searchEl.value?.focus();
});

/** Recent distinct expenses (most recent first) for 1-tap repeat. */
const recentItems = computed<Suggestion[]>(() => {
  if (query.value.trim()) return [];
  return [...expenseSuggestions.value]
    .sort((a, b) => b.lastDate.localeCompare(a.lastDate) || b.uses - a.uses)
    .slice(0, 6);
});

/** Past items whose note or category matches the query. Empty query = most frequent + recent. */
const matchedItems = computed<Suggestion[]>(() => {
  const q = norm(query.value);
  const pool = expenseSuggestions.value;

  if (!q) {
    const recentKeys = new Set(recentItems.value.map((r) => `${r.categoryId}:${norm(r.note)}`));
    const rest = pool.filter((s) => !recentKeys.has(`${s.categoryId}:${norm(s.note)}`));
    // If the user has few total items, still show top frequent items
    return (rest.length >= 3 ? rest : pool).slice(0, 8);
  }

  return pool.filter((s) => norm(s.note).includes(q) || norm(s.categoryName).includes(q)).slice(0, 10);
});

const showAllCategories = ref(false);

const matchedCategories = computed<Category[]>(() => {
  const q = norm(query.value);
  let list = q ? expenseCategories.value.filter((c) => norm(c.name).includes(q)) : expenseCategories.value;

  // Float recommended category to the top if present
  const rec = recommendedCategory.value;
  if (rec && !list.some((c) => c.id === rec.id)) {
    list = [rec, ...list];
  } else if (rec && list.length > 1 && list[0].id !== rec.id) {
    list = [rec, ...list.filter((c) => c.id !== rec.id)];
  }

  if (!q && !showAllCategories.value) return list.slice(0, 10);
  return list;
});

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
  manualCategory.value = true;
  autoSelected.value = false;
  note.value = s.note;
  amount.value = String(Math.round(s.lastAmount));
  query.value = '';
  await focusAmount();
};

const pickCategory = async (c: Category) => {
  categoryId.value = c.id;
  manualCategory.value = true;
  autoSelected.value = false;
  // If user searched for a category name, don't copy the category name into remarks
  if (query.value.trim() && !norm(c.name).includes(norm(query.value))) {
    note.value = query.value.trim();
  }
  query.value = '';
  await focusAmount();
};

const clearCategory = () => {
  categoryId.value = null;
  manualCategory.value = true;
  autoSelected.value = false;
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
    note: note.value || query.value.trim(),
    qty: Number(qty.value) || 1,
    amount: value,
    date: date.value
  });

  saving.value = false;
  if (!tx) return;

  rememberAccount('expense', accountId.value);
  flash(`Added ${money(value)}`);

  // keep the category so the next item in the same shop is one field away,
  // but allow smart recommendations again once the user types something new
  note.value = '';
  query.value = '';
  qty.value = '1';
  amount.value = '';
  manualCategory.value = false;
  autoSelected.value = false;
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

    <!-- recent distinct expenses for 1-tap repeat -->
    <template v-if="recentItems.length">
      <div class="section-title">Recent spent</div>
      <div class="chips scroll">
        <button v-for="s in recentItems" :key="'r-' + s.categoryId + s.note" class="chip" @click="pickItem(s)">
          {{ s.note }}
          <span class="amt">{{ s.categoryName }} · {{ money(s.lastAmount) }}</span>
        </button>
      </div>
    </template>

    <!-- previously entered items: ranked by frequency + recency -->
    <template v-if="matchedItems.length">
      <div class="section-title">{{ query ? 'Matching items' : 'You add these often' }}</div>
      <div class="chips">
        <button v-for="s in matchedItems" :key="s.categoryId + s.note" class="chip" @click="pickItem(s)">
          {{ s.note }}
          <span class="amt">{{ s.categoryName }} · {{ money(s.lastAmount) }}</span>
        </button>
      </div>
    </template>

    <div class="section-title">
      Categories
      <span v-if="recommendedCategory" class="smart-tag">
        <Icon name="sparkle" :size="12" /> Suggested: {{ recommendedCategory.name }}
      </span>
    </div>
    <div class="chips">
      <button
        v-for="c in matchedCategories"
        :key="c.id"
        class="chip"
        :class="{ on: c.id === categoryId, suggested: recommendedCategory?.id === c.id && c.id !== categoryId }"
        @click="pickCategory(c)"
      >
        <Icon v-if="c.id === categoryId" name="check" :size="16" />
        <Icon v-else-if="recommendedCategory?.id === c.id" name="sparkle" :size="14" />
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
          <strong v-if="chosen" style="display: block">
            {{ chosen.name }}
            <span v-if="autoSelected" class="auto-pill">Smart pick</span>
          </strong>
          <span v-else class="muted">Pick a category above</span>
        </div>
        <button v-if="chosen" class="btn sm" @click="clearCategory">Change</button>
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
            placeholder="e.g. eggs, uber, chai"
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

      <div
        v-if="recommendedCategory && recommendedCategory.id !== categoryId"
        class="row"
        style="margin: -4px 0 12px; gap: 6px"
      >
        <span class="tiny muted">Looks like</span>
        <button type="button" class="chip suggested" style="min-height: 30px; padding: 4px 10px; font-size: 12px" @click="pickCategory(recommendedCategory)">
          <Icon name="sparkle" :size="12" /> {{ recommendedCategory.name }}
        </button>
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

<style scoped>
.smart-tag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  font-weight: 600;
  text-transform: none;
  letter-spacing: 0;
  color: var(--accent);
}

.auto-pill {
  display: inline-block;
  margin-left: 6px;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 11px;
  font-weight: 650;
  vertical-align: middle;
}

.chip.suggested {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--accent);
}
</style>
