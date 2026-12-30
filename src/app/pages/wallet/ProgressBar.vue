<template>
  <div :class="$style.bar" :title="`${Math.round(percent)}%`">
    <div :class="$style.fill" :style="{ width: `${Math.min(100, Math.max(0, percent))}%`, background: color }" />
  </div>
</template>

<script lang="ts" setup>
withDefaults(defineProps<{ percent: number; color?: string }>(), { color: 'var(--c-primary-pure)' });
</script>

<style lang="scss" module>
.bar {
  height: 8px;
  width: 100%;
  border-radius: 8px;
  background: var(--input-field-background);
  overflow: hidden;
}

.fill {
  height: 100%;
  border-radius: 8px;
  transition: width var(--transition-m);
}
</style>
