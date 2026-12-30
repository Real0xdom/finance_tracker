<script setup lang="ts">
import { activeAccounts } from '../lib/store';
import type { AccountType } from '../lib/types';
import Icon from './Icon.vue';

const model = defineModel<string | null>();

withDefaults(defineProps<{ label?: string }>(), {
  label: 'Paid with'
});

const iconFor = (type: AccountType) => (type === 'cash' ? 'cash' : type === 'credit_card' ? 'card' : 'bank');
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
    </div>
  </div>
</template>
