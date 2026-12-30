<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import DeleteButton from '../components/DeleteButton.vue';
import Icon from '../components/Icon.vue';
import PaymentPicker from '../components/PaymentPicker.vue';
import TopBar from '../components/TopBar.vue';
import { currentMonth, dayLabel, money, monthLabel, todayISO } from '../lib/format';
import {
  accountById,
  addCategory,
  addTx,
  applyRecurring,
  categoriesOf,
  categoryById,
  defaultExpenseAccount,
  deleteRecurring,
  deleteTx,
  knownMonths,
  loadKnownMonths,
  loadMonth,
  saveRecurring,
  store,
  txOf
} from '../lib/store';

/**
 * Investments are money that leaves the account but stays yours, so they are
 * reported separately from expenses. SIPs are fixed monthly amounts, so they are
 * defined once as recurring items and posted each month with one tap.
 */
const ym = ref(currentMonth());
const toast = ref('');

const categoryId = ref<string | null>(null);
const accountId = ref<string | null>(defaultExpenseAccount.value?.id ?? null);
const note = ref('');
const amount = ref('');
const date = ref(todayISO());
const newCategory = ref('');

watch(
  defaultExpenseAccount,
  (acc) => {
    if (!accountId.value && acc) accountId.value = acc.id;
  },
  { immediate: true }
);

const showSip = ref(false);
const sipLabel = ref('');
const sipAmount = ref('');
const sipDay = ref('1');
const sipCategory = ref<string | null>(null);

onMounted(async () => {
  await Promise.all([loadKnownMonths(), loadMonth(ym.value)]);
  const cats = categoriesOf('investment');
  categoryId.value = cats[0]?.id ?? null;
  sipCategory.value = cats[0]?.id ?? null;
});

const pickMonth = async (m: string) => {
  ym.value = m;
  await loadMonth(m);
};

const cats = computed(() => categoriesOf('investment'));
const rows = computed(() => txOf(ym.value).filter((t) => t.kind === 'investment'));
const total = computed(() => rows.value.reduce((s, t) => s + t.amount, 0));
const sips = computed(() => store.recurring.filter((r) => r.kind === 'investment' && r.active));
const sipTotal = computed(() => sips.value.reduce((s, r) => s + r.amount, 0));

const flash = (m: string) => {
  toast.value = m;
  setTimeout(() => (toast.value = ''), 1600);
};

const addCat = async () => {
  const cat = await addCategory(newCategory.value, 'investment');
  if (cat) {
    categoryId.value = cat.id;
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
    note: note.value,
    qty: 1,
    amount: value,
    date: date.value
  });

  if (!tx) return;

  // Switch to the entry's month so it is always visible right after adding
  const entryMonth = date.value.slice(0, 7);
  await pickMonth(entryMonth);
  flash(`Invested ${money(value)}`);
  note.value = '';
  amount.value = '';
};

const saveSip = async () => {
  const value = Number(sipAmount.value);
  if (!sipLabel.value.trim() || !Number.isFinite(value) || value <= 0) return;

  await saveRecurring({
    label: sipLabel.value.trim(),
    kind: 'investment',
    category_id: sipCategory.value,
    amount: value,
    every_n_months: 1,
    day_of_month: Math.min(28, Math.max(1, Number(sipDay.value) || 1)),
    anchor_month: `${ym.value}-01`,
    active: true
  });

  sipLabel.value = '';
  sipAmount.value = '';
  showSip.value = false;
  flash('SIP saved');
};

const post = async () => {
  const n = await applyRecurring(ym.value);
  flash(n ? `Posted ${n} item${n > 1 ? 's' : ''}` : 'Already up to date');
};
</script>

<template>
  <div class="screen">
    <TopBar title="Investment" :subtitle="monthLabel(ym)" back="/" />

    <!-- Month switcher so investments added to earlier months are always reachable -->
    <div class="months">
      <button v-for="m in knownMonths" :key="m" class="chip" :class="{ on: m === ym }" @click="pickMonth(m)">
        {{ monthLabel(m) }}
      </button>
    </div>

    <div class="stat-hero t-invest">
      <div class="grid2">
        <div>
          <div class="k">Invested in {{ monthLabel(ym) }}</div>
          <div class="v">{{ money(total) }}</div>
        </div>
        <div>
          <div class="k">Planned monthly</div>
          <div class="v" style="color: var(--text)">{{ money(sipTotal) }}</div>
        </div>
      </div>
      <div v-if="sipTotal" class="meter t-invest" style="margin-top: 10px">
        <i :style="{ width: `${Math.min(100, (total / sipTotal) * 100)}%` }"></i>
      </div>
    </div>

    <div class="section-title">
      Monthly SIPs
      <button class="link" @click="showSip = !showSip">{{ showSip ? 'Cancel' : '+ Add SIP' }}</button>
    </div>

    <div class="panel">
      <div v-if="!sips.length && !showSip" class="muted tiny">
        Add each fund once, then post them all every month with one tap.
      </div>

      <div v-if="sips.length" class="list">
        <div v-for="r in sips" :key="r.id" class="item t-invest">
          <span class="avatar"><Icon name="repeat" :size="18" /></span>
          <div class="body">
            <div class="title">{{ r.label }}</div>
            <div class="meta">
              {{ categoryById(r.category_id)?.name ?? 'Uncategorised' }} · day {{ r.day_of_month }}
            </div>
          </div>
          <div class="amt">{{ money(r.amount) }}</div>
          <DeleteButton label="Delete SIP" @confirm="deleteRecurring(r.id)" />
        </div>
      </div>

      <button v-if="sips.length" class="btn primary block" style="margin-top: 10px" @click="post">
        Post to {{ monthLabel(ym) }}
      </button>

      <div v-if="showSip" style="margin-top: 14px">
        <label class="field">
          <span>Fund name</span>
          <input v-model="sipLabel" class="input" placeholder="Nifty 50 index fund" />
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

        <button class="btn primary block" @click="saveSip">Save SIP</button>
      </div>
    </div>

    <div class="section-title">One-off investment</div>

    <div class="panel">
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
        <input v-model="newCategory" class="input" placeholder="New category" />
        <button class="btn sm" :disabled="!newCategory.trim()" @click="addCat">Add</button>
      </div>

      <PaymentPicker v-model="accountId" label="Paid from" />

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
          <input v-model="note" class="input" placeholder="optional" />
        </label>
        <label class="field">
          <span>Date</span>
          <input v-model="date" class="input" type="date" />
        </label>
      </div>

      <button class="btn primary block lg" :disabled="!Number(amount)" @click="save">
        <Icon name="check" :size="20" /> Add investment
      </button>
    </div>

    <div class="section-title">{{ monthLabel(ym) }}</div>

    <div v-if="!rows.length" class="empty tiny">Nothing invested in {{ monthLabel(ym) }}.</div>

    <div v-else class="panel list">
      <div v-for="t in rows" :key="t.id" class="item t-invest">
        <span class="avatar">{{ (categoryById(t.category_id)?.name ?? '?').charAt(0) }}</span>
        <div class="body">
          <div class="title">{{ t.note || categoryById(t.category_id)?.name }}</div>
          <div class="meta">
            {{ categoryById(t.category_id)?.name
            }}<template v-if="accountById(t.account_id)"> · {{ accountById(t.account_id)?.name }}</template> ·
            {{ dayLabel(t.occurred_on) }}
          </div>
        </div>
        <div class="amt c-invest">{{ money(t.amount) }}</div>
        <DeleteButton @confirm="deleteTx(t.id)" />
      </div>
    </div>

    <div v-if="toast" class="toast"><Icon name="check" :size="18" /> {{ toast }}</div>
  </div>
</template>
