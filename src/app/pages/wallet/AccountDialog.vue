<template>
  <Dialog
    :open="open"
    :native="false"
    :title="account ? t('finance.accounts.edit') : t('finance.accounts.add')"
    @close="emit('close')"
  >
    <form :class="$style.form" @submit.prevent="submit">
      <FormInput
        v-model="form.name"
        required
        :label="t('finance.common.name')"
        :placeholder="t('finance.accounts.namePlaceholder')"
      />
      <div :class="$style.row">
        <Select v-model="form.type" :label="t('finance.accounts.type')" :options="typeOptions" />
        <Select v-model="form.purpose" :label="t('finance.accounts.purpose')" :options="purposeOptions" />
      </div>
      <FormInput
        v-model="form.openingBalance"
        type="number"
        :label="form.type === 'credit_card' ? t('finance.accounts.openingDebt') : t('finance.accounts.openingBalance')"
      />
      <div v-if="form.type === 'credit_card'" :class="$style.row">
        <FormInput v-model="form.creditLimit" type="number" :label="t('finance.accounts.creditLimit')" />
        <FormInput v-model="form.dueDay" type="number" min="1" max="31" step="1" :label="t('finance.common.dueDay')" />
      </div>
      <label :class="$style.check">
        <input v-model="form.defaultExpense" type="checkbox" />
        <span>{{ t('finance.accounts.defaultExpense') }}</span>
      </label>
      <label :class="$style.check">
        <input v-model="form.defaultIncome" type="checkbox" />
        <span>{{ t('finance.accounts.defaultIncome') }}</span>
      </label>
      <Button type="submit" shadow :text="t('finance.common.save')" />
    </form>
  </Dialog>
</template>

<script lang="ts" setup>
import Button from '@components/base/button/Button.vue';
import Dialog from '@components/base/dialog/Dialog.vue';
import FormInput from '@components/base/form-input/FormInput.vue';
import Select from '@components/base/select/Select.vue';
import { useFinanceStore } from '@store/finance';
import { useFinanceLabels } from '@store/finance/useFinanceLabels.ts';
import { computed, reactive, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type { Account, AccountPurpose, AccountType } from '@store/finance/model.ts';
import type { DeepReadonly } from 'vue';

const emit = defineEmits<{ close: [] }>();
const props = defineProps<{ open: boolean; account?: DeepReadonly<Account> }>();

const { t } = useI18n();
const finance = useFinanceStore();
const labels = useFinanceLabels();

const form = reactive({
  name: '',
  type: 'bank' as AccountType,
  purpose: 'daily_spending' as AccountPurpose,
  openingBalance: 0 as number | string,
  creditLimit: '' as number | string,
  dueDay: '' as number | string,
  defaultExpense: false,
  defaultIncome: false
});

const typeOptions = computed(() =>
  (['cash', 'bank', 'credit_card'] as const).map((id) => ({ id, label: labels.accountType(id) }))
);

const purposeOptions = computed(() =>
  (['daily_spending', 'savings', 'emergency_fund', 'salary', 'bills', 'other'] as const).map((id) => ({
    id,
    label: labels.purpose(id)
  }))
);

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    const a = props.account;
    Object.assign(form, {
      name: a?.name ?? '',
      type: a?.type ?? 'bank',
      purpose: a?.purpose ?? 'daily_spending',
      openingBalance: a?.openingBalance ?? 0,
      creditLimit: a?.creditLimit ?? '',
      dueDay: a?.dueDay ?? '',
      defaultExpense: !!a && finance.state.defaultExpenseAccountId === a.id,
      defaultIncome: !!a && finance.state.defaultIncomeAccountId === a.id
    });
  },
  { immediate: true }
);

const optionalNumber = (v: number | string) => (v === '' || v === undefined ? undefined : Number(v));

const submit = () => {
  if (!form.name.trim()) return;

  const id = finance.saveAccount({
    id: props.account?.id,
    name: form.name.trim(),
    type: form.type,
    purpose: form.purpose,
    openingBalance: Number(form.openingBalance) || 0,
    creditLimit: form.type === 'credit_card' ? optionalNumber(form.creditLimit) : undefined,
    dueDay: form.type === 'credit_card' ? optionalNumber(form.dueDay) : undefined
  });

  if (form.defaultExpense) finance.setDefaultAccount('expense', id);
  else if (finance.state.defaultExpenseAccountId === id) finance.setDefaultAccount('expense', undefined);

  if (form.defaultIncome) finance.setDefaultAccount('income', id);
  else if (finance.state.defaultIncomeAccountId === id) finance.setDefaultAccount('income', undefined);

  emit('close');
};
</script>

<style lang="scss" module>
.form {
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: min(380px, 85vw);
  padding-top: 6px;
}

.row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.check {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: var(--font-size-xs);
  cursor: pointer;

  input {
    accent-color: var(--c-primary);
  }
}
</style>
