import {
  computeAccountBalances,
  createDefaultFinanceState,
  normalizeFinanceState,
  parseDate,
  upcomingBills
} from './model';
import { useDataStore } from '@store/state';
import { useStorage } from '@store/storage/useStorage.ts';
import { uuid } from '@utils/uuid/uuid.ts';
import { createGlobalState } from '@vueuse/core';
import { computed, reactive, readonly } from 'vue';
import type { Account, Bill, FinanceState, Goal, Transaction } from './model';

export type NewTransaction = Omit<Transaction, 'id'>;

export const useFinanceStore = createGlobalState(() => {
  const storage = useStorage();
  const data = useDataStore();
  const state = reactive<FinanceState>(createDefaultFinanceState());

  storage.sync<FinanceState>({
    name: 'finance',
    state: () => state,
    clear: () => Object.assign(state, createDefaultFinanceState()),
    push: (value) => Object.assign(state, normalizeFinanceState(value))
  });

  const balances = computed(() => computeAccountBalances(state));
  const activeAccounts = computed(() => state.accounts.filter((a) => !a.archived));
  const getAccount = (id?: string) => state.accounts.find((a) => a.id === id);

  /** Book / un-book a transaction onto its budget cell so charts stay in sync. */
  const applyToBudget = (tx: Transaction, sign: 1 | -1) => {
    if (tx.kind === 'transfer' || !tx.budgetId) return;
    const { year, month } = parseDate(tx.date);
    data.adjustBudgetValue(year, tx.budgetId, month, sign * tx.amount);
  };

  return {
    state: readonly(state),
    balances,
    activeAccounts,
    getAccount,
    upcoming: computed(() => upcomingBills(state)),

    // accounts
    saveAccount: (account: Omit<Account, 'id'> & { id?: string }) => {
      const existing = account.id ? state.accounts.find((a) => a.id === account.id) : undefined;
      if (existing) {
        Object.assign(existing, account);
        return existing.id;
      }
      const id = uuid();
      state.accounts.push({ ...account, id });
      return id;
    },

    removeAccount: (id: string) => {
      const used = state.transactions.some((t) => t.accountId === id || t.toAccountId === id);
      const acc = state.accounts.find((a) => a.id === id);
      if (!acc) return;

      // keep history consistent: accounts with transactions are archived instead of deleted
      if (used) acc.archived = true;
      else state.accounts.splice(state.accounts.indexOf(acc), 1);

      if (state.defaultExpenseAccountId === id) state.defaultExpenseAccountId = undefined;
      if (state.defaultIncomeAccountId === id) state.defaultIncomeAccountId = undefined;
    },

    setDefaultAccount: (kind: 'expense' | 'income', id?: string) => {
      if (kind === 'expense') state.defaultExpenseAccountId = id;
      else state.defaultIncomeAccountId = id;
    },

    // transactions
    addTransaction: (tx: NewTransaction) => {
      const full: Transaction = { ...tx, id: uuid() };
      state.transactions.push(full);
      applyToBudget(full, 1);
      return full;
    },

    removeTransaction: (id: string) => {
      const index = state.transactions.findIndex((t) => t.id === id);
      if (index === -1) return;
      const [tx] = state.transactions.splice(index, 1);
      applyToBudget(tx, -1);
    },

    transactionsForCell: (budgetId: string, year: number, month: number) =>
      state.transactions.filter((t) => {
        if (t.budgetId !== budgetId) return false;
        const d = parseDate(t.date);
        return d.year === year && d.month === month;
      }),

    // bills
    saveBill: (bill: Omit<Bill, 'id'> & { id?: string }) => {
      const existing = bill.id ? state.bills.find((b) => b.id === bill.id) : undefined;
      if (existing) Object.assign(existing, bill);
      else state.bills.push({ ...bill, id: uuid() });
    },

    removeBill: (id: string) => {
      const index = state.bills.findIndex((b) => b.id === id);
      if (index !== -1) state.bills.splice(index, 1);
    },

    // goals
    saveGoal: (goal: Omit<Goal, 'id'> & { id?: string }) => {
      const existing = goal.id ? state.goals.find((g) => g.id === goal.id) : undefined;
      if (existing) Object.assign(existing, goal);
      else state.goals.push({ ...goal, id: uuid() });
    },

    contributeToGoal: (id: string, amount: number) => {
      const goal = state.goals.find((g) => g.id === id);
      if (goal) goal.saved = Math.max(0, Math.round((goal.saved + amount) * 100) / 100);
    },

    removeGoal: (id: string) => {
      const index = state.goals.findIndex((g) => g.id === id);
      if (index !== -1) state.goals.splice(index, 1);
    },

    // targets
    setTargets: (targets: { monthlyIncomeTarget?: number; monthlySavingsTarget?: number }) => {
      if (targets.monthlyIncomeTarget !== undefined) state.monthlyIncomeTarget = targets.monthlyIncomeTarget;
      if (targets.monthlySavingsTarget !== undefined) state.monthlySavingsTarget = targets.monthlySavingsTarget;
    }
  };
});
