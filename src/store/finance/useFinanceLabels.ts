import { useI18n } from 'vue-i18n';
import type { AccountPurpose, AccountType, BillFrequency, BillKind, Goal, TransactionKind } from './model';

/** Static translation lookups for finance enums (avoids dynamic i18n keys). */
export const useFinanceLabels = () => {
  const { t } = useI18n();

  const accountType = (v: AccountType) =>
    ({
      cash: t('finance.accountType.cash'),
      bank: t('finance.accountType.bank'),
      credit_card: t('finance.accountType.credit_card')
    })[v];

  const purpose = (v: AccountPurpose) =>
    ({
      daily_spending: t('finance.purpose.daily_spending'),
      savings: t('finance.purpose.savings'),
      emergency_fund: t('finance.purpose.emergency_fund'),
      salary: t('finance.purpose.salary'),
      bills: t('finance.purpose.bills'),
      other: t('finance.purpose.other')
    })[v];

  const billKind = (v: BillKind) =>
    ({
      subscription: t('finance.billKind.subscription'),
      credit_card: t('finance.billKind.credit_card'),
      bill: t('finance.billKind.bill'),
      emi: t('finance.billKind.emi')
    })[v];

  const frequency = (v: BillFrequency) =>
    ({ monthly: t('finance.frequency.monthly'), yearly: t('finance.frequency.yearly') })[v];

  const goalCategory = (v: Goal['category']) =>
    ({
      emergency_fund: t('finance.goalCategory.emergency_fund'),
      trip: t('finance.goalCategory.trip'),
      purchase: t('finance.goalCategory.purchase'),
      investment: t('finance.goalCategory.investment'),
      other: t('finance.goalCategory.other')
    })[v];

  const kind = (v: TransactionKind) =>
    ({ expense: t('finance.kind.expense'), income: t('finance.kind.income'), transfer: t('finance.kind.transfer') })[v];

  /** Joins non-empty parts with a middle dot, for compact meta lines. */
  const meta = (...parts: (string | number | undefined | null | false)[]) =>
    parts.filter((p) => p || p === 0).join(' · ');

  return { accountType, purpose, billKind, frequency, goalCategory, kind, meta };
};
