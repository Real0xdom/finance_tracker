export type Kind =
  | 'expense'
  | 'income'
  | 'investment'
  | 'lending'
  | 'repayment'
  | 'borrowing'
  | 'borrow_repayment'
  | 'transfer'
  | 'withdrawal';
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
  /** Balance as of the day the account was set up (for credit cards: the amount owed then). */
  opening_balance: number;
  credit_limit: number | null;
  due_day: number | null;
  is_default_expense: boolean;
  is_default_income: boolean;
  archived: boolean;
  sort: number;
  /** The balance only reflects entries dated on/after this day, so old history never distorts it. */
  created_at?: string;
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
  /** manually entered starting amount; entries linked to the goal are added on top */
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
  /** goal this entry counts toward (investment / transfer / withdrawal) */
  goal_id?: string | null;
  /** charges on a withdrawal; the receiving account gets amount - fee */
  fee?: number;
  /** market ticker symbol for stocks / ETFs (e.g. TCS.NS, RELIANCE.NS, AAPL) */
  symbol?: string | null;
  /** number of shares / units bought (investment) or sold (withdrawal) */
  units?: number | null;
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
  account_id?: string | null;
  /** optional stock / ETF / mutual fund ticker (e.g. TCS.NS or MF:122639) for SIPs */
  symbol?: string | null;
}

export interface Settings {
  currency: string;
  gemini_api_key: string | null;
  monthly_budget: number | null;
  monthly_income_target: number | null;
  monthly_savings_target: number | null;
  mcp_base_url: string | null;
}

/** A previously used category+note pair, ranked so the common ones are one tap away. */
export interface Suggestion {
  categoryId: string;
  categoryName: string;
  kind: Kind;
  note: string;
  lastAmount: number;
  lastDate: string;
  uses: number;
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}
