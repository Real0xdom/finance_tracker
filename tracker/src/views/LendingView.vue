<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import Icon from '../components/Icon.vue';
import PaymentPicker from '../components/PaymentPicker.vue';
import TopBar from '../components/TopBar.vue';
import { dayLabel, money, todayISO } from '../lib/format';
import {
  addCategory,
  addTx,
  categoriesOf,
  defaultExpenseAccount,
  loadLendings,
  loadMonth,
  outstandingLendings,
  preferredAccountId,
  rememberAccount
} from '../lib/store';

/**
 * Lending is money that leaves but is expected back, so it is deliberately kept
 * out of the expense totals. Each lending row tracks its own repayments, and a
 * lending is "open" until the repayments cover it.
 */
const person = ref('');
const amount = ref('');
const date = ref(todayISO());
const note = ref('');
const accountId = ref<string | null>(preferredAccountId('lending'));
const repayAccountId = ref<string | null>(preferredAccountId('income'));
const toast = ref('');
const repayFor = ref<string | null>(null);
const repayAmount = ref('');

watch(
  defaultExpenseAccount,
  (acc) => {
    if (!accountId.value && acc) accountId.value = acc.id;
  },
  { immediate: true }
);

onMounted(async () => {
  await Promise.all([loadLendings(), loadMonth(todayISO().slice(0, 7))]);
});

const open = computed(() =>
  outstandingLendings.value.filter((l) => l.tx.amount - l.repaid > 0.5).sort((a, b) => b.tx.amount - a.tx.amount)
);

const settled = computed(() => outstandingLendings.value.filter((l) => l.tx.amount - l.repaid <= 0.5));

const totalOpen = computed(() => open.value.reduce((s, l) => s + (l.tx.amount - l.repaid), 0));

const flash = (m: string) => {
  toast.value = m;
  setTimeout(() => (toast.value = ''), 1600);
};

/** Everything lent shares one category, created on demand. */
const lendingCategory = async () => {
  const existing = categoriesOf('lending')[0];
  return existing ?? (await addCategory('Lent to friends', 'lending'));
};

const lend = async () => {
  const value = Number(amount.value);
  if (!person.value.trim() || !Number.isFinite(value) || value <= 0) return;

  const cat = await lendingCategory();

  const tx = await addTx({
    kind: 'lending',
    categoryId: cat?.id ?? null,
    accountId: accountId.value,
    note: note.value.trim() || person.value.trim(),
    qty: 1,
    amount: value,
    date: date.value,
    person: person.value.trim()
  });

  if (!tx) return;

  rememberAccount('lending', accountId.value);
  flash(`Lent ${money(value)} to ${person.value.trim()}`);
  person.value = '';
  amount.value = '';
  note.value = '';
};

const openRepay = (id: string, remaining: number) => {
  repayFor.value = id;
  repayAmount.value = String(Math.round(remaining));
};

const repay = async (lendId: string, who: string | null, categoryId: string | null) => {
  const value = Number(repayAmount.value);
  if (!Number.isFinite(value) || value <= 0) return;

  const tx = await addTx({
    kind: 'repayment',
    categoryId,
    accountId: repayAccountId.value,
    note: `Repaid by ${who ?? 'friend'}`,
    qty: 1,
    amount: value,
    date: todayISO(),
    person: who,
    lendId
  });

  if (!tx) return;

  rememberAccount('income', repayAccountId.value);
  repayFor.value = null;
  repayAmount.value = '';
  flash(`Recovered ${money(value)}`);
};
</script>

<template>
  <div class="screen">
    <TopBar title="Lending" subtitle="Money you expect back" back="/" />

    <div class="stat-hero t-lend">
      <div class="k">Owed back to you</div>
      <div class="v">{{ money(totalOpen) }}</div>
      <div class="sub">Not counted as expense — this money is on its way back.</div>
    </div>

    <div class="section-title">Lend money</div>

    <div class="panel">
      <label class="field">
        <span>Person</span>
        <input v-model="person" class="input" placeholder="Mangesh" autocapitalize="words" />
      </label>

      <PaymentPicker v-model="accountId" label="Paid from" spending />

      <label class="field">
        <span>Amount</span>
        <div class="amount-field">
          <span class="cur">₹</span>
          <input v-model="amount" inputmode="decimal" placeholder="0" />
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

      <button class="btn primary block lg" :disabled="!person.trim() || !Number(amount)" @click="lend">
        <Icon name="check" :size="20" /> Record lending
      </button>
    </div>

    <div class="section-title">Open · {{ open.length }}</div>

    <div v-if="!open.length" class="panel empty">
      <div class="empty-ico"><Icon name="check" /></div>
      Nothing outstanding. Everyone has paid you back.
    </div>

    <div v-else class="panel list">
      <template v-for="l in open" :key="l.tx.id">
        <div class="item t-lend">
          <span class="avatar">{{ (l.tx.person || l.tx.note || '?').charAt(0) }}</span>
          <div class="body">
            <div class="title">{{ l.tx.person || l.tx.note }}</div>
            <div class="meta">
              {{ dayLabel(l.tx.occurred_on) }}
              <template v-if="l.repaid"> · {{ money(l.repaid) }} of {{ money(l.tx.amount) }} back</template>
            </div>
            <div v-if="l.repaid" class="meter">
              <i :style="{ width: `${Math.min(100, (l.repaid / l.tx.amount) * 100)}%` }"></i>
            </div>
          </div>
          <div class="amt c-lend">{{ money(l.tx.amount - l.repaid) }}</div>
          <button v-if="repayFor !== l.tx.id" class="btn sm" @click="openRepay(l.tx.id, l.tx.amount - l.repaid)">
            Got back
          </button>
        </div>

        <div v-if="repayFor === l.tx.id" style="padding: 4px 2px 0">
          <PaymentPicker v-model="repayAccountId" label="Received into" allow-none none-label="Not tracked" />
        </div>

        <div v-if="repayFor === l.tx.id" class="row" style="padding: 4px 2px 12px">
          <div class="amount-field" style="flex: 1; min-height: 48px">
            <span class="cur" style="font-size: 18px">₹</span>
            <input v-model="repayAmount" inputmode="decimal" style="font-size: 20px" />
          </div>
          <button class="btn primary" @click="repay(l.tx.id, l.tx.person, l.tx.category_id)">Confirm</button>
          <button class="btn" aria-label="Cancel" @click="repayFor = null"><Icon name="x" :size="18" /></button>
        </div>
      </template>
    </div>

    <template v-if="settled.length">
      <div class="section-title">Settled</div>
      <div class="panel list">
        <div v-for="l in settled" :key="l.tx.id" class="item">
          <span class="avatar"><Icon name="check" :size="18" /></span>
          <div class="body">
            <div class="title muted">{{ l.tx.person || l.tx.note }}</div>
            <div class="meta">{{ dayLabel(l.tx.occurred_on) }} · fully recovered</div>
          </div>
          <div class="amt muted">{{ money(l.tx.amount) }}</div>
        </div>
      </div>
    </template>

    <div v-if="toast" class="toast"><Icon name="check" :size="18" /> {{ toast }}</div>
  </div>
</template>
