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
  loadMonth,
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

/** The most recent entries, so the home screen shows today's activity. */
const recent = computed(() => txOf(ym).slice(0, 6));

const greeting = computed(() => {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
});

/** Monthly spending target (Settings → Monthly target), with days left in the month. */
const budget = computed(() => {
  const target = store.settings.monthly_budget;
  if (!target) return null;

  const now = new Date();
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const daysLeft = daysInMonth - now.getDate() + 1;
  const left = target - s.value.expense;

  return {
    target,
    left,
    percent: Math.min(100, (s.value.expense / target) * 100),
    perDayLeft: left > 0 ? left / daysLeft : 0,
    daysLeft
  };
});

const totalBankBalance = computed(() =>
  activeAccounts.value
    .filter((a) => a.type !== 'credit_card')
    .reduce((sum, a) => sum + (accountBalances.value[a.id] ?? 0), 0)
);

const nextBill = computed(() => upcomingBills(store.bills, 14)[0] ?? null);

const incomeGoal = computed(() => {
  const target = store.settings.monthly_income_target;
  if (!target) return null;
  return { target, pct: Math.min(100, (s.value.income / target) * 100) };
});

const sign = (kind: string) => (kind === 'income' || kind === 'repayment' ? '+' : '−');

const tint = (kind: string) =>
  kind === 'income' || kind === 'repayment'
    ? 't-income'
    : kind === 'investment'
      ? 't-invest'
      : kind === 'lending'
        ? 't-lend'
        : 't-expense';

const initial = (name?: string) => (name ?? '?').trim().charAt(0) || '?';
</script>

<template>
  <div class="screen">
    <TopBar :title="greeting" :subtitle="monthLabel(ym)">
      <span class="pill">{{ s.count }} entries</span>
    </TopBar>

    <!-- hero: live bank/cash balance (when accounts exist) + this month's cashflow -->
    <section class="hero" style="cursor: pointer" @click="router.push('/wallet')">
      <template v-if="activeAccounts.length">
        <div class="k">Total bank &amp; cash balance</div>
        <div class="big">{{ money(totalBankBalance) }}</div>
      </template>
      <template v-else>
        <div class="k">{{ monthLabel(ym) }} cashflow (Income − Spent)</div>
        <div class="big">{{ money(s.net) }}</div>
      </template>

      <div class="split">
        <div>
          <div class="k">{{ monthLabel(ym) }} income</div>
          <div class="v">{{ money(s.income) }}</div>
        </div>
        <div>
          <div class="k">{{ monthLabel(ym) }} spent</div>
          <div class="v">{{ money(s.expense) }}</div>
        </div>
      </div>

      <div v-if="activeAccounts.length" class="row" style="position: relative; z-index: 1; justify-content: space-between; margin-top: 10px">
        <span class="k">{{ monthLabel(ym) }} cashflow: {{ money(s.net) }}</span>
        <span class="k">Tap for accounts ›</span>
      </div>

      <div v-if="budget" style="position: relative; z-index: 1; margin-top: 14px">
        <div class="row" style="justify-content: space-between">
          <span class="k">Budget {{ money(budget.target) }}</span>
          <span class="k">
            {{
              budget.left >= 0
                ? `${money(budget.perDayLeft)}/day for ${budget.daysLeft} days`
                : `${money(-budget.left)} over`
            }}
          </span>
        </div>
        <div class="meter"><i :style="{ width: `${budget.percent}%` }"></i></div>
      </div>
    </section>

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

      <div v-if="nextBill" class="panel row" style="margin-top: 12px; cursor: pointer" @click="router.push('/wallet')">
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
        <span class="label">Owed to you</span>
        <span class="value">{{ money(outstanding) }}</span>
        <span class="sub">Not counted as spend</span>
      </button>

      <button class="card t-invest" @click="router.push('/investment')">
        <span class="label">Invested</span>
        <span class="value">{{ money(s.investment) }}</span>
        <span class="sub">Still yours</span>
      </button>

      <button class="card t-income" @click="router.push('/income')">
        <span class="label">Income</span>
        <span class="value">{{ money(s.income) }}</span>
        <span class="sub">
          {{ incomeGoal ? `${Math.round(incomeGoal.pct)}% of ${money(incomeGoal.target)}` : 'Tap to add income' }}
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
        <div class="amt" :style="{ color: 'var(--tint)' }">{{ sign(t.kind) }}{{ money(t.amount) }}</div>
      </div>
    </div>
  </div>
</template>
