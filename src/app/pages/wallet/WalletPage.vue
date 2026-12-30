<template>
  <Pane :title="t('finance.wallet.title')" :class="$style.wallet">
    <div :class="$style.grid">
      <!-- Targets -->
      <WalletCard :title="t('finance.targets.title')" :icon="RiFocus3Line" :class="$style.wide">
        <div :class="$style.targets">
          <div :class="$style.target">
            <div :class="$style.targetHead">
              <span>{{ t('finance.targets.income', { month: monthNames[now.getMonth()] }) }}</span>
              <span :class="$style.ratio">
                <Currency :value="thisMonth.income" /><Currency :value="finance.state.monthlyIncomeTarget" />
              </span>
            </div>
            <ProgressBar :percent="pct(thisMonth.income, finance.state.monthlyIncomeTarget)" color="var(--c-success)" />
            <span v-if="finance.state.monthlyIncomeTarget" :class="$style.muted">
              {{
                thisMonth.income >= finance.state.monthlyIncomeTarget
                  ? t('finance.targets.reached')
                  : t('finance.targets.missing', { amount: n(finance.state.monthlyIncomeTarget - thisMonth.income) })
              }}
            </span>
          </div>
          <div :class="$style.target">
            <div :class="$style.targetHead">
              <span>{{ t('finance.targets.savings') }}</span>
              <span :class="$style.ratio">
                <Currency :value="thisMonth.income - thisMonth.expenses" />
                <Currency :value="finance.state.monthlySavingsTarget" />
              </span>
            </div>
            <ProgressBar :percent="pct(thisMonth.income - thisMonth.expenses, finance.state.monthlySavingsTarget)" />
          </div>
          <div :class="$style.targetInputs">
            <FormInput
              :modelValue="finance.state.monthlyIncomeTarget || ''"
              type="number"
              :label="t('finance.targets.setIncome')"
              testId="income-target"
              @update:modelValue="finance.setTargets({ monthlyIncomeTarget: Number($event) || 0 })"
            />
            <FormInput
              :modelValue="finance.state.monthlySavingsTarget || ''"
              type="number"
              :label="t('finance.targets.setSavings')"
              @update:modelValue="finance.setTargets({ monthlySavingsTarget: Number($event) || 0 })"
            />
          </div>
        </div>
      </WalletCard>

      <!-- Accounts -->
      <WalletCard :title="t('finance.accounts.title')" :icon="RiWallet3Line">
        <template #actions>
          <Button size="s" textual :icon="RiAddLine" :text="t('finance.common.add')" @click="openAccount()" />
        </template>
        <div v-for="acc of finance.activeAccounts.value" :key="acc.id" :class="$style.row">
          <component :is="accountIcon(acc.type)" size="18" :class="$style.icon" />
          <div :class="$style.grow">
            <div :class="$style.name">
              {{ acc.name }}
              <span v-if="finance.state.defaultExpenseAccountId === acc.id" :class="$style.badge">
                {{ t('finance.accounts.badgeSpend') }}
              </span>
              <span v-if="finance.state.defaultIncomeAccountId === acc.id" :class="[$style.badge, $style.badgeIncome]">
                {{ t('finance.accounts.badgeIncome') }}
              </span>
            </div>
            <div :class="$style.muted">
              {{
                labels.meta(
                  labels.accountType(acc.type),
                  labels.purpose(acc.purpose),
                  acc.type === 'credit_card' && acc.dueDay && t('finance.accounts.dueOn', { day: acc.dueDay })
                )
              }}
            </div>
          </div>
          <div :class="$style.amount">
            <Currency :value="finance.balances.value[acc.id] ?? 0" />
            <div v-if="acc.type === 'credit_card'" :class="$style.muted">{{ t('finance.accounts.owed') }}</div>
          </div>
          <Button size="s" textual color="dimmed" :icon="RiPencilLine" @click="openAccount(acc)" />
        </div>
      </WalletCard>

      <!-- Upcoming bills -->
      <WalletCard :title="t('finance.bills.title')" :icon="RiCalendarScheduleLine">
        <template #actions>
          <Button size="s" textual :icon="RiAddLine" :text="t('finance.common.add')" @click="openBill()" />
        </template>
        <p v-if="!finance.state.bills.length" :class="$style.muted">{{ t('finance.bills.empty') }}</p>
        <div
          v-for="item of allBills"
          :key="item.bill.id"
          :class="[$style.row, { [$style.inactive]: !item.bill.active }]"
        >
          <div :class="[$style.due, { [$style.soon]: item.daysLeft <= 3 }]">
            <b>{{ item.date.slice(8) }}</b>
            <span>{{ monthNames[Number(item.date.slice(5, 7)) - 1]?.slice(0, 3) }}</span>
          </div>
          <div :class="$style.grow">
            <div :class="$style.name">{{ item.bill.name }}</div>
            <div :class="$style.muted">
              {{
                labels.meta(
                  labels.billKind(item.bill.kind),
                  finance.getAccount(item.bill.accountId)?.name,
                  item.daysLeft === 0 ? t('finance.bills.today') : t('finance.bills.inDays', { days: item.daysLeft })
                )
              }}
            </div>
          </div>
          <Currency :value="item.bill.amount" :class="$style.amount" />
          <Button size="s" textual color="dimmed" :icon="RiPencilLine" @click="openBill(item.bill)" />
          <Button size="s" textual color="danger" :icon="RiDeleteBinLine" @click="finance.removeBill(item.bill.id)" />
        </div>
        <div v-if="finance.state.bills.length" :class="[$style.row, $style.total]">
          <span :class="$style.grow">{{ t('finance.bills.monthlyTotal') }}</span>
          <Currency :value="recurring" />
        </div>
      </WalletCard>

      <!-- Goals -->
      <WalletCard :title="t('finance.goals.title')" :icon="RiFlagLine">
        <template #actions>
          <Button size="s" textual :icon="RiAddLine" :text="t('finance.common.add')" @click="openGoal()" />
        </template>
        <p v-if="!finance.state.goals.length" :class="$style.muted">{{ t('finance.goals.empty') }}</p>
        <div v-for="goal of finance.state.goals" :key="goal.id" :class="$style.goal">
          <div :class="$style.targetHead">
            <span :class="$style.name">{{ goal.name }}</span>
            <span :class="$style.ratio"><Currency :value="goal.saved" /><Currency :value="goal.target" /></span>
          </div>
          <ProgressBar :percent="goalProgress(goal).percent" color="var(--c-secondary)" />
          <div :class="$style.goalFoot">
            <span :class="$style.muted">
              {{
                labels.meta(
                  labels.goalCategory(goal.category),
                  goal.deadline,
                  goal.deadline &&
                    goalProgress(goal).remaining > 0 &&
                    t('finance.goals.perMonth', { amount: n(goalProgress(goal).perMonthNeeded ?? 0) })
                )
              }}
            </span>
            <span :class="$style.goalActions">
              <input
                v-model="contributions[goal.id]"
                :class="$style.mini"
                type="number"
                inputmode="decimal"
                :placeholder="t('finance.common.amount')"
              />
              <Button size="xs" :text="'+'" :disabled="!Number(contributions[goal.id])" @click="contribute(goal.id)" />
              <Button size="s" textual color="dimmed" :icon="RiPencilLine" @click="openGoal(goal)" />
              <Button size="s" textual color="danger" :icon="RiDeleteBinLine" @click="finance.removeGoal(goal.id)" />
            </span>
          </div>
        </div>
      </WalletCard>

      <!-- Transactions -->
      <WalletCard :title="t('finance.transactions.title')" :icon="RiExchangeLine" :class="$style.wide">
        <form :class="$style.quickAdd" @submit.prevent="addQuick">
          <Select v-model="quick.kind" :label="t('finance.transactions.kind')" :options="kindOptions" />
          <Select
            v-if="quick.kind !== 'transfer'"
            v-model="quick.budgetId"
            searchable
            :label="t('finance.transactions.budget')"
            :options="budgetOptions"
          />
          <Select v-model="quick.accountId" :label="t('finance.transactions.account')" :options="accountOptions" />
          <Select
            v-if="quick.kind === 'transfer'"
            v-model="quick.toAccountId"
            :label="t('finance.transactions.toAccount')"
            :options="accountOptions"
          />
          <FormInput v-model="quick.amount" type="number" required :label="t('finance.common.amount')" />
          <FormInput v-model="quick.date" type="date" required :label="t('finance.common.date')" />
          <FormInput v-model="quick.note" :label="t('finance.common.note')" />
          <Button type="submit" shadow :class="$style.submit" :text="t('finance.common.add')" :disabled="!quickValid" />
        </form>

        <div :class="$style.filters">
          <Select v-model="filterAccount" :label="t('finance.transactions.filter')" :options="filterOptions" />
        </div>

        <p v-if="!recent.length" :class="$style.muted">{{ t('finance.transactions.empty') }}</p>
        <div v-for="tx of recent" :key="tx.id" :class="$style.row">
          <span :class="[$style.muted, $style.date]">{{ tx.date }}</span>
          <div :class="$style.grow">
            <div :class="$style.name">
              {{
                tx.kind === 'transfer'
                  ? `${finance.getAccount(tx.accountId)?.name ?? '?'} → ${finance.getAccount(tx.toAccountId)?.name ?? '?'}`
                  : `${tx.groupName ?? ''} / ${tx.budgetName ?? ''}`
              }}
            </div>
            <div :class="$style.muted">
              {{
                labels.meta(
                  labels.kind(tx.kind),
                  tx.kind !== 'transfer' && finance.getAccount(tx.accountId)?.name,
                  tx.note
                )
              }}
            </div>
          </div>
          <Currency
            :value="tx.kind === 'expense' ? -tx.amount : tx.amount"
            :class="[$style.amount, { [$style.positive]: tx.kind === 'income' }]"
          />
          <Button size="s" textual color="danger" :icon="RiDeleteBinLine" @click="finance.removeTransaction(tx.id)" />
        </div>
      </WalletCard>
    </div>

    <AccountDialog :open="dialogs.account" :account="editAccount" @close="dialogs.account = false" />
    <BillDialog :open="dialogs.bill" :bill="editBill" @close="dialogs.bill = false" />
    <GoalDialog :open="dialogs.goal" :goal="editGoal" @close="dialogs.goal = false" />
  </Pane>
</template>

<script lang="ts" setup>
import AccountDialog from './AccountDialog.vue';
import BillDialog from './BillDialog.vue';
import GoalDialog from './GoalDialog.vue';
import ProgressBar from './ProgressBar.vue';
import WalletCard from './WalletCard.vue';
import Button from '@components/base/button/Button.vue';
import Currency from '@components/base/currency/Currency.vue';
import FormInput from '@components/base/form-input/FormInput.vue';
import Select from '@components/base/select/Select.vue';
import Pane from '@components/feature/pane/Pane.vue';
import { useNumberFormatter } from '@composables/number-formatter/useNumberFormatter.ts';
import { useMonthNames } from '@composables/time/useMonthNames.ts';
import { useFinanceStore } from '@store/finance';
import { goalProgress, monthlyRecurringCost, nextBillDate, parseDate, toIsoDate } from '@store/finance/model.ts';
import { useFinanceLabels } from '@store/finance/useFinanceLabels.ts';
import { useDataStore } from '@store/state';
import {
  RiAddLine,
  RiBankCardLine,
  RiBankLine,
  RiCalendarScheduleLine,
  RiDeleteBinLine,
  RiExchangeLine,
  RiFlagLine,
  RiFocus3Line,
  RiMoneyRupeeCircleLine,
  RiPencilLine,
  RiWallet3Line
} from '@remixicon/vue';
import { computed, reactive, ref, shallowRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type { Account, AccountType, Bill, Goal, TransactionKind } from '@store/finance/model.ts';
import type { DeepReadonly } from 'vue';

const { t } = useI18n();
const { n } = useNumberFormatter();
const finance = useFinanceStore();
const labels = useFinanceLabels();
const data = useDataStore();
const monthNames = useMonthNames();
const now = new Date();

const accountIcon = (type: AccountType) =>
  type === 'cash' ? RiMoneyRupeeCircleLine : type === 'credit_card' ? RiBankCardLine : RiBankLine;

const pct = (value: number, target: number) => (target > 0 ? (value / target) * 100 : 0);

const sumMonth = (groups: DeepReadonly<{ budgets: { values: number[] }[] }[]>, month: number) =>
  groups.reduce((s, g) => s + g.budgets.reduce((s2, b) => s2 + (b.values[month] ?? 0), 0), 0);

const thisMonth = computed(() => {
  const year = data.state.years.find((y) => y.year === now.getFullYear());
  return {
    income: year ? sumMonth(year.income, now.getMonth()) : 0,
    expenses: year ? sumMonth(year.expenses, now.getMonth()) : 0
  };
});

// dialogs
const dialogs = reactive({ account: false, bill: false, goal: false });
const editAccount = shallowRef<DeepReadonly<Account>>();
const editBill = shallowRef<DeepReadonly<Bill>>();
const editGoal = shallowRef<DeepReadonly<Goal>>();

const openAccount = (acc?: DeepReadonly<Account>) => {
  editAccount.value = acc;
  dialogs.account = true;
};
const openBill = (bill?: DeepReadonly<Bill>) => {
  editBill.value = bill;
  dialogs.bill = true;
};
const openGoal = (goal?: DeepReadonly<Goal>) => {
  editGoal.value = goal;
  dialogs.goal = true;
};

// bills
const allBills = computed(() => {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return finance.state.bills
    .map((bill) => {
      const date = nextBillDate(bill as Bill, today);
      return { bill, date: toIsoDate(date), daysLeft: Math.round((date.getTime() - today.getTime()) / 86_400_000) };
    })
    .sort((a, b) => Number(b.bill.active) - Number(a.bill.active) || a.daysLeft - b.daysLeft);
});
const recurring = computed(() => monthlyRecurringCost(finance.state as never));

// goals
const contributions = reactive<Record<string, string | number>>({});
const contribute = (id: string) => {
  finance.contributeToGoal(id, Number(contributions[id]) || 0);
  contributions[id] = '';
};

// transactions
const quick = reactive({
  kind: 'expense' as TransactionKind,
  budgetId: '' as string,
  accountId: '' as string,
  toAccountId: '' as string,
  amount: '' as number | string,
  date: toIsoDate(now),
  note: ''
});

const kindOptions = computed(() =>
  (['expense', 'income', 'transfer'] as const).map((id) => ({ id, label: labels.kind(id) }))
);
const accountOptions = computed(() => finance.activeAccounts.value.map((a) => ({ id: a.id, label: a.name })));

const budgetsForQuick = computed(() => {
  const year = data.state.years.find((y) => y.year === parseDate(quick.date || toIsoDate(now)).year);
  const groups = quick.kind === 'income' ? year?.income : year?.expenses;
  return (groups ?? []).flatMap((g) => g.budgets.map((b) => ({ id: b.id, budgetName: b.name, groupName: g.name })));
});

const budgetOptions = computed(() =>
  budgetsForQuick.value.map((b) => ({ id: b.id, label: `${b.groupName} / ${b.budgetName}` }))
);

watch(
  () => [quick.kind, finance.state.defaultExpenseAccountId, finance.state.defaultIncomeAccountId] as const,
  ([kind]) => {
    quick.accountId =
      (kind === 'income' ? finance.state.defaultIncomeAccountId : finance.state.defaultExpenseAccountId) ??
      finance.activeAccounts.value[0]?.id ??
      '';
    quick.budgetId = '';
  },
  { immediate: true }
);

const quickValid = computed(
  () =>
    Number(quick.amount) > 0 &&
    !!quick.accountId &&
    !!quick.date &&
    (quick.kind === 'transfer' ? !!quick.toAccountId && quick.toAccountId !== quick.accountId : !!quick.budgetId)
);

const addQuick = () => {
  if (!quickValid.value) return;
  const budget = budgetsForQuick.value.find((b) => b.id === quick.budgetId);

  finance.addTransaction({
    kind: quick.kind,
    amount: Math.round(Number(quick.amount) * 100) / 100,
    date: quick.date,
    accountId: quick.accountId,
    toAccountId: quick.kind === 'transfer' ? quick.toAccountId : undefined,
    budgetId: quick.kind === 'transfer' ? undefined : quick.budgetId,
    budgetName: budget?.budgetName,
    groupName: budget?.groupName,
    note: quick.note.trim() || undefined
  });

  quick.amount = '';
  quick.note = '';
};

const filterAccount = ref<string | number>('all');
const filterOptions = computed(() => [{ id: 'all', label: t('finance.transactions.all') }, ...accountOptions.value]);

const recent = computed(() =>
  finance.state.transactions
    .filter(
      (tx) =>
        filterAccount.value === 'all' || tx.accountId === filterAccount.value || tx.toAccountId === filterAccount.value
    )
    .toSorted((a, b) => b.date.localeCompare(a.date))
    .slice(0, 50)
);
</script>

<style lang="scss" module>
@use '@styles/globals.scss';

.wallet {
  flex-grow: 1;
}

.grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  padding-bottom: 16px;
}

.wide {
  grid-column: 1 / -1;
}

.row {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 34px;

  &.inactive {
    opacity: 0.5;
  }

  &.total {
    border-top: 1px solid var(--grid-border-color);
    padding-top: 6px;
    font-weight: var(--font-weight-l);
  }
}

.icon {
  flex-shrink: 0;
  color: var(--c-primary-light);
}

.grow {
  flex-grow: 1;
  min-width: 0;
}

.name {
  font-weight: var(--font-weight-l);
  display: flex;
  align-items: center;
  gap: 6px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.muted {
  color: var(--c-text-dark-muted);
  font-size: var(--font-size-xxs, 11px);
}

.amount {
  text-align: right;
  font-weight: var(--font-weight-l);
  white-space: nowrap;
}

.positive {
  color: var(--c-success);
}

.ratio {
  display: inline-flex;
  gap: 4px;
  white-space: nowrap;

  > :first-child::after {
    content: ' /';
    color: var(--c-text-dark-muted);
  }
}

.date {
  white-space: nowrap;
}

.badge {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 10px;
  background: var(--c-primary-pure);
  color: var(--c-text-light);
  font-weight: var(--font-weight-l);

  &.badgeIncome {
    background: var(--c-success);
  }
}

.due {
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 34px;
  line-height: 1.1;
  font-size: 10px;
  color: var(--c-text-dark-muted);

  b {
    font-size: var(--font-size-s);
    color: var(--c-text-dark);
  }

  &.soon b {
    color: var(--c-danger);
  }
}

.targets {
  display: grid;
  grid-template-columns: 1fr 1fr 1fr;
  gap: 16px;
  align-items: start;
}

.target,
.goal {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.goal + .goal {
  border-top: 1px solid var(--grid-border-color);
  padding-top: 8px;
}

.targetHead,
.goalFoot {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}

.targetInputs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.goalActions {
  display: flex;
  align-items: center;
  gap: 4px;
}

.mini {
  all: unset;
  width: 70px;
  height: 24px;
  padding: 0 8px;
  border-radius: var(--border-radius-m);
  background: var(--input-field-background);
  font-size: var(--font-size-xs);
}

.quickAdd {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 8px;
  align-items: end;

  .submit {
    justify-content: center;
  }
}

.filters {
  display: flex;
  max-width: 220px;
}

@include globals.onMobileDevices {
  .grid {
    grid-template-columns: 1fr;
    padding: 0 5px 16px;
  }

  .targets {
    grid-template-columns: 1fr;
  }
}
</style>
