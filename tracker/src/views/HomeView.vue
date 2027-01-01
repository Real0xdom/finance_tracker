<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import Icon from '../components/Icon.vue';
import TopBar from '../components/TopBar.vue';
import { summarize } from '../lib/analytics';
import { currentMonth, dayLabel, money, monthLabel } from '../lib/format';
import {
  accountBalances,
  accountById,
  activeAccounts,
  categoryById,
  livePortfolio,
  loadMonth,
  outstandingBorrowings,
  outstandingLendings,
  store,
  txOf
} from '../lib/store';
import { upcomingBills } from '../lib/wallet';

const router = useRouter();
const ym = currentMonth();

onMounted(() => loadMonth(ym));

const s = computed(() => summarize(ym));

const outstanding = computed(() =>
  outstandingLendings.value.reduce((total, l) => total + Math.max(0, l.tx.amount - l.repaid), 0)
);

const borrowed = computed(() =>
  outstandingBorrowings.value.reduce((total, l) => total + Math.max(0, l.tx.amount - l.repaid), 0)
);

/** The most recent entries, so the home screen shows today's activity. */
const recent = computed(() => txOf(ym).slice(0, 6));

const greeting = computed(() => {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
});

const totalBankBalance = computed(() =>
  activeAccounts.value
    .filter((a) => a.type !== 'credit_card')
    .reduce((sum, a) => sum + (accountBalances.value[a.id] ?? 0), 0)
);

const cardOwed = computed(() =>
  activeAccounts.value
    .filter((a) => a.type === 'credit_card')
    .reduce((sum, a) => sum + (accountBalances.value[a.id] ?? 0), 0)
);

const daysLeft = computed(() => {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() - now.getDate() + 1;
});

/**
 * The three monthly targets, each measured against the right thing:
 *   income target    <- money received (income only; withdrawals and repayments are not income)
 *   spending budget  <- expenses only (investing / saving / lending are not spending)
 *   savings target   <- investments + transfers into emergency-fund / savings accounts
 */
const targets = computed(() => {
  const list: {
    key: string;
    label: string;
    value: number;
    target: number;
    pct: number;
    note: string;
    color: string;
    bad?: boolean;
  }[] = [];

  const income = store.settings.monthly_income_target;
  if (income) {
    const left = Math.max(0, income - s.value.income);
    list.push({
      key: 'income',
      label: 'Income',
      value: s.value.income,
      target: income,
      pct: Math.min(100, (s.value.income / income) * 100),
      note: left ? `${money(left)} to go` : 'Target reached',
      color: 'var(--income)'
    });
  }

  const budget = store.settings.monthly_budget;
  if (budget) {
    const left = budget - s.value.expense;
    list.push({
      key: 'budget',
      label: 'Spending budget',
      value: s.value.expense,
      target: budget,
      pct: Math.min(100, (s.value.expense / budget) * 100),
      note: left >= 0 ? `${money(left / daysLeft.value)}/day for ${daysLeft.value} days` : `${money(-left)} over budget`,
      color: left >= 0 ? 'var(--expense)' : '#d6423f',
      bad: left < 0
    });
  }

  const savings = store.settings.monthly_savings_target;
  if (savings) {
    const left = Math.max(0, savings - s.value.saved);
    list.push({
      key: 'savings',
      label: 'Saved / invested',
      value: s.value.saved,
      target: savings,
      pct: Math.min(100, (s.value.saved / savings) * 100),
      note: left ? `${money(left)} to go` : 'Target reached',
      color: 'var(--invest)'
    });
  }

  return list;
});

const nextBill = computed(() => upcomingBills(store.bills, 14)[0] ?? null);

const sign = (kind: string) =>
  kind === 'income' || kind === 'repayment' || kind === 'withdrawal' || kind === 'borrowing'
    ? '+'
    : kind === 'transfer'
      ? ''
      : '−';

const tint = (kind: string) =>
  kind === 'income' || kind === 'repayment' || kind === 'withdrawal'
    ? 't-income'
    : kind === 'investment'
      ? 't-invest'
      : kind === 'lending' || kind === 'borrowing' || kind === 'borrow_repayment'
        ? 't-lend'
        : kind === 'transfer'
          ? 't-accent'
          : 't-expense';

const initial = (name?: string) => (name ?? '?').trim().charAt(0) || '?';
</script>

<template>
  <div class="screen">
    <TopBar :title="greeting" :subtitle="monthLabel(ym)">
      <span class="pill">{{ s.count }} entries</span>
    </TopBar>

    <!-- hero: the real money you hold across your accounts -->
    <section class="hero" style="cursor: pointer" @click="router.push('/wallet')">
      <template v-if="activeAccounts.length">
        <div class="k">Money in your accounts</div>
        <div class="big">{{ money(totalBankBalance) }}</div>
      </template>
      <template v-else>
        <div class="k">Left after spending in {{ monthLabel(ym) }}</div>
        <div class="big">{{ money(s.net) }}</div>
      </template>

      <div class="split">
        <div>
          <div class="k">Income</div>
          <div class="v">{{ money(s.income) }}</div>
        </div>
        <div>
          <div class="k">Spent</div>
          <div class="v">{{ money(s.expense) }}</div>
        </div>
      </div>

      <div
        class="row"
        style="position: relative; z-index: 1; justify-content: space-between; margin-top: 10px; flex-wrap: wrap"
      >
        <span class="k">{{ money(s.saved) }} saved / invested this month</span>
        <span v-if="cardOwed" class="k">Card owed {{ money(cardOwed) }}</span>
        <span v-else class="k">Tap for accounts ›</span>
      </div>
    </section>

    <!-- monthly targets -->
    <div v-if="targets.length" class="panel" style="margin-top: 12px">
      <div v-for="t in targets" :key="t.key" class="target">
        <div class="row" style="justify-content: space-between">
          <strong style="font-size: 13px">{{ t.label }}</strong>
          <span class="tiny" :class="t.bad ? 'c-expense' : 'muted'">{{ t.note }}</span>
        </div>
        <div class="meter" :style="{ '--tint': t.color }"><i :style="{ width: `${t.pct}%` }"></i></div>
        <div class="tiny muted">{{ money(t.value) }} of {{ money(t.target) }}</div>
      </div>
    </div>

    <!-- quick actions -->
    <div class="actions">
      <RouterLink to="/spend" class="action t-expense">
        <span class="ring"><Icon name="spend" /></span>
        Spend
      </RouterLink>
      <RouterLink to="/income" class="action t-income">
        <span class="ring"><Icon name="income" /></span>
        Income
      </RouterLink>
      <RouterLink to="/investment" class="action t-invest">
        <span class="ring"><Icon name="invest" /></span>
        Invest
      </RouterLink>
      <RouterLink to="/lending" class="action t-lend">
        <span class="ring"><Icon name="lend" /></span>
        Lend
      </RouterLink>
    </div>

    <div v-if="nextBill" class="panel row" style="cursor: pointer" @click="router.push('/wallet')">
      <span class="avatar t-expense"><Icon name="calendar" :size="18" /></span>
      <div style="flex: 1; min-width: 0">
        <div style="font-weight: 650">{{ nextBill.bill.name }}</div>
        <div class="muted tiny">
          {{ nextBill.daysLeft === 0 ? 'Due today' : `Due in ${nextBill.daysLeft} days` }} · {{ nextBill.date }}
        </div>
      </div>
      <strong class="c-expense">{{ money(nextBill.bill.amount) }}</strong>
    </div>

    <div class="section-title">This month</div>

    <div class="cards">
      <button class="card t-expense" @click="router.push('/analysis')">
        <span class="label">Per day</span>
        <span class="value">{{ money(s.perDay) }}</span>
        <span class="sub">Top: {{ s.topCategory?.name ?? '—' }}</span>
      </button>

      <button class="card t-lend" @click="router.push('/lending')">
        <span class="label">{{ !outstanding && borrowed ? 'You owe' : 'Owed to you' }}</span>
        <span class="value">{{ money(!outstanding && borrowed ? borrowed : outstanding) }}</span>
        <span class="sub">
          {{ borrowed && outstanding ? `You owe ${money(borrowed)}` : 'Not counted as spend' }}
        </span>
      </button>

      <button class="card t-invest" @click="router.push('/investment')">
        <span class="label">{{ livePortfolio.hasLiveValues ? 'Portfolio value' : 'Total invested' }}</span>
        <span class="value">{{ money(livePortfolio.totalCurrentValue) }}</span>
        <span class="sub">
          <template v-if="livePortfolio.hasLiveValues">
            <span :class="livePortfolio.totalPnl >= 0 ? 'c-income' : 'c-expense'">
              {{ livePortfolio.totalPnl >= 0 ? '+' : '' }}{{ money(livePortfolio.totalPnl) }}
              ({{ livePortfolio.totalPnl >= 0 ? '+' : '' }}{{ livePortfolio.totalPnlPct.toFixed(1) }}%)
            </span>
          </template>
          <template v-else>
            {{ s.investment ? `+${money(s.investment)} this month` : 'All-time, still yours' }}
          </template>
        </span>
      </button>

      <button class="card t-income" @click="router.push('/wallet')">
        <span class="label">Wallet</span>
        <span class="value">{{ money(totalBankBalance) }}</span>
        <span class="sub">
          {{ cardOwed ? `Card owed ${money(cardOwed)}` : `${activeAccounts.length} accounts · tap to update` }}
        </span>
      </button>
    </div>

    <div class="section-title">
      Recent
      <button v-if="recent.length" class="link" @click="router.push('/analysis')">See analysis</button>
    </div>

    <div v-if="!recent.length" class="panel empty">
      <div class="empty-ico"><Icon name="spend" /></div>
      Nothing yet this month.<br />
      Tap <strong>＋</strong> below to add your first entry.
    </div>

    <div v-else class="panel list">
      <div v-for="t in recent" :key="t.id" class="item" :class="tint(t.kind)">
        <span class="avatar">{{ initial(categoryById(t.category_id)?.name ?? t.note) }}</span>
        <div class="body">
          <div class="title">{{ t.note || categoryById(t.category_id)?.name || 'Entry' }}</div>
          <div class="meta">
            {{ categoryById(t.category_id)?.name ?? (t.kind === 'transfer' ? 'Transfer' : 'Uncategorised')
            }}<template v-if="accountById(t.account_id)"> · {{ accountById(t.account_id)?.name }}</template> ·
            {{ dayLabel(t.occurred_on) }}
          </div>
        </div>
        <div class="amt" :style="{ color: 'var(--tint)' }">
          {{ sign(t.kind) }}{{ money(t.kind === 'withdrawal' ? t.amount - (t.fee ?? 0) : t.amount) }}
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.target + .target {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--line);
}

.target .meter {
  margin: 6px 0 4px;
}
</style>
