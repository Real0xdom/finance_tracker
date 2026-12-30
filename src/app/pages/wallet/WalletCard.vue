<template>
  <section :class="$style.card">
    <header :class="$style.header">
      <h2 :class="$style.title">
        <component :is="icon" v-if="icon" size="16" />
        <span>{{ title }}</span>
      </h2>
      <slot name="actions" />
    </header>
    <div :class="$style.body">
      <slot />
    </div>
  </section>
</template>

<script lang="ts" setup>
import type { Component } from 'vue';

defineProps<{
  title: string;
  icon?: Component;
}>();
</script>

<style lang="scss" module>
.card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px;
  border-radius: var(--border-radius-l, 12px);
  background: var(--grid-background-odd);
  border: 1px solid var(--grid-border-color);
  min-width: 0;
}

.header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 26px;
}

.title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: var(--font-size-s);
  font-weight: var(--font-weight-l);
}

.body {
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: var(--font-size-xs);
}
</style>
