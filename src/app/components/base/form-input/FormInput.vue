<template>
  <label :class="$style.field">
    <span :class="$style.label">{{ label }}</span>
    <textarea
      v-if="type === 'textarea'"
      v-model="model"
      :class="[$style.input, $style.textarea]"
      :placeholder="placeholder"
      :required="required"
      :data-testid="testId"
      rows="2"
    />
    <input
      v-else
      v-model="model"
      :class="$style.input"
      :type="type"
      :min="min"
      :max="max"
      :step="type === 'number' ? (step ?? 'any') : undefined"
      :placeholder="placeholder"
      :required="required"
      :data-testid="testId"
      :inputmode="type === 'number' ? 'decimal' : undefined"
    />
  </label>
</template>

<script lang="ts" setup>
const model = defineModel<string | number | undefined>();

withDefaults(
  defineProps<{
    label: string;
    type?: 'text' | 'number' | 'date' | 'textarea';
    min?: string | number;
    max?: string | number;
    step?: string | number;
    placeholder?: string;
    required?: boolean;
    testId?: string;
  }>(),
  { type: 'text' }
);
</script>

<style lang="scss" module>
.field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}

.label {
  font-weight: var(--font-weight-l);
  font-size: var(--font-size-xs);
}

.input {
  all: unset;
  box-sizing: border-box;
  background: var(--input-field-background);
  border-radius: var(--border-radius-m);
  min-height: 30px;
  width: 100%;
  padding: 0 12px;
  font-size: var(--input-field-font-size);
  color: inherit;
  transition: all var(--input-field-transition);
  box-shadow: inset 0 0 0 1px transparent;

  &:focus {
    box-shadow: inset 0 0 0 2px var(--c-primary);
  }

  &::-webkit-calendar-picker-indicator {
    filter: invert(0.5);
  }
}

.textarea {
  padding: 6px 12px;
  resize: vertical;
  white-space: pre-wrap;
}
</style>
