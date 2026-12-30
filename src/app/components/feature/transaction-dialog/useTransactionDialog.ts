import { createGlobalState } from '@vueuse/core';
import { reactive } from 'vue';

/** Global state for the "add transaction" dialog, opened from budget cells. */
export const useTransactionDialog = createGlobalState(() => {
  const state = reactive({
    open: false,
    budgetId: '',
    year: 0,
    month: 0
  });

  return {
    state,
    show: (budgetId: string, year: number, month: number) =>
      Object.assign(state, { open: true, budgetId, year, month }),
    close: () => (state.open = false)
  };
});
