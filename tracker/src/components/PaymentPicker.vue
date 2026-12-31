<script setup lang="ts">
import { computed } from 'vue';
import { accountById, activeAccounts } from '../lib/store';
import type { AccountType } from '../lib/types';
import { accountAsOf, isSavingsAccount } from '../lib/wallet';
import Icon from './Icon.vue';

const model = defineModel<string | null>();

const props = withDefaults(
  defineProps<{
    label?: string;
    /** offer a "No account" choice, for money that never moved through any tracked account */
    allowNone?: boolean;
    noneLabel?: string;
    /** the entry's date: used to warn when it predates the chosen account */
    date?: string;
    /** the entry spends money: warn when the chosen account is set aside for emergency / savings */
    spending?: boolean;
  }>(),
  { label: 'Paid with', allowNone: false, noneLabel: 'No account', spending: false }
);

const iconFor = (type: AccountType) => (type === 'cash' ? 'cash' : type === 'credit_card' ? 'card' : 'bank');

const hint = computed(() => {
  const chosen = model.value ? accountById(model.value) : undefined;

  if (props.spending && chosen && isSavingsAccount(chosen)) {
    return `Paying from ${chosen.name}, which is set aside for ${chosen.purpose === 'emergency_fund' ? 'your emergency fund' : 'savings'} — its balance will go down.`;
  }

  if (!model.value) {
    return props.allowNone ? 'Recorded in your history only — no account balance changes.' : '';
  }

  const acc = accountById(model.value);
  const since = acc ? accountAsOf(acc) : '';

  if (acc && props.date && since && props.date < since) {
    return `Dated before ${acc.name} was set up — it is already part of its balance, so this won't change it.`;
  }

  return '';
});
</script>

<template>
  <div v-if="activeAccounts.length" class="field">
    <span>{{ label }}</span>
    <div class="chips scroll">
      <button
        v-for="a in activeAccounts"
        :key="a.id"
        type="button"
        class="chip"
        :class="{ on: model === a.id }"
        @click="model = a.id"
      >
        <Icon :name="iconFor(a.type)" :size="15" />
        {{ a.name }}
      </button>
      <button v-if="allowNone" type="button" class="chip dashed" :class="{ on: !model }" @click="model = null">
        <Icon name="x" :size="14" />
        {{ noneLabel }}
      </button>
    </div>
    <p v-if="hint" class="tiny" :class="spending && model && hint.includes('set aside') ? 'c-lend' : 'muted'" style="margin: 6px 0 0">{{ hint }}</p>
  </div>
</template>
