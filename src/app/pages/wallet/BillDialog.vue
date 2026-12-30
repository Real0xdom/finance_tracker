<template>
  <Dialog
    :open="open"
    :native="false"
    :title="bill ? t('finance.bills.edit') : t('finance.bills.add')"
    @close="emit('close')"
  >
    <form :class="$style.form" @submit.prevent="submit">
      <FormInput
        v-model="form.name"
        required
        :label="t('finance.common.name')"
        :placeholder="t('finance.bills.namePlaceholder')"
      />
      <div :class="$style.row">
        <Select v-model="form.kind" :label="t('finance.bills.kind')" :options="kindOptions" />
        <FormInput v-model="form.amount" type="number" required :label="t('finance.common.amount')" />
      </div>
      <Select v-model="form.accountId" :label="t('finance.bills.chargedTo')" :options="accountOptions" />
      <div :class="$style.row">
        <Select v-model="form.frequency" :label="t('finance.bills.frequency')" :options="frequencyOptions" />
        <FormInput
          v-model="form.dueDay"
          type="number"
          min="1"
          max="31"
          step="1"
          required
          :label="t('finance.common.dueDay')"
        />
      </div>
      <Select
        v-if="form.frequency === 'yearly'"
        v-model="form.dueMonth"
        :label="t('finance.bills.dueMonth')"
        :options="monthOptions"
      />
      <FormInput v-model="form.note" :label="t('finance.common.note')" />
      <label :class="$style.check">
        <input v-model="form.active" type="checkbox" />
        <span>{{ t('finance.bills.active') }}</span>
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
import { useMonthNames } from '@composables/time/useMonthNames.ts';
import { useFinanceStore } from '@store/finance';
import { useFinanceLabels } from '@store/finance/useFinanceLabels.ts';
import { computed, reactive, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type { Bill, BillFrequency, BillKind } from '@store/finance/model.ts';
import type { DeepReadonly } from 'vue';

const emit = defineEmits<{ close: [] }>();
const props = defineProps<{ open: boolean; bill?: DeepReadonly<Bill> }>();

const { t } = useI18n();
const finance = useFinanceStore();
const labels = useFinanceLabels();
const monthNames = useMonthNames();

const form = reactive({
  name: '',
  kind: 'subscription' as BillKind,
  amount: '' as number | string,
  accountId: '' as string,
  frequency: 'monthly' as BillFrequency,
  dueDay: 1 as number | string,
  dueMonth: 0,
  note: '',
  active: true
});

const kindOptions = computed(() =>
  (['subscription', 'credit_card', 'bill', 'emi'] as const).map((id) => ({ id, label: labels.billKind(id) }))
);
const frequencyOptions = computed(() =>
  (['monthly', 'yearly'] as const).map((id) => ({ id, label: labels.frequency(id) }))
);
const monthOptions = computed(() => monthNames.value.map((label, id) => ({ id, label })));
const accountOptions = computed(() => finance.activeAccounts.value.map((a) => ({ id: a.id, label: a.name })));

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    const b = props.bill;
    const card = finance.activeAccounts.value.find((a) => a.type === 'credit_card');
    Object.assign(form, {
      name: b?.name ?? '',
      kind: b?.kind ?? 'subscription',
      amount: b?.amount ?? '',
      accountId: b?.accountId ?? card?.id ?? finance.activeAccounts.value[0]?.id ?? '',
      frequency: b?.frequency ?? 'monthly',
      dueDay: b?.dueDay ?? card?.dueDay ?? 1,
      dueMonth: b?.dueMonth ?? new Date().getMonth(),
      note: b?.note ?? '',
      active: b?.active ?? true
    });
  },
  { immediate: true }
);

const submit = () => {
  const dueDay = Math.min(31, Math.max(1, Math.round(Number(form.dueDay) || 1)));
  if (!form.name.trim() || !(Number(form.amount) > 0)) return;

  finance.saveBill({
    id: props.bill?.id,
    name: form.name.trim(),
    kind: form.kind,
    amount: Number(form.amount),
    accountId: form.accountId,
    frequency: form.frequency,
    dueDay,
    dueMonth: form.frequency === 'yearly' ? form.dueMonth : undefined,
    note: form.note.trim() || undefined,
    active: form.active
  });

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
