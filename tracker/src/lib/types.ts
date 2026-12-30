export type Kind = 'expense' | 'income' | 'investment' | 'lending' | 'repayment' | 'transfer';
export type CategoryKind = 'expense' | 'income' | 'investment' | 'lending';

export type AccountType = 'cash' | 'bank' | 'credit_card';
export type AccountPurpose = 'daily_spending' | 'emergency_fund' | 'savings' | 'salary' | 'bills' | 'other';
export type BillKind = 'subscription' | 'credit_card' | 'bill' | 'emi';
export type BillFrequency = 'monthly' | 'yearly';
export type GoalCategory = 'emergency_fund' | 'trip' | 'purchase' | 'investment' | 'other';

export interface Category {
  id: string;
  name: string;
  kind: CategoryKind;
  icon: string;
  sort: number;
  archived: boolean;
}

export interface Account {
  id: string;
  name: string;
  type: AccountType;
  purpose: AccountPurpose;
  /** Balance before tracked transactions (for credit cards: current amount owed). */
  opening_balance: number;
  credit_limit: number | null;
  due_day: number | null;
  is_default_expense: boolean;
  is_default_income: boolean;
  archived: boolean;
  sort: number;
}

export interface Bill {
  id: string;
  name: string;
  kind: BillKind;
  amount: number;
  account_id: string | null;
  frequency: BillFrequency;
  due_day: number;
  due_month: number | null;
  active: boolean;
  note: string;
}

export interface Goal {
  id: string;
  name: string;
  category: GoalCategory;
  target: number;
  saved: number;
  account_id: string | null;
  deadline: string | null; // yyyy-mm-dd
  note: string;
}

export interface ApiToken {
  id: string;
  name: string;
  created_at: string;
  last_used_at: string | null;
}

export interface Tx {
  id: string;
  occurred_on: string; // yyyy-mm-dd
  kind: Kind;
  category_id: string | null;
  account_id?: string | null;
  to_account_id?: string | null;
  note: string;
  qty: number;
  amount: number;
  person: string | null;
  lend_id: string | null;
  imported: boolean;
  created_at: string;
}

export interface Recurring {
  id: string;
  label: string;
  kind: 'expense' | 'income' | 'investment';
  category_id: string | null;
  amount: number;
  every_n_months: number;
  day_of_month: number;
  anchor_month: string;
  active: boolean;
}

export interface Settings {
  currency: string;
  gemini_api_key: string | null;
  monthly_budget: number | null;
  monthly_income_target: number | null;
  mcp_base_url: string | null;
}

/** A previously used category+note pair, ranked so the common ones are one tap away. */
export interface Suggestion {
  categoryId: string;
  categoryName: string;
  kind: Kind;
  note: string;
  lastAmount: number;
  uses: number;
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}
