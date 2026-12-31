<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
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
  deleteRecurring,
  deleteTx,
  loadInvestments,
  loadMonth,
  portfolio,
  preferredAccountId,
  rememberAccount,
  saveRecurring,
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
const note = ref('');
const amount = ref('');
const date = ref(todayISO());
const newCategory = ref('');

// --- withdraw
const wCategoryId = ref<string | null>(null);
const wAccountId = ref<string | null>(preferredAccountId('income'));
const wGoalId = ref('');
const wAmount = ref('');
const wFee = ref('');
const wNote = ref('');
const wDate = ref(todayISO());

// --- SIPs
const showSip = ref(false);
const sipLabel = ref('');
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
const sips = computed(() => store.recurring.filter((r) => r.kind === 'investment' && r.active));
const sipTotal = computed(() => sips.value.reduce((s, r) => s + r.amount, 0));
const canWithdraw = computed(() => store.schemaV3Ready);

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
    note: note.value,
    qty: 1,
    amount: value,
    date: date.value
  });

  if (!tx) return;

  rememberAccount('investment', accountId.value);
  flash(`Invested ${money(value)}`);
  note.value = '';
  amount.value = '';
  goalId.value = '';
};

const withdraw = async () => {
  const value = Number(wAmount.value);
  const fee = Number(wFee.value) || 0;
  if (!Number.isFinite(value) || value <= 0 || fee < 0 || fee > value) return;

  const tx = await addTx({
    kind: 'withdrawal',
    categoryId: wCategoryId.value,
    accountId: wAccountId.value,
    goalId: wGoalId.value || null,
    note: wNote.value,
    qty: 1,
    amount: value,
    fee,
    date: wDate.value
  });

  if (!tx) return;

  rememberAccount('income', wAccountId.value);
  flash(`Withdrew ${money(value)} · received ${money(value - fee)}`);
  wNote.value = '';
  wAmount.value = '';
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
    amount: value,
    every_n_months: 1,
    day_of_month: Math.min(28, Math.max(1, Number(sipDay.value) || 1)),
    anchor_month: `${ym}-01`,
    active: true
  });

  sipLabel.value = '';
  sipAmount.value = '';
  showSip.value = false;
  flash('SIP saved');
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
      <div class="k">Currently invested (cost)</div>
      <div class="big">{{ money(portfolio.holding) }}</div>

      <div class="split">
        <div>
          <div class="k">Total invested</div>
          <div class="v">{{ money(portfolio.invested) }}</div>
        </div>
        <div>
          <div class="k">Withdrawn</div>
          <div class="v">{{ money(portfolio.withdrawn) }}</div>
        </div>
      </div>

      <div class="row" style="position: relative; z-index: 1; justify-content: space-between; margin-top: 10px">
        <span class="k">{{ monthLabel(ym) }}: +{{ money(thisMonthInvested) }}</span>
        <span v-if="portfolio.fees" class="k">Charges paid: {{ money(portfolio.fees) }}</span>
      </div>
    </section>

    <!-- by fund -->
    <template v-if="portfolio.funds.length">
      <div class="section-title">By fund</div>
      <div class="panel list">
        <div v-for="f in portfolio.funds" :key="f.id" class="item t-invest">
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

        <div class="grid2">
          <label class="field">
            <span>Amount withdrawn</span>
            <input v-model="wAmount" class="input" inputmode="decimal" placeholder="0" />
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

        <button class="btn primary block lg" :disabled="!Number(wAmount) || Number(wFee) > Number(wAmount)" @click="withdraw">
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
      <div v-if="!sips.length && !showSip" class="muted tiny">
        Add each fund once, then post them all every month with one tap.
      </div>

      <div v-if="sips.length" class="list">
        <div v-for="r in sips" :key="r.id" class="item t-invest">
          <span class="avatar"><Icon name="repeat" :size="18" /></span>
          <div class="body">
            <div class="title">{{ r.label }}</div>
            <div class="meta">
              {{ categoryById(r.category_id)?.name ?? 'Uncategorised' }} · day {{ r.day_of_month
              }}<template v-if="accountById(r.account_id)"> · {{ accountById(r.account_id)?.name }}</template>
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
            {{ t.kind === 'withdrawal' ? 'Withdrawal' : categoryById(t.category_id)?.name }} ·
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
</style>
