<template>
  <Dialog
    :open="open"
    :native="false"
    :title="goal ? t('finance.goals.edit') : t('finance.goals.add')"
    @close="emit('close')"
  >
    <form :class="$style.form" @submit.prevent="submit">
      <FormInput
        v-model="form.name"
        required
        :label="t('finance.common.name')"
        :placeholder="t('finance.goals.namePlaceholder')"
      />
      <div :class="$style.row">
        <Select v-model="form.category" :label="t('finance.goals.category')" :options="categoryOptions" />
        <Select v-model="form.accountId" :label="t('finance.goals.account')" :options="accountOptions" />
      </div>
      <div :class="$style.row">
        <FormInput v-model="form.target" type="number" required :label="t('finance.goals.target')" />
        <FormInput v-model="form.saved" type="number" :label="t('finance.goals.saved')" />
      </div>
      <FormInput v-model="form.deadline" type="date" :label="t('finance.goals.deadline')" />
      <FormInput v-model="form.note" :label="t('finance.common.note')" />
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
import type { Goal } from '@store/finance/model.ts';
import type { DeepReadonly } from 'vue';

const emit = defineEmits<{ close: [] }>();
const props = defineProps<{ open: boolean; goal?: DeepReadonly<Goal> }>();

const { t } = useI18n();
const finance = useFinanceStore();
const labels = useFinanceLabels();

const form = reactive({
  name: '',
  category: 'other' as Goal['category'],
  accountId: '' as string,
  target: '' as number | string,
  saved: 0 as number | string,
  deadline: '',
  note: ''
});

const categoryOptions = computed(() =>
  (['emergency_fund', 'trip', 'purchase', 'investment', 'other'] as const).map((id) => ({
    id,
    label: labels.goalCategory(id)
  }))
);

const accountOptions = computed(() => [
  { id: '', label: t('finance.common.none') },
  ...finance.activeAccounts.value.map((a) => ({ id: a.id, label: a.name }))
]);

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    const g = props.goal;
    Object.assign(form, {
      name: g?.name ?? '',
      category: g?.category ?? 'other',
      accountId: g?.accountId ?? '',
      target: g?.target ?? '',
      saved: g?.saved ?? 0,
      deadline: g?.deadline ?? '',
      note: g?.note ?? ''
    });
  },
  { immediate: true }
);

const submit = () => {
  if (!form.name.trim() || !(Number(form.target) > 0)) return;

  finance.saveGoal({
    id: props.goal?.id,
    name: form.name.trim(),
    category: form.category,
    accountId: form.accountId || undefined,
    target: Number(form.target),
    saved: Number(form.saved) || 0,
    deadline: form.deadline || undefined,
    note: form.note.trim() || undefined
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
</style>
