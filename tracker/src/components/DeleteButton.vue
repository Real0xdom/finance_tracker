<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue';
import Icon from './Icon.vue';

/**
 * Two-tap delete: the first tap arms the button ("Delete?"), the second confirms.
 * Disarms itself after a few seconds, so a stray tap in a list never loses data.
 */
const emit = defineEmits<{ confirm: [] }>();
defineProps<{ label?: string }>();

const armed = ref(false);
let timer: ReturnType<typeof setTimeout> | undefined;

const tap = () => {
  if (armed.value) {
    clearTimeout(timer);
    armed.value = false;
    emit('confirm');
    return;
  }

  armed.value = true;
  timer = setTimeout(() => (armed.value = false), 3000);
};

onBeforeUnmount(() => clearTimeout(timer));
</script>

<template>
  <button
    type="button"
    class="del"
    :class="{ armed }"
    :aria-label="armed ? 'Tap again to delete' : (label ?? 'Delete')"
    @click.stop="tap"
  >
    <Icon v-if="!armed" name="trash" :size="18" />
    <span v-else>Delete?</span>
  </button>
</template>

<style scoped>
.del {
  display: inline-grid;
  place-items: center;
  flex: none;
  min-width: 40px;
  height: 40px;
  padding: 0 10px;
  border: 0;
  border-radius: 12px;
  background: transparent;
  color: var(--muted);
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
  transition:
    background 0.15s,
    color 0.15s;
}

.del:active {
  background: var(--surface-2);
}

.del.armed {
  background: var(--danger-surface);
  color: var(--expense);
}
</style>
