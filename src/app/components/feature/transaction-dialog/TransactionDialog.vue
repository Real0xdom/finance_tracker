<template>
  <Dialog
    :open="dialog.state.open"
    :title="kind === 'income' ? t('finance.transaction.addIncome') : t('finance.transaction.addExpense')"
    :native="false"
    @close="dialog.close()"
  >
    <div :class="$style.container">
      <p :class="$style.subtitle">
        <b>{{ info ? `${info.groupName} / ${info.budgetName}` : '' }}</b>
        <span>{{ `${monthNames[dialog.state.month]} ${dialog.state.year}` }}</span>
      </p>

      <form :class="$style.form" @submit.prevent="submit">
        <div :class="$style.methods">
          <button
            v-for="acc of finance.activeAccounts.value"
            :key="acc.id"
            type="button"
            :class="[$style.method, { [$style.active]: accountId === acc.id }]"
            :data-testid="`payment-method-${acc.name}`"
            @click="accountId = acc.id"
          >
            <component :is="accountIcon(acc.type)" size="16" />
            <span>{{ acc.name }}</span>
          </button>
        </div>

        <div :class="$style.row">
          <FormInput v-model="amount" type="number" required :label="t('finance.common.amount')" testId="tx-amount" />
          <FormInput
            v-model="date"
            type="date"
            required
            :min="minDate"
            :max="maxDate"
            :label="t('finance.common.date')"
          />
        </div>
        <FormInput
          v-model="note"
          :label="t('finance.common.note')"
          :placeholder="t('finance.transaction.notePlaceholder')"
        />

        <Button type="submit" shadow :text="t('finance.common.add')" :disabled="!valid" testId="tx-submit" />
      </form>

      <div v-if="transactions.length || untracked" :class="$style.list">
        <h4>{{ t('finance.transaction.inThisCell') }}</h4>
        <div v-for="tx of transactions" :key="tx.id" :class="$style.item">
          <span :class="$style.date">{{ tx.date.slice(8) }}</span>
          <span :class="$style.acc">{{ finance.getAccount(tx.accountId)?.name ?? '?' }}</span>
          <span :class="$style.note">{{ tx.note }}</span>
          <Currency :value="tx.amount" />
          <Button textual size="s" color="danger" :icon="RiDeleteBinLine" @click="finance.removeTransaction(tx.id)" />
        </div>
        <div v-if="untracked" :class="[$style.item, $style.muted]">
          <span :class="$style.note">{{ t('finance.transaction.untracked') }}</span>
          <Currency :value="untracked" />
        </div>
      </div>
    </div>
  </Dialog>
</template>

<script lang="ts" setup>
import { useTransactionDialog } from './useTransactionDialog';
import Button from '@components/base/button/Button.vue';
import Currency from '@components/base/currency/Currency.vue';
import Dialog from '@components/base/dialog/Dialog.vue';
import FormInput from '@components/base/form-input/FormInput.vue';
import { useMonthNames } from '@composables/time/useMonthNames.ts';
import { useFinanceStore } from '@store/finance';
import { toIsoDate } from '@store/finance/model.ts';
import { useDataStore } from '@store/state';
import { RiBankLine, RiBankCardLine, RiDeleteBinLine, RiMoneyRupeeCircleLine } from '@remixicon/vue';
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type { AccountType } from '@store/finance/model.ts';

const { t } = useI18n();
const dialog = useTransactionDialog();
const finance = useFinanceStore();
const data = useDataStore();
const monthNames = useMonthNames();

const amount = ref<number | string>('');
const date = ref('');
const note = ref('');
const accountId = ref<string>();

const accountIcon = (type: AccountType) =>
  type === 'cash' ? RiMoneyRupeeCircleLine : type === 'credit_card' ? RiBankCardLine : RiBankLine;

const info = computed(() => {
  const year = data.state.years.find((y) => y.year === dialog.state.year);
  if (!year) return undefined;

  for (const [kind, groups] of [
    ['expense', year.expenses],
    ['income', year.income]
  ] as const) {
    for (const group of groups) {
      const budget = group.budgets.find((b) => b.id === dialog.state.budgetId);
      if (budget)
        return { kind, groupName: group.name, budgetName: budget.name, value: budget.values[dialog.state.month] };
    }
  }

  return undefined;
});

const kind = computed(() => info.value?.kind ?? 'expense');

const transactions = computed(() =>
  dialog.state.open ? finance.transactionsForCell(dialog.state.budgetId, dialog.state.year, dialog.state.month) : []
);

const untracked = computed(() => {
  const diff = (info.value?.value ?? 0) - transactions.value.reduce((s, tx) => s + tx.amount, 0);
  return Math.abs(diff) < 0.005 ? 0 : Math.round(diff * 100) / 100;
});

const minDate = computed(() => toIsoDate(new Date(dialog.state.year, dialog.state.month, 1)));
const maxDate = computed(() => toIsoDate(new Date(dialog.state.year, dialog.state.month + 1, 0)));

const valid = computed(() => Number(amount.value) > 0 && !!accountId.value && !!date.value);

watch(
  () => dialog.state.open,
  (open) => {
    if (!open) return;
    const now = new Date();
    const inMonth = now.getFullYear() === dialog.state.year && now.getMonth() === dialog.state.month;
    date.value = inMonth ? toIsoDate(now) : minDate.value;
    amount.value = '';
    note.value = '';
    accountId.value =
      (kind.value === 'income' ? finance.state.defaultIncomeAccountId : finance.state.defaultExpenseAccountId) ??
      finance.activeAccounts.value[0]?.id;
  }
);

const submit = () => {
  if (!valid.value || !info.value) return;

  finance.addTransaction({
    kind: kind.value,
    amount: Math.round(Number(amount.value) * 100) / 100,
    date: date.value,
    accountId: accountId.value!,
    budgetId: dialog.state.budgetId,
    budgetName: info.value.budgetName,
    groupName: info.value.groupName,
    note: note.value.trim() || undefined
  });

  amount.value = '';
  note.value = '';
};
</script>

<style lang="scss" module>
.container {
  display: flex;
  flex-direction: column;
  gap: 14px;
  width: min(420px, 85vw);
  padding-top: 6px;
}

.subtitle {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  font-size: var(--font-size-xs);
  color: var(--c-text-dark-muted);
}

.form {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.methods {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.method {
  all: unset;
  cursor: pointer;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  border-radius: var(--border-radius-m);
  background: var(--input-field-background);
  font-size: var(--font-size-xs);
  box-shadow: inset 0 0 0 1px transparent;
  transition: all var(--input-field-transition);

  &.active {
    box-shadow: inset 0 0 0 2px var(--c-primary);
    color: var(--c-primary-light);
    font-weight: var(--font-weight-l);
  }
}

.list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: var(--font-size-xs);

  h4 {
    font-weight: var(--font-weight-l);
    margin-bottom: 2px;
  }
}

.item {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 26px;

  .date {
    color: var(--c-text-dark-muted);
    width: 18px;
  }

  .acc {
    font-weight: var(--font-weight-l);
  }

  .note {
    flex-grow: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--c-text-dark-muted);
  }

  &.muted {
    font-style: italic;
    padding-right: 34px;
  }
}
</style>
