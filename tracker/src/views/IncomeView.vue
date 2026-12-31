<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import DeleteButton from '../components/DeleteButton.vue';
import Icon from '../components/Icon.vue';
import PaymentPicker from '../components/PaymentPicker.vue';
import TopBar from '../components/TopBar.vue';
import TxEditSheet from '../components/TxEditSheet.vue';
import { currentMonth, dayLabel, money, monthLabel, todayISO } from '../lib/format';
import {
  accountById,
  addCategory,
  addTx,
  applyRecurring,
  categoriesOf,
  categoryById,
  defaultIncomeAccount,
  deleteRecurring,
  deleteTx,
  knownMonths,
  loadKnownMonths,
  loadMonth,
  preferredAccountId,
  rememberAccount,
  saveRecurring,
  store,
  txOf
} from '../lib/store';
import type { Tx } from '../lib/types';

/**
 * Income has two shapes: fixed streams that repeat every month (salary), and
 * one-off arrivals (someone sent money). Fixed streams live in ft_recurring and
 * are posted into the month with one tap.
 */
const ym = ref(currentMonth());
const toast = ref('');

// one-off income
const categoryId = ref<string | null>(null);
const accountId = ref<string | null>(preferredAccountId('income'));
const streamAccountId = ref<string | null>(preferredAccountId('income'));
const editing = ref<Tx | null>(null);
const note = ref('');
const amount = ref('');
const date = ref(todayISO());

watch(
  defaultIncomeAccount,
  (acc) => {
    if (!accountId.value && acc) accountId.value = acc.id;
  },
  { immediate: true }
);

// new fixed stream
const showStream = ref(false);
const streamLabel = ref('');
const streamAmount = ref('');
const streamDay = ref('1');
const streamCategory = ref<string | null>(null);
const newCategory = ref('');

onMounted(async () => {
  await Promise.all([loadKnownMonths(), loadMonth(ym.value)]);
  const cats = categoriesOf('income');
  categoryId.value = cats[0]?.id ?? null;
  streamCategory.value = cats[0]?.id ?? null;
});

const pickMonth = async (m: string) => {
  ym.value = m;
  await loadMonth(m);
};

const incomeCategories = computed(() => categoriesOf('income'));
const rows = computed(() => txOf(ym.value).filter((t) => t.kind === 'income'));
const total = computed(() => rows.value.reduce((s, t) => s + t.amount, 0));
const streams = computed(() => store.recurring.filter((r) => r.kind === 'income' && r.active));

const flash = (m: string) => {
  toast.value = m;
  setTimeout(() => (toast.value = ''), 1600);
};

const addCat = async () => {
  const cat = await addCategory(newCategory.value, 'income');
  if (cat) {
    categoryId.value = cat.id;
    newCategory.value = '';
  }
};

const save = async () => {
  const value = Number(amount.value);
  if (!Number.isFinite(value) || value <= 0) return;

  const tx = await addTx({
    kind: 'income',
    categoryId: categoryId.value,
    accountId: accountId.value,
    note: note.value,
    qty: 1,
    amount: value,
    date: date.value
  });

  if (!tx) return;

  await pickMonth(date.value.slice(0, 7));
  rememberAccount('income', accountId.value);
  flash(`Added ${money(value)}`);
  note.value = '';
  amount.value = '';
};

const saveStream = async () => {
  const value = Number(streamAmount.value);
  if (!streamLabel.value.trim() || !Number.isFinite(value) || value <= 0) return;

  await saveRecurring({
    label: streamLabel.value.trim(),
    kind: 'income',
    category_id: streamCategory.value,
    account_id: streamAccountId.value,
    amount: value,
    every_n_months: 1,
    day_of_month: Math.min(28, Math.max(1, Number(streamDay.value) || 1)),
    anchor_month: `${ym.value}-01`,
    active: true
  });

  streamLabel.value = '';
  streamAmount.value = '';
  showStream.value = false;
  flash('Stream saved');
};

const post = async () => {
  const n = await applyRecurring(ym.value);
  flash(n ? `Posted ${n} item${n > 1 ? 's' : ''}` : 'Already up to date');
};

const remove = async (id: string) => {
  await deleteTx(id);
  flash('Deleted');
};
const showNewCat = ref(false);
</script>

<template>
  <div class="screen">
    <TopBar title="Income" :subtitle="monthLabel(ym)" back="/" />

    <div class="months">
      <button v-for="m in knownMonths" :key="m" class="chip" :class="{ on: m === ym }" @click="pickMonth(m)">
        {{ monthLabel(m) }}
      </button>
    </div>

    <div class="stat-hero t-income">
      <div class="k">Received in {{ monthLabel(ym) }}</div>
      <div class="v">{{ money(total) }}</div>
      <div class="sub">{{ rows.length }} {{ rows.length === 1 ? 'entry' : 'entries' }}</div>
    </div>

    <!-- one-off income first: it is the form you use most -->
    <div class="section-title">Add income</div>

    <div class="panel">
      <div class="chips scroll" style="margin-bottom: 12px">
        <button
          v-for="c in incomeCategories"
          :key="c.id"
          class="chip"
          :class="{ on: c.id === categoryId }"
          @click="categoryId = c.id"
        >
          {{ c.name }}
        </button>
        <button class="chip dashed" @click="showNewCat = !showNewCat">
          <Icon :name="showNewCat ? 'x' : 'plus'" :size="16" /> {{ showNewCat ? 'Close' : 'New' }}
        </button>
      </div>

      <div v-if="showNewCat" class="row" style="margin-bottom: 12px">
        <input v-model="newCategory" class="input" placeholder="New category name" @keyup.enter="addCat" />
        <button class="btn sm primary" :disabled="!newCategory.trim()" @click="addCat">Add</button>
      </div>

      <PaymentPicker v-model="accountId" label="Received into" allow-none none-label="Not tracked" :date="date" />

      <label class="field">
        <span>Amount</span>
        <div class="amount-field">
          <span class="cur">₹</span>
          <input v-model="amount" inputmode="decimal" placeholder="0" enterkeyhint="done" @keyup.enter="save" />
        </div>
      </label>

      <div class="grid2">
        <label class="field">
          <span>Remarks</span>
          <input v-model="note" class="input" placeholder="e.g. gift" />
        </label>
        <label class="field">
          <span>Date</span>
          <input v-model="date" class="input" type="date" />
        </label>
      </div>

      <button class="btn primary block lg" :disabled="!Number(amount)" @click="save">
        <Icon name="check" :size="20" /> Add income
      </button>
    </div>

    <!-- fixed monthly streams -->
    <div class="section-title">
      Fixed monthly streams
      <button class="link" @click="showStream = !showStream">{{ showStream ? 'Cancel' : '+ Add' }}</button>
    </div>

    <div class="panel">
      <div v-if="!streams.length && !showStream" class="muted tiny">
        No fixed streams yet. Add your salary once and post it every month with one tap.
      </div>

      <div v-if="streams.length" class="list">
        <div v-for="r in streams" :key="r.id" class="item t-income">
          <span class="avatar"><Icon name="repeat" :size="18" /></span>
          <div class="body">
            <div class="title">{{ r.label }}</div>
            <div class="meta">
              {{ categoryById(r.category_id)?.name ?? 'Uncategorised' }} · day {{ r.day_of_month }}
            </div>
          </div>
          <div class="amt">{{ money(r.amount) }}</div>
          <DeleteButton label="Delete stream" @confirm="deleteRecurring(r.id)" />
        </div>
      </div>

      <button v-if="streams.length" class="btn primary block" style="margin-top: 10px" @click="post">
        Post to {{ monthLabel(ym) }}
      </button>

      <div v-if="showStream" style="margin-top: 14px">
        <label class="field">
          <span>Name</span>
          <input v-model="streamLabel" class="input" placeholder="Pay slip" />
        </label>

        <div class="grid2">
          <label class="field">
            <span>Amount</span>
            <input v-model="streamAmount" class="input" inputmode="decimal" placeholder="0" />
          </label>
          <label class="field">
            <span>Day of month</span>
            <input v-model="streamDay" class="input" inputmode="numeric" />
          </label>
        </div>

        <label class="field">
          <span>Category</span>
          <select v-model="streamCategory" class="input">
            <option v-for="c in incomeCategories" :key="c.id" :value="c.id">{{ c.name }}</option>
          </select>
        </label>

        <PaymentPicker v-if="store.schemaV3Ready" v-model="streamAccountId" label="Received into" allow-none />

        <button class="btn primary block" @click="saveStream">Save stream</button>
      </div>
    </div>

    <div class="section-title">{{ monthLabel(ym) }}</div>

    <div v-if="!rows.length" class="empty tiny">No income recorded in {{ monthLabel(ym) }}.</div>

    <div v-else class="panel list">
      <div v-for="t in rows" :key="t.id" class="item t-income">
        <span class="avatar">{{ (categoryById(t.category_id)?.name ?? '?').charAt(0) }}</span>
        <div class="body">
          <div class="title">{{ t.note || categoryById(t.category_id)?.name }}</div>
          <div class="meta">
            {{ categoryById(t.category_id)?.name
            }}<template v-if="accountById(t.account_id)"> · {{ accountById(t.account_id)?.name }}</template> ·
            {{ dayLabel(t.occurred_on) }}
          </div>
        </div>
        <div class="amt c-income">+{{ money(t.amount) }}</div>
        <button type="button" class="icon-btn" aria-label="Edit entry" @click="editing = t">
          <Icon name="edit" :size="16" />
        </button>
        <DeleteButton @confirm="remove(t.id)" />
      </div>
    </div>

    <TxEditSheet :tx="editing" @close="editing = null" />

    <div v-if="toast" class="toast"><Icon name="check" :size="18" /> {{ toast }}</div>
  </div>
</template>
