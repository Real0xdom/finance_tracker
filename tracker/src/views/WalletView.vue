<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import DeleteButton from '../components/DeleteButton.vue';
import Icon from '../components/Icon.vue';
import TopBar from '../components/TopBar.vue';
import { summarize } from '../lib/analytics';
import { currentMonth, money, monthLabel, todayISO } from '../lib/format';
import {
  accountBalances,
  accountById,
  activeAccounts,
  addTx,
  archiveAccount,
  contributeGoal,
  deleteBill,
  deleteGoal,
  effectiveGoal,
  loadAccounts,
  loadBalanceTxs,
  loadBills,
  loadGoals,
  loadMonth,
  saveAccount,
  saveBill,
  saveGoal,
  saveSettings,
  store,
  txOf
} from '../lib/store';
import {
  ACCOUNT_PURPOSE_LABELS,
  ACCOUNT_TYPE_LABELS,
  BILL_KIND_LABELS,
  GOAL_CATEGORY_LABELS,
  goalProgress,
  monthlyBillTotal,
  nextBillDate,
  toIsoDate
} from '../lib/wallet';
import type { Account, AccountPurpose, AccountType, Bill, BillFrequency, BillKind, Goal, GoalCategory } from '../lib/types';

const ym = currentMonth();
const toast = ref('');
const flash = (m: string) => {
  toast.value = m;
  setTimeout(() => (toast.value = ''), 1800);
};

onMounted(async () => {
  await Promise.all([loadMonth(ym), loadAccounts(), loadBills(), loadGoals(), loadBalanceTxs()]);
});

const summary = computed(() => summarize(ym));

// ------------------------------------------------------ monthly income target
const incomeTargetInput = ref(
  store.settings.monthly_income_target ? String(store.settings.monthly_income_target) : ''
);
const editingIncomeTarget = ref(false);

const incomeProgress = computed(() => {
  const target = store.settings.monthly_income_target;
  if (!target) return null;
  const pct = Math.min(100, (summary.value.income / target) * 100);
  const remaining = Math.max(0, target - summary.value.income);
  return { target, pct, remaining, reached: summary.value.income >= target };
});

const saveIncomeTarget = async () => {
  const v = Number(incomeTargetInput.value);
  await saveSettings({ monthly_income_target: Number.isFinite(v) && v > 0 ? v : null });
  editingIncomeTarget.value = false;
  flash('Income target saved');
};

// ------------------------------------------------------------------ accounts
const iconFor = (type: AccountType) => (type === 'cash' ? 'cash' : type === 'credit_card' ? 'card' : 'bank');

const totalLiquid = computed(() =>
  activeAccounts.value
    .filter((a) => a.type !== 'credit_card')
    .reduce((s, a) => s + (accountBalances.value[a.id] ?? 0), 0)
);

const totalCardDebt = computed(() =>
  activeAccounts.value
    .filter((a) => a.type === 'credit_card')
    .reduce((s, a) => s + (accountBalances.value[a.id] ?? 0), 0)
);

const showAccForm = ref(false);
const accForm = reactive({
  id: '' as string,
  name: '',
  type: 'bank' as AccountType,
  purpose: 'daily_spending' as AccountPurpose,
  opening_balance: '0',
  credit_limit: '',
  due_day: '',
  is_default_expense: false,
  is_default_income: false
});

const openAccForm = (acc?: Account) => {
  if (acc) {
    Object.assign(accForm, {
      id: acc.id,
      name: acc.name,
      type: acc.type,
      purpose: acc.purpose,
      opening_balance: String(Math.round((accountBalances.value[acc.id] ?? acc.opening_balance) * 100) / 100),
      credit_limit: acc.credit_limit ? String(acc.credit_limit) : '',
      due_day: acc.due_day ? String(acc.due_day) : '',
      is_default_expense: acc.is_default_expense,
      is_default_income: acc.is_default_income
    });
  } else {
    Object.assign(accForm, {
      id: '',
      name: '',
      type: 'bank',
      purpose: 'daily_spending',
      opening_balance: '0',
      credit_limit: '',
      due_day: '',
      is_default_expense: false,
      is_default_income: false
    });
  }
  showAccForm.value = true;
};

const submitAccount = async () => {
  if (!accForm.name.trim()) return;

  // The field holds what the account holds RIGHT NOW. Store it as an opening balance that already
  // excludes everything tracked since the account was set up, so the live balance lands exactly
  // on the number typed instead of double counting those entries.
  const old = accForm.id ? accountById(accForm.id) : undefined;
  const trackedSince = old ? (accountBalances.value[old.id] ?? old.opening_balance) - old.opening_balance : 0;
  const opening = Math.round(((Number(accForm.opening_balance) || 0) - trackedSince) * 100) / 100;

  await saveAccount({
    id: accForm.id || undefined,
    name: accForm.name.trim(),
    type: accForm.type,
    purpose: accForm.purpose,
    opening_balance: opening,
    credit_limit: accForm.type === 'credit_card' && accForm.credit_limit ? Number(accForm.credit_limit) : null,
    due_day: accForm.type === 'credit_card' && accForm.due_day ? Math.min(31, Math.max(1, Number(accForm.due_day))) : null,
    is_default_expense: accForm.is_default_expense,
    is_default_income: accForm.is_default_income
  });
  showAccForm.value = false;
  flash('Account saved');
};

// ------------------------------------------------------------------ transfer
const showTransfer = ref(false);
const xfer = reactive({
  fromId: '',
  toId: '',
  amount: '',
  note: '',
  goalId: '',
  date: todayISO()
});

// Moving money into an account that a goal is kept in counts toward that goal automatically.
watch(
  () => xfer.toId,
  (id) => {
    const goal = store.goals.find((g) => g.account_id === id);
    xfer.goalId = goal?.id ?? '';
  }
);

const openTransfer = () => {
  xfer.fromId = activeAccounts.value[0]?.id ?? '';
  xfer.toId = activeAccounts.value[1]?.id ?? '';
  xfer.amount = '';
  xfer.note = '';
  xfer.goalId = store.goals.find((g) => g.account_id === xfer.toId)?.id ?? '';
  xfer.date = todayISO();
  showTransfer.value = !showTransfer.value;
};

const submitTransfer = async () => {
  const amt = Number(xfer.amount);
  if (!xfer.fromId || !xfer.toId || xfer.fromId === xfer.toId || !(amt > 0)) return;
  const fromName = accountById(xfer.fromId)?.name ?? '';
  const toName = accountById(xfer.toId)?.name ?? '';
  await addTx({
    kind: 'transfer',
    categoryId: null,
    accountId: xfer.fromId,
    toAccountId: xfer.toId,
    goalId: xfer.goalId || null,
    amount: amt,
    qty: 1,
    date: xfer.date,
    note: xfer.note.trim() || `${fromName} → ${toName}`
  });
  showTransfer.value = false;
  flash(`Transferred ${money(amt)}`);
};

// --------------------------------------------------------------------- bills
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const sortedBills = computed(() => {
  const today = new Date();
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return store.bills
    .map((bill) => {
      const next = nextBillDate(bill, start);
      const daysLeft = Math.round((next.getTime() - start.getTime()) / 86_400_000);
      return { bill, date: toIsoDate(next), daysLeft };
    })
    .sort((a, b) => Number(b.bill.active) - Number(a.bill.active) || a.daysLeft - b.daysLeft);
});

const recurringCost = computed(() => monthlyBillTotal(store.bills));

/** A bill counts as paid for this month once a matching payment was recorded under its name. */
const isPaid = (b: Bill) =>
  txOf(ym).some((t) => (t.kind === 'expense' || t.kind === 'transfer') && t.note === b.name);

/**
 * Paying a bill records the money movement, so balances stay true:
 *   credit-card bill -> a TRANSFER from your spending account onto the card (the purchases were already
 *                       counted as spending when you swiped, so paying the bill is not spending again)
 *   anything else    -> an expense on the account it is charged to
 */
const markPaid = async (b: Bill) => {
  const onCard = accountById(b.account_id)?.type === 'credit_card';

  if (b.kind === 'credit_card' && onCard) {
    const from = activeAccounts.value.find((a) => a.id !== b.account_id && a.type !== 'credit_card' && a.is_default_expense) ??
      activeAccounts.value.find((a) => a.id !== b.account_id && a.type !== 'credit_card');
    if (!from) return flash('Add a bank account to pay the card from');

    await addTx({
      kind: 'transfer',
      categoryId: null,
      accountId: from.id,
      toAccountId: b.account_id,
      amount: b.amount,
      qty: 1,
      date: todayISO(),
      note: b.name
    });
    flash(`${b.name} paid from ${from.name}`);
    return;
  }

  await addTx({
    kind: 'expense',
    categoryId: null,
    accountId: b.account_id ?? undefined,
    amount: b.amount,
    qty: 1,
    date: todayISO(),
    note: b.name
  });
  flash(`${b.name} marked paid`);
};

const showBillForm = ref(false);
const billForm = reactive({
  id: '',
  name: '',
  kind: 'subscription' as BillKind,
  amount: '',
  account_id: '',
  frequency: 'monthly' as BillFrequency,
  due_day: '5',
  due_month: 0,
  note: '',
  active: true
});

const openBillForm = (b?: Bill) => {
  const card = activeAccounts.value.find((a) => a.type === 'credit_card');
  if (b) {
    Object.assign(billForm, {
      id: b.id,
      name: b.name,
      kind: b.kind,
      amount: String(b.amount),
      account_id: b.account_id ?? '',
      frequency: b.frequency,
      due_day: String(b.due_day),
      due_month: b.due_month ?? 0,
      note: b.note,
      active: b.active
    });
  } else {
    Object.assign(billForm, {
      id: '',
      name: '',
      kind: 'subscription',
      amount: '',
      account_id: card?.id ?? activeAccounts.value[0]?.id ?? '',
      frequency: 'monthly',
      due_day: String(card?.due_day ?? 5),
      due_month: new Date().getMonth(),
      note: '',
      active: true
    });
  }
  showBillForm.value = true;
};

const submitBill = async () => {
  const amt = Number(billForm.amount);
  if (!billForm.name.trim() || !(amt > 0)) return;
  await saveBill({
    id: billForm.id || undefined,
    name: billForm.name.trim(),
    kind: billForm.kind,
    amount: amt,
    account_id: billForm.account_id || null,
    frequency: billForm.frequency,
    due_day: Math.min(31, Math.max(1, Number(billForm.due_day) || 1)),
    due_month: billForm.frequency === 'yearly' ? billForm.due_month : null,
    note: billForm.note.trim(),
    active: billForm.active
  });
  showBillForm.value = false;
  flash('Bill saved');
};

// --------------------------------------------------------------------- goals
const showGoalForm = ref(false);
const goalForm = reactive({
  id: '',
  name: '',
  category: 'emergency_fund' as GoalCategory,
  target: '',
  saved: '0',
  account_id: '',
  deadline: '',
  note: ''
});

const effectiveGoals = computed(() => store.goals.map(effectiveGoal));

const openGoalForm = (goal?: Goal) => {
  // edit the stored (manual) amount, not the total that includes linked entries
  const g = goal ? (store.goals.find((x) => x.id === goal.id) ?? goal) : undefined;
  if (g) {
    Object.assign(goalForm, {
      id: g.id,
      name: g.name,
      category: g.category,
      target: String(g.target),
      saved: String(g.saved),
      account_id: g.account_id ?? '',
      deadline: g.deadline ?? '',
      note: g.note
    });
  } else {
    const emergencyAcc = activeAccounts.value.find((a) => a.purpose === 'emergency_fund');
    Object.assign(goalForm, {
      id: '',
      name: '',
      category: 'emergency_fund',
      target: '',
      saved: '0',
      account_id: emergencyAcc?.id ?? '',
      deadline: '',
      note: ''
    });
  }
  showGoalForm.value = true;
};

const submitGoal = async () => {
  const target = Number(goalForm.target);
  if (!goalForm.name.trim() || !(target > 0)) return;
  await saveGoal({
    id: goalForm.id || undefined,
    name: goalForm.name.trim(),
    category: goalForm.category,
    target,
    saved: Number(goalForm.saved) || 0,
    account_id: goalForm.account_id || null,
    deadline: goalForm.deadline || null,
    note: goalForm.note.trim()
  });
  showGoalForm.value = false;
  flash('Goal saved');
};

const addAmounts = reactive<Record<string, string>>({});
const addToGoal = async (id: string) => {
  const delta = Number(addAmounts[id]);
  if (!delta) return;
  await contributeGoal(id, delta);
  addAmounts[id] = '';
  flash(`Added ${money(delta)}`);
};
</script>

<template>
  <div class="screen">
    <TopBar title="Wallet & Goals" :subtitle="monthLabel(ym)">
      <button v-if="activeAccounts.length >= 2" class="btn sm" @click="openTransfer">
        <Icon name="lend" :size="15" /> Transfer
      </button>
    </TopBar>

    <!-- Migration notice if schema_v2.sql hasn't been run yet -->
    <div v-if="!store.schemaV2Ready" class="panel" style="background: var(--lend-soft); border-color: transparent">
      <strong style="color: var(--lend)">One-time backend update needed</strong>
      <p class="tiny" style="margin: 6px 0 0">
        Run <code>tracker/supabase/schema_v2.sql</code> in your Supabase SQL Editor to enable saving accounts, bills,
        goals, income targets, and ChatGPT/MCP tokens.
      </p>
    </div>

    <!-- Balance overview hero -->
    <section class="hero">
      <div class="k">Total cash & bank balance</div>
      <div class="big">{{ money(totalLiquid) }}</div>
      <div class="split">
        <div>
          <div class="k">Accounts</div>
          <div class="v">{{ activeAccounts.length }}</div>
        </div>
        <div>
          <div class="k">Credit card owed</div>
          <div class="v">{{ money(totalCardDebt) }}</div>
        </div>
      </div>
    </section>

    <!-- Quick transfer form -->
    <div v-if="showTransfer" class="panel" style="margin-top: 12px">
      <div class="row" style="margin-bottom: 10px">
        <strong>Transfer between accounts</strong>
        <div class="spacer" style="flex: 1"></div>
        <button class="btn sm" @click="showTransfer = false">Cancel</button>
      </div>
      <div class="grid2">
        <label class="field">
          <span>From</span>
          <select v-model="xfer.fromId" class="input">
            <option v-for="a in activeAccounts" :key="a.id" :value="a.id">{{ a.name }}</option>
          </select>
        </label>
        <label class="field">
          <span>To</span>
          <select v-model="xfer.toId" class="input">
            <option v-for="a in activeAccounts" :key="a.id" :value="a.id">{{ a.name }}</option>
          </select>
        </label>
      </div>
      <div class="grid2">
        <label class="field">
          <span>Amount</span>
          <input v-model="xfer.amount" class="input" inputmode="decimal" placeholder="0" />
        </label>
        <label class="field">
          <span>Date</span>
          <input v-model="xfer.date" class="input" type="date" />
        </label>
      </div>
      <label class="field">
        <span>Note</span>
        <input v-model="xfer.note" class="input" placeholder="e.g. Emergency fund transfer or CC bill" />
      </label>
      <label v-if="store.schemaV3Ready && store.goals.length" class="field">
        <span>Counts toward goal</span>
        <select v-model="xfer.goalId" class="input">
          <option value="">— None —</option>
          <option v-for="g in store.goals" :key="g.id" :value="g.id">{{ g.name }}</option>
        </select>
      </label>
      <button
        class="btn primary block"
        :disabled="!Number(xfer.amount) || !xfer.fromId || !xfer.toId || xfer.fromId === xfer.toId"
        @click="submitTransfer"
      >
        Record transfer
      </button>
    </div>

    <!-- Monthly Income Target -->
    <div class="section-title">
      Monthly income target
      <button class="link" @click="editingIncomeTarget = !editingIncomeTarget">
        {{ editingIncomeTarget ? 'Cancel' : incomeProgress ? 'Edit' : '+ Set target' }}
      </button>
    </div>

    <div class="panel">
      <template v-if="incomeProgress">
        <div class="row" style="justify-content: space-between">
          <strong>{{ money(summary.income) }}</strong>
          <span class="muted tiny">of {{ money(incomeProgress.target) }}</span>
        </div>
        <div class="meter t-income">
          <i :style="{ width: `${incomeProgress.pct}%` }"></i>
        </div>
        <p class="tiny muted" style="margin: 8px 0 0">
          {{
            incomeProgress.reached
              ? 'Target reached this month!'
              : `${money(incomeProgress.remaining)} more to reach your monthly income target (${Math.round(incomeProgress.pct)}%).`
          }}
        </p>
      </template>
      <p v-else-if="!editingIncomeTarget" class="muted tiny" style="margin: 0">
        Set the monthly income you are aiming for to track your progress.
      </p>

      <div v-if="editingIncomeTarget" class="row" :style="{ marginTop: incomeProgress ? '12px' : '0' }">
        <input v-model="incomeTargetInput" class="input" inputmode="decimal" placeholder="e.g. 100000" />
        <button class="btn sm primary" @click="saveIncomeTarget">Save</button>
      </div>
    </div>

    <!-- Accounts -->
    <div class="section-title">
      Banks, Cash & Cards
      <button class="link" @click="showAccForm ? (showAccForm = false) : openAccForm()">
        {{ showAccForm ? 'Cancel' : '+ Add' }}
      </button>
    </div>

    <div v-if="showAccForm" class="panel" style="margin-bottom: 12px">
      <strong style="display: block; margin-bottom: 10px">{{ accForm.id ? 'Edit account' : 'New account' }}</strong>
      <label class="field">
        <span>Name</span>
        <input v-model="accForm.name" class="input" placeholder="e.g. Kotak, Axis, HDFC Millennia" />
      </label>
      <div class="grid2">
        <label class="field">
          <span>Type</span>
          <select v-model="accForm.type" class="input">
            <option v-for="(label, key) in ACCOUNT_TYPE_LABELS" :key="key" :value="key">{{ label }}</option>
          </select>
        </label>
        <label class="field">
          <span>Used for</span>
          <select v-model="accForm.purpose" class="input">
            <option v-for="(label, key) in ACCOUNT_PURPOSE_LABELS" :key="key" :value="key">{{ label }}</option>
          </select>
        </label>
      </div>
      <label class="field">
        <span>{{ accForm.type === 'credit_card' ? 'Amount owed right now' : 'Balance right now' }}</span>
        <input v-model="accForm.opening_balance" class="input" inputmode="decimal" placeholder="0" />
      </label>
      <div v-if="accForm.type === 'credit_card'" class="grid2">
        <label class="field">
          <span>Credit limit</span>
          <input v-model="accForm.credit_limit" class="input" inputmode="decimal" placeholder="optional" />
        </label>
        <label class="field">
          <span>Bill due day (1–31)</span>
          <input v-model="accForm.due_day" class="input" inputmode="numeric" placeholder="e.g. 5" />
        </label>
      </div>
      <label class="check-row">
        <input v-model="accForm.is_default_expense" type="checkbox" />
        <span>Default payment method for expenses</span>
      </label>
      <label class="check-row" style="margin-bottom: 12px">
        <input v-model="accForm.is_default_income" type="checkbox" />
        <span>Default bank for income collection</span>
      </label>
      <div class="row">
        <button class="btn primary" style="flex: 1" :disabled="!accForm.name.trim()" @click="submitAccount">
          Save account
        </button>
        <DeleteButton v-if="accForm.id" label="Archive account" @confirm="archiveAccount(accForm.id); showAccForm = false" />
      </div>
    </div>

    <div v-if="activeAccounts.length" class="panel list">
      <div v-for="acc in activeAccounts" :key="acc.id" class="item" :class="acc.type === 'credit_card' ? 't-expense' : 't-accent'">
        <span class="avatar"><Icon :name="iconFor(acc.type)" :size="18" /></span>
        <div class="body">
          <div class="title">
            {{ acc.name }}
            <span v-if="acc.is_default_expense" class="badge">spend</span>
            <span v-if="acc.is_default_income" class="badge income">income</span>
          </div>
          <div class="meta">
            {{ ACCOUNT_TYPE_LABELS[acc.type] }} · {{ ACCOUNT_PURPOSE_LABELS[acc.purpose]
            }}<template v-if="acc.type === 'credit_card' && acc.due_day"> · due day {{ acc.due_day }}</template>
          </div>
        </div>
        <div class="right">
          <div class="amt" :class="acc.type === 'credit_card' ? 'c-expense' : ''">
            {{ money(accountBalances[acc.id] ?? 0) }}
          </div>
          <div v-if="acc.type === 'credit_card'" class="tiny muted">owed</div>
        </div>
        <button class="icon-btn" aria-label="Edit account" @click="openAccForm(acc)">
          <Icon name="edit" :size="17" />
        </button>
      </div>
    </div>

    <!-- Bills & Subscriptions (due dates) -->
    <div class="section-title">
      Bills, Cards & Subscriptions
      <button class="link" @click="showBillForm ? (showBillForm = false) : openBillForm()">
        {{ showBillForm ? 'Cancel' : '+ Add' }}
      </button>
    </div>

    <div v-if="showBillForm" class="panel" style="margin-bottom: 12px">
      <strong style="display: block; margin-bottom: 10px">{{ billForm.id ? 'Edit bill' : 'Add bill / due date' }}</strong>
      <label class="field">
        <span>Name</span>
        <input v-model="billForm.name" class="input" placeholder="e.g. HDFC Card Bill, Netflix, Spotify" />
      </label>
      <div class="grid2">
        <label class="field">
          <span>Type</span>
          <select v-model="billForm.kind" class="input">
            <option v-for="(label, key) in BILL_KIND_LABELS" :key="key" :value="key">{{ label }}</option>
          </select>
        </label>
        <label class="field">
          <span>Amount</span>
          <input v-model="billForm.amount" class="input" inputmode="decimal" placeholder="0" />
        </label>
      </div>
      <label class="field">
        <span>Charged to</span>
        <select v-model="billForm.account_id" class="input">
          <option value="">— Any account —</option>
          <option v-for="a in activeAccounts" :key="a.id" :value="a.id">{{ a.name }}</option>
        </select>
      </label>
      <div class="grid2">
        <label class="field">
          <span>Frequency</span>
          <select v-model="billForm.frequency" class="input">
            <option value="monthly">Monthly</option>
            <option value="yearly">Yearly</option>
          </select>
        </label>
        <label class="field">
          <span>Due day (1–31)</span>
          <input v-model="billForm.due_day" class="input" inputmode="numeric" />
        </label>
      </div>
      <label v-if="billForm.frequency === 'yearly'" class="field">
        <span>Due month</span>
        <select v-model="billForm.due_month" class="input">
          <option v-for="(m, idx) in MONTHS" :key="m" :value="idx">{{ m }}</option>
        </select>
      </label>
      <label class="field">
        <span>Note</span>
        <input v-model="billForm.note" class="input" placeholder="optional" />
      </label>
      <button class="btn primary block" :disabled="!billForm.name.trim() || !Number(billForm.amount)" @click="submitBill">
        Save bill
      </button>
    </div>

    <div v-if="!sortedBills.length" class="panel empty tiny">
      No due dates added yet. Add your credit card bill dates and subscriptions so you never miss a charge.
    </div>

    <div v-else class="panel list">
      <div v-for="item in sortedBills" :key="item.bill.id" class="item">
        <div class="due-badge" :class="{ soon: item.daysLeft <= 3 }">
          <strong>{{ item.date.slice(8) }}</strong>
          <span>{{ MONTHS[Number(item.date.slice(5, 7)) - 1] }}</span>
        </div>
        <div class="body">
          <div class="title">{{ item.bill.name }}</div>
          <div class="meta">
            {{ BILL_KIND_LABELS[item.bill.kind]
            }}<template v-if="accountById(item.bill.account_id)"> · {{ accountById(item.bill.account_id)?.name }}</template>
            · {{ item.daysLeft === 0 ? 'due today' : `in ${item.daysLeft}d` }}
          </div>
        </div>
        <div class="amt">{{ money(item.bill.amount) }}</div>
        <button
          v-if="!isPaid(item.bill)"
          type="button"
          class="btn sm"
          aria-label="Mark paid"
          @click="markPaid(item.bill)"
        >
          Paid
        </button>
        <span v-else class="badge income" style="margin: 0">paid</span>
        <button class="icon-btn" aria-label="Edit bill" @click="openBillForm(item.bill)">
          <Icon name="edit" :size="16" />
        </button>
        <DeleteButton label="Delete bill" @confirm="deleteBill(item.bill.id)" />
      </div>
      <div class="item" style="font-weight: 700">
        <span class="body muted tiny">Monthly recurring total</span>
        <span>{{ money(recurringCost) }}</span>
      </div>
    </div>

    <!-- Savings Goals -->
    <div class="section-title">
      Savings Goals
      <button class="link" @click="showGoalForm ? (showGoalForm = false) : openGoalForm()">
        {{ showGoalForm ? 'Cancel' : '+ Add' }}
      </button>
    </div>

    <div v-if="showGoalForm" class="panel" style="margin-bottom: 12px">
      <strong style="display: block; margin-bottom: 10px">{{ goalForm.id ? 'Edit goal' : 'New savings goal' }}</strong>
      <label class="field">
        <span>Goal name</span>
        <input v-model="goalForm.name" class="input" placeholder="e.g. Emergency fund, Goa trip, MacBook" />
      </label>
      <div class="grid2">
        <label class="field">
          <span>Category</span>
          <select v-model="goalForm.category" class="input">
            <option v-for="(label, key) in GOAL_CATEGORY_LABELS" :key="key" :value="key">{{ label }}</option>
          </select>
        </label>
        <label class="field">
          <span>Kept in account</span>
          <select v-model="goalForm.account_id" class="input">
            <option value="">— None —</option>
            <option v-for="a in activeAccounts" :key="a.id" :value="a.id">{{ a.name }}</option>
          </select>
        </label>
      </div>
      <div class="grid2">
        <label class="field">
          <span>Target amount</span>
          <input v-model="goalForm.target" class="input" inputmode="decimal" placeholder="200000" />
        </label>
        <label class="field">
          <span>Saved so far</span>
          <input v-model="goalForm.saved" class="input" inputmode="decimal" placeholder="0" />
        </label>
      </div>
      <label class="field">
        <span>Target date (optional)</span>
        <input v-model="goalForm.deadline" class="input" type="date" />
      </label>
      <button class="btn primary block" :disabled="!goalForm.name.trim() || !Number(goalForm.target)" @click="submitGoal">
        Save goal
      </button>
    </div>

    <div v-if="!effectiveGoals.length" class="panel empty tiny">
      No goals yet. Add targets for your emergency fund, a trip, or something you want to buy.
    </div>

    <div v-else class="panel list">
      <div v-for="g in effectiveGoals" :key="g.id" class="goal-row">
        <div class="row" style="justify-content: space-between">
          <strong>{{ g.name }}</strong>
          <span class="amt">{{ money(g.saved) }} <span class="muted tiny">/ {{ money(g.target) }}</span></span>
        </div>
        <div class="meter t-invest">
          <i :style="{ width: `${goalProgress(g).percent}%` }"></i>
        </div>
        <div class="row" style="justify-content: space-between; margin-top: 6px">
          <span class="muted tiny">
            {{ GOAL_CATEGORY_LABELS[g.category]
            }}<template v-if="accountById(g.account_id)"> · {{ accountById(g.account_id)?.name }}</template>
            <template v-if="g.deadline && goalProgress(g).remaining > 0">
              · {{ money(goalProgress(g).perMonthNeeded ?? 0) }}/mo
            </template>
          </span>
          <span class="muted tiny">{{ Math.round(goalProgress(g).percent) }}%</span>
        </div>
        <div class="row" style="margin-top: 8px">
          <input v-model="addAmounts[g.id]" class="input" style="min-height: 38px" inputmode="decimal" placeholder="+ Add ₹" />
          <button class="btn sm primary" :disabled="!Number(addAmounts[g.id])" @click="addToGoal(g.id)">Add</button>
          <button class="icon-btn" aria-label="Edit goal" @click="openGoalForm(g)">
            <Icon name="edit" :size="16" />
          </button>
          <DeleteButton label="Delete goal" @confirm="deleteGoal(g.id)" />
        </div>
      </div>
    </div>

    <div v-if="toast" class="toast"><Icon name="check" :size="18" /> {{ toast }}</div>
  </div>
</template>

<style scoped>
.badge {
  display: inline-block;
  margin-left: 4px;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 10px;
  font-weight: 700;
  text-transform: uppercase;
  vertical-align: middle;
}

.badge.income {
  background: var(--income-soft);
  color: var(--income);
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

.check-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 6px 0;
  font-size: 14px;
  cursor: pointer;
}

.check-row input {
  width: 18px;
  height: 18px;
  accent-color: var(--accent);
}

.due-badge {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 42px;
  height: 42px;
  border-radius: 12px;
  background: var(--surface-2);
  line-height: 1.1;
}

.due-badge strong {
  font-size: 15px;
}

.due-badge span {
  font-size: 10px;
  color: var(--muted);
  text-transform: uppercase;
}

.due-badge.soon {
  background: var(--expense-soft);
  color: var(--expense);
}

.due-badge.soon span {
  color: var(--expense);
}

.goal-row {
  padding: 12px 2px;
  border-bottom: 1px solid var(--line);
}

.goal-row:last-child {
  border-bottom: 0;
}
</style>
