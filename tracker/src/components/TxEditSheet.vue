<script setup lang="ts">
import { computed, reactive, watch } from 'vue';
import { accountById, categoriesOf, store, updateTx } from '../lib/store';
import type { Tx } from '../lib/types';
import { todayISO } from '../lib/format';
import Icon from './Icon.vue';
import PaymentPicker from './PaymentPicker.vue';
import StockPicker from './StockPicker.vue';

/**
 * Bottom sheet to correct an existing entry: amount, date, fund/category, payment method,
 * charges and goal link. Fixing a wrongly-attributed entry is one tap away.
 */
const props = defineProps<{ tx: Tx | null }>();
const emit = defineEmits<{ close: [] }>();

const f = reactive({
  amount: '',
  fee: '',
  date: '',
  note: '',
  categoryId: '' as string,
  accountId: null as string | null,
  toAccountId: '' as string,
  goalId: '' as string,
  symbol: '' as string,
  units: '' as string
});

const saving = reactive({ on: false });

watch(
  () => props.tx,
  (t) => {
    if (!t) return;
    Object.assign(f, {
      amount: String(t.amount),
      fee: t.fee ? String(t.fee) : '',
      date: t.occurred_on,
      note: t.note ?? '',
      categoryId: t.category_id ?? '',
      accountId: t.account_id ?? null,
      toAccountId: t.to_account_id ?? '',
      goalId: t.goal_id ?? '',
      symbol: t.symbol ?? '',
      units: t.units ? String(t.units) : ''
    });
  },
  { immediate: true }
);

const categoryKind = computed(() => {
  const k = props.tx?.kind;
  if (!k || k === 'transfer') return null;
  if (k === 'withdrawal') return 'investment';
  if (k === 'repayment' || k === 'borrowing' || k === 'borrow_repayment') return 'lending';
  return k;
});

const categories = computed(() => (categoryKind.value ? categoriesOf(categoryKind.value) : []));
const canLinkGoal = computed(() => ['investment', 'transfer', 'withdrawal'].includes(props.tx?.kind ?? ''));
const isInvestmentKind = computed(() => props.tx?.kind === 'investment' || props.tx?.kind === 'withdrawal');
const received = computed(() => (Number(f.amount) || 0) - (Number(f.fee) || 0));

const pickerLabel = computed(() => {
  const k = props.tx?.kind;
  return k === 'income' || k === 'repayment' || k === 'withdrawal' || k === 'borrowing' ? 'Received into' : 'Paid with';
});

const save = async () => {
  const amount = Number(f.amount);
  if (!props.tx || !(amount > 0)) return;
  saving.on = true;

  const ok = await updateTx(props.tx.id, {
    amount,
    date: f.date || todayISO(),
    note: f.note,
    categoryId: categoryKind.value ? f.categoryId || null : undefined,
    accountId: f.accountId,
    toAccountId: props.tx.kind === 'transfer' ? f.toAccountId || null : undefined,
    fee: props.tx.kind === 'withdrawal' ? Number(f.fee) || 0 : undefined,
    goalId: canLinkGoal.value ? f.goalId || null : undefined,
    symbol: isInvestmentKind.value ? f.symbol.trim().toUpperCase() || null : undefined,
    units: isInvestmentKind.value ? (Number(f.units) > 0 ? Number(f.units) : null) : undefined
  });

  saving.on = false;
  if (ok) emit('close');
};
</script>

<template>
  <Teleport to="body">
    <Transition name="sheet">
      <div v-if="tx" class="sheet-backdrop" @click.self="emit('close')">
        <div class="sheet" role="dialog" aria-label="Edit entry">
          <div class="row" style="margin-bottom: 12px">
            <strong style="font-size: 17px; text-transform: capitalize">Edit {{ tx.kind }}</strong>
            <div style="flex: 1"></div>
            <button type="button" class="btn sm" aria-label="Close" @click="emit('close')">
              <Icon name="x" :size="16" />
            </button>
          </div>

          <div class="grid2">
            <label class="field">
              <span>Amount</span>
              <input v-model="f.amount" class="input" inputmode="decimal" />
            </label>
            <label class="field">
              <span>Date</span>
              <input v-model="f.date" class="input" type="date" />
            </label>
          </div>

          <label v-if="tx.kind === 'withdrawal'" class="field">
            <span>Charges (exit load, brokerage, tax)</span>
            <input v-model="f.fee" class="input" inputmode="decimal" placeholder="0" />
            <small class="tiny muted">You receive {{ received }} in the account.</small>
          </label>

          <div v-if="categories.length" class="field">
            <span>{{ tx.kind === 'income' ? 'Category' : 'Category / fund' }}</span>
            <div class="chips scroll">
              <button
                v-for="c in categories"
                :key="c.id"
                type="button"
                class="chip"
                :class="{ on: f.categoryId === c.id }"
                @click="f.categoryId = c.id"
              >
                {{ c.name }}
              </button>
            </div>
          </div>

          <PaymentPicker v-model="f.accountId" :label="pickerLabel" allow-none :date="f.date" />

          <label v-if="tx.kind === 'transfer'" class="field">
            <span>To account</span>
            <select v-model="f.toAccountId" class="input">
              <option v-for="a in store.accounts.filter((x) => !x.archived)" :key="a.id" :value="a.id">{{ a.name }}</option>
            </select>
          </label>

          <label v-if="canLinkGoal && store.schemaV3Ready" class="field">
            <span>Counts toward goal</span>
            <select v-model="f.goalId" class="input">
              <option value="">— None —</option>
              <option v-for="g in store.goals" :key="g.id" :value="g.id">{{ g.name }}</option>
            </select>
          </label>

          <template v-if="isInvestmentKind && store.schemaV4Ready">
            <StockPicker v-model="f.symbol" />
            <label v-if="f.symbol" class="field">
              <span>Shares / units</span>
              <input v-model="f.units" class="input" inputmode="decimal" placeholder="e.g. 5" />
            </label>
          </template>

          <label class="field">
            <span>Remarks</span>
            <input v-model="f.note" class="input" />
          </label>

          <p v-if="f.accountId && accountById(f.accountId)" class="tiny muted" style="margin: 0 0 10px">
            Account balances update automatically.
          </p>

          <button class="btn primary block lg" :disabled="saving.on || !Number(f.amount)" @click="save">
            <Icon name="check" :size="20" /> {{ saving.on ? 'Saving…' : 'Save changes' }}
          </button>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style>
.sheet-backdrop {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  background: rgba(10, 12, 20, 0.5);
}

.sheet {
  width: 100%;
  max-width: 640px;
  max-height: 88vh;
  overflow-y: auto;
  padding: 16px 16px calc(var(--safe-bottom) + 20px);
  border-radius: 22px 22px 0 0;
  background: var(--bg);
  box-shadow: 0 -10px 40px rgba(0, 0, 0, 0.25);
}

.sheet-enter-active,
.sheet-leave-active {
  transition: opacity 0.18s ease;
}

.sheet-enter-active .sheet,
.sheet-leave-active .sheet {
  transition: transform 0.22s ease;
}

.sheet-enter-from,
.sheet-leave-to {
  opacity: 0;
}

.sheet-enter-from .sheet,
.sheet-leave-to .sheet {
  transform: translateY(40px);
}
</style>
