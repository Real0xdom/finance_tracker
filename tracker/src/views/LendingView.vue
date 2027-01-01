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
  defaultIncomeAccount,
  loadLendings,
  loadMonth,
  outstandingBorrowings,
  outstandingLendings,
  preferredAccountId,
  rememberAccount,
  store
} from '../lib/store';

/**
 * Lending & Borrowing are kept out of expense and income totals:
 *   - Lending: money you gave out and expect back (repaid via 'repayment')
 *   - Borrowing: money you took and owe back (paid back via 'borrow_repayment')
 */
const mode = ref<'lend' | 'borrow'>('lend');

// --- lend form
const person = ref('');
const amount = ref('');
const date = ref(todayISO());
const note = ref('');
const accountId = ref<string | null>(preferredAccountId('lending'));
const repayAccountId = ref<string | null>(preferredAccountId('income'));

// --- borrow form
const bPerson = ref('');
const bAmount = ref('');
const bDate = ref(todayISO());
const bNote = ref('');
const bAccountId = ref<string | null>(preferredAccountId('income'));
const bPaybackAccountId = ref<string | null>(preferredAccountId('lending'));

const toast = ref('');
const repayFor = ref<string | null>(null);
const repayAmount = ref('');

watch(
  defaultExpenseAccount,
  (acc) => {
    if (!accountId.value && acc) accountId.value = acc.id;
    if (!bPaybackAccountId.value && acc) bPaybackAccountId.value = acc.id;
  },
  { immediate: true }
);

watch(
  defaultIncomeAccount,
  (acc) => {
    if (!bAccountId.value && acc) bAccountId.value = acc.id;
    if (!repayAccountId.value && acc) repayAccountId.value = acc.id;
  },
  { immediate: true }
);

onMounted(async () => {
  await Promise.all([loadLendings(), loadMonth(todayISO().slice(0, 7))]);
});

// --- lend lists
const openLent = computed(() =>
  outstandingLendings.value.filter((l) => l.tx.amount - l.repaid > 0.5).sort((a, b) => b.tx.amount - a.tx.amount)
);
const settledLent = computed(() => outstandingLendings.value.filter((l) => l.tx.amount - l.repaid <= 0.5));
const totalOpenLent = computed(() => openLent.value.reduce((s, l) => s + (l.tx.amount - l.repaid), 0));

// --- borrow lists
const openBorrowed = computed(() =>
  outstandingBorrowings.value.filter((l) => l.tx.amount - l.repaid > 0.5).sort((a, b) => b.tx.amount - a.tx.amount)
);
const settledBorrowed = computed(() => outstandingBorrowings.value.filter((l) => l.tx.amount - l.repaid <= 0.5));
const totalOpenBorrowed = computed(() => openBorrowed.value.reduce((s, l) => s + (l.tx.amount - l.repaid), 0));

const flash = (m: string) => {
  toast.value = m;
  setTimeout(() => (toast.value = ''), 1600);
};

const lendingCategory = async (name = 'Lent to friends') => {
  const existing = categoriesOf('lending').find((c) => c.name.toLowerCase() === name.toLowerCase());
  return existing ?? categoriesOf('lending')[0] ?? (await addCategory(name, 'lending'));
};

const lend = async () => {
  const value = Number(amount.value);
  if (!person.value.trim() || !Number.isFinite(value) || value <= 0) return;

  const cat = await lendingCategory('Lent to friends');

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

const borrow = async () => {
  const value = Number(bAmount.value);
  if (!bPerson.value.trim() || !Number.isFinite(value) || value <= 0) return;

  const cat = await lendingCategory('Borrowed');

  const tx = await addTx({
    kind: 'borrowing',
    categoryId: cat?.id ?? null,
    accountId: bAccountId.value,
    note: bNote.value.trim() || bPerson.value.trim(),
    qty: 1,
    amount: value,
    date: bDate.value,
    person: bPerson.value.trim()
  });

  if (!tx) return;

  rememberAccount('income', bAccountId.value);
  flash(`Borrowed ${money(value)} from ${bPerson.value.trim()}`);
  bPerson.value = '';
  bAmount.value = '';
  bNote.value = '';
};

const openRepay = (id: string, remaining: number) => {
  repayFor.value = id;
  repayAmount.value = String(Math.round(remaining));
};

const repayLent = async (lendId: string, who: string | null, categoryId: string | null) => {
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

const paybackBorrowed = async (borrowId: string, who: string | null, categoryId: string | null) => {
  const value = Number(repayAmount.value);
  if (!Number.isFinite(value) || value <= 0) return;

  const tx = await addTx({
    kind: 'borrow_repayment',
    categoryId,
    accountId: bPaybackAccountId.value,
    note: `Paid back to ${who ?? 'friend'}`,
    qty: 1,
    amount: value,
    date: todayISO(),
    person: who,
    lendId: borrowId
  });

  if (!tx) return;

  rememberAccount('lending', bPaybackAccountId.value);
  repayFor.value = null;
  repayAmount.value = '';
  flash(`Paid back ${money(value)}`);
};
</script>

<template>
  <div class="screen">
    <TopBar title="Lend & Borrow" subtitle="Tracked outside spend & income" back="/" />

    <!-- summary hero -->
    <div class="summary-grid">
      <button type="button" class="stat-hero t-lend summary-card" :class="{ active: mode === 'lend' }" @click="mode = 'lend'">
        <div class="k">Owed to you</div>
        <div class="v">{{ money(totalOpenLent) }}</div>
        <div class="sub">{{ openLent.length }} open</div>
      </button>

      <button type="button" class="stat-hero t-expense summary-card" :class="{ active: mode === 'borrow' }" @click="mode = 'borrow'">
        <div class="k">You owe</div>
        <div class="v">{{ money(totalOpenBorrowed) }}</div>
        <div class="sub">{{ openBorrowed.length }} open</div>
      </button>
    </div>

    <!-- Lend / Borrow switcher -->
    <div class="seg" role="tablist" style="margin-top: 14px">
      <button type="button" role="tab" :class="{ on: mode === 'lend' }" @click="mode = 'lend'; repayFor = null">
        <Icon name="lend" :size="16" /> Lend
      </button>
      <button type="button" role="tab" :class="{ on: mode === 'borrow' }" @click="mode = 'borrow'; repayFor = null">
        <Icon name="income" :size="16" /> Borrow
      </button>
    </div>

    <!-- ======================= LEND MODE ======================= -->
    <template v-if="mode === 'lend'">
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

      <div class="section-title">Owed to you · {{ openLent.length }}</div>

      <div v-if="!openLent.length" class="panel empty">
        <div class="empty-ico"><Icon name="check" /></div>
        Nothing outstanding. Everyone has paid you back.
      </div>

      <div v-else class="panel list">
        <template v-for="l in openLent" :key="l.tx.id">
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
            <button class="btn primary" @click="repayLent(l.tx.id, l.tx.person, l.tx.category_id)">Confirm</button>
            <button class="btn" aria-label="Cancel" @click="repayFor = null"><Icon name="x" :size="18" /></button>
          </div>
        </template>
      </div>

      <template v-if="settledLent.length">
        <div class="section-title">Settled</div>
        <div class="panel list">
          <div v-for="l in settledLent" :key="l.tx.id" class="item">
            <span class="avatar"><Icon name="check" :size="18" /></span>
            <div class="body">
              <div class="title muted">{{ l.tx.person || l.tx.note }}</div>
              <div class="meta">{{ dayLabel(l.tx.occurred_on) }} · fully recovered</div>
            </div>
            <div class="amt muted">{{ money(l.tx.amount) }}</div>
          </div>
        </div>
      </template>
    </template>

    <!-- ======================= BORROW MODE ======================= -->
    <template v-else>
      <div class="section-title">Borrow money</div>

      <div class="panel">
        <div v-if="!store.schemaV4Ready" class="panel" style="background: var(--lend-soft); border-color: transparent; margin-bottom: 12px">
          <strong style="color: var(--lend)">One-time backend update needed</strong>
          <p class="tiny" style="margin: 6px 0 0">
            Run <code>tracker/supabase/schema_v4.sql</code> in the Supabase SQL Editor to record borrowings.
          </p>
        </div>

        <label class="field">
          <span>Borrowed from</span>
          <input v-model="bPerson" class="input" placeholder="Person's name" autocapitalize="words" />
        </label>

        <PaymentPicker v-model="bAccountId" label="Received into" allow-none none-label="Not tracked" />

        <label class="field">
          <span>Amount</span>
          <div class="amount-field">
            <span class="cur">₹</span>
            <input v-model="bAmount" inputmode="decimal" placeholder="0" />
          </div>
        </label>

        <div class="grid2">
          <label class="field">
            <span>Remarks</span>
            <input v-model="bNote" class="input" placeholder="optional" />
          </label>
          <label class="field">
            <span>Date</span>
            <input v-model="bDate" class="input" type="date" />
          </label>
        </div>

        <button class="btn primary block lg" :disabled="!bPerson.trim() || !Number(bAmount)" @click="borrow">
          <Icon name="check" :size="20" /> Record borrowing
        </button>
      </div>

      <div class="section-title">You owe · {{ openBorrowed.length }}</div>

      <div v-if="!openBorrowed.length" class="panel empty">
        <div class="empty-ico"><Icon name="check" /></div>
        You don't owe anyone right now.
      </div>

      <div v-else class="panel list">
        <template v-for="l in openBorrowed" :key="l.tx.id">
          <div class="item t-expense">
            <span class="avatar">{{ (l.tx.person || l.tx.note || '?').charAt(0) }}</span>
            <div class="body">
              <div class="title">{{ l.tx.person || l.tx.note }}</div>
              <div class="meta">
                {{ dayLabel(l.tx.occurred_on) }}
                <template v-if="l.repaid"> · {{ money(l.repaid) }} of {{ money(l.tx.amount) }} paid</template>
              </div>
              <div v-if="l.repaid" class="meter">
                <i :style="{ width: `${Math.min(100, (l.repaid / l.tx.amount) * 100)}%` }"></i>
              </div>
            </div>
            <div class="amt c-expense">{{ money(l.tx.amount - l.repaid) }}</div>
            <button v-if="repayFor !== l.tx.id" class="btn sm" @click="openRepay(l.tx.id, l.tx.amount - l.repaid)">
              Pay back
            </button>
          </div>

          <div v-if="repayFor === l.tx.id" style="padding: 4px 2px 0">
            <PaymentPicker v-model="bPaybackAccountId" label="Paid from" spending allow-none none-label="Not tracked" />
          </div>

          <div v-if="repayFor === l.tx.id" class="row" style="padding: 4px 2px 12px">
            <div class="amount-field" style="flex: 1; min-height: 48px">
              <span class="cur" style="font-size: 18px">₹</span>
              <input v-model="repayAmount" inputmode="decimal" style="font-size: 20px" />
            </div>
            <button class="btn primary" @click="paybackBorrowed(l.tx.id, l.tx.person, l.tx.category_id)">Confirm</button>
            <button class="btn" aria-label="Cancel" @click="repayFor = null"><Icon name="x" :size="18" /></button>
          </div>
        </template>
      </div>

      <template v-if="settledBorrowed.length">
        <div class="section-title">Paid back</div>
        <div class="panel list">
          <div v-for="l in settledBorrowed" :key="l.tx.id" class="item">
            <span class="avatar"><Icon name="check" :size="18" /></span>
            <div class="body">
              <div class="title muted">{{ l.tx.person || l.tx.note }}</div>
              <div class="meta">{{ dayLabel(l.tx.occurred_on) }} · fully paid back</div>
            </div>
            <div class="amt muted">{{ money(l.tx.amount) }}</div>
          </div>
        </div>
      </template>
    </template>

    <div v-if="toast" class="toast"><Icon name="check" :size="18" /> {{ toast }}</div>
  </div>
</template>

<style scoped>
.summary-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

.summary-card {
  text-align: left;
  border: 2px solid transparent;
  cursor: pointer;
  padding: 14px;
}

.summary-card .v {
  font-size: 22px;
}

.summary-card.active {
  border-color: var(--tint);
}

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
</style>
