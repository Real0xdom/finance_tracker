<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import DeleteButton from '../components/DeleteButton.vue';
import Icon from '../components/Icon.vue';
import PaymentPicker from '../components/PaymentPicker.vue';
import TopBar from '../components/TopBar.vue';
import { currentMonth, money, monthLabel } from '../lib/format';
import { verifyKey } from '../lib/gemini';
import { setThemePref, themePref } from '../lib/theme';
import type { ThemePref } from '../lib/theme';
import {
  addCategory,
  applyRecurring,
  categoriesOf,
  categoryById,
  createApiToken,
  deleteApiToken,
  deleteCategory,
  deleteRecurring,
  listApiTokens,
  preferredAccountId,
  saveRecurring,
  saveSettings,
  signOut,
  store
} from '../lib/store';
import type { ApiToken, CategoryKind } from '../lib/types';

const router = useRouter();
const toast = ref('');

// gemini
const key = ref(store.settings.gemini_api_key ?? '');
const checking = ref(false);
const keyNote = ref('');

// budget & income target
const budget = ref(store.settings.monthly_budget ? String(store.settings.monthly_budget) : '');
const incomeTarget = ref(store.settings.monthly_income_target ? String(store.settings.monthly_income_target) : '');
const savingsTarget = ref(store.settings.monthly_savings_target ? String(store.settings.monthly_savings_target) : '');
const recAccountId = ref<string | null>(preferredAccountId('expense'));

// MCP / ChatGPT tokens
const mcpBaseUrl = ref(store.settings.mcp_base_url ?? '');
const tokenName = ref('ChatGPT');
const tokens = ref<ApiToken[]>([]);
const newToken = ref('');
const tokenError = ref('');
const creatingToken = ref(false);

const effectiveBase = computed(() => {
  const custom = mcpBaseUrl.value.trim().replace(/\/$/, '');
  if (custom) return custom;
  if (location.protocol.startsWith('http') && !/localhost|127\.0\.0\.1/.test(location.hostname)) {
    return location.origin;
  }
  return 'https://YOUR-VERCEL-APP.vercel.app';
});

const mcpEndpoint = computed(() => `${effectiveBase.value}/api/mcp`);
const connectorUrl = computed(() => (newToken.value ? `${mcpEndpoint.value}?token=${newToken.value}` : ''));

const loadTokens = async () => {
  const res = await listApiTokens();
  if (res.error) tokenError.value = 'Run tracker/supabase/schema_v2.sql in Supabase to enable MCP tokens.';
  else {
    tokenError.value = '';
    tokens.value = res.data ?? [];
  }
};

onMounted(() => {
  if (store.schemaV2Ready) void loadTokens();
});

const generateToken = async () => {
  if (!tokenName.value.trim()) return;
  creatingToken.value = true;
  tokenError.value = '';
  const res = await createApiToken(tokenName.value.trim());
  creatingToken.value = false;
  if (res.error) tokenError.value = res.error;
  else if (res.token) {
    newToken.value = res.token;
    await loadTokens();
    flash('Token generated');
  }
};

const revokeToken = async (id: string) => {
  const res = await deleteApiToken(id);
  if (res.error) tokenError.value = res.error;
  else {
    await loadTokens();
    flash('Token revoked');
  }
};

const copyText = async (text: string) => {
  try {
    await navigator.clipboard.writeText(text);
    flash('Copied to clipboard');
  } catch {
    flash('Copy failed — select and copy manually');
  }
};

const saveMcpUrl = async () => {
  await saveSettings({ mcp_base_url: mcpBaseUrl.value.trim() || null });
  flash('MCP URL saved');
};

// categories
const catKind = ref<CategoryKind>('expense');
const catName = ref('');

// recurring (the general editor — covers the every-3-months trip)
const showRec = ref(false);
const recLabel = ref('');
const recAmount = ref('');
const recEvery = ref('1');
const recDay = ref('1');
const recKind = ref<'expense' | 'income' | 'investment'>('expense');
const recCategory = ref<string | null>(null);

const flash = (m: string) => {
  toast.value = m;
  setTimeout(() => (toast.value = ''), 1800);
};

const saveKey = async () => {
  checking.value = true;
  keyNote.value = '';

  const trimmed = key.value.trim();
  const problem = trimmed ? await verifyKey(trimmed) : null;

  checking.value = false;

  if (problem) {
    keyNote.value = problem;
    return;
  }

  await saveSettings({ gemini_api_key: trimmed || null });
  keyNote.value = trimmed ? 'Key verified and saved.' : 'Key removed — using built-in analysis.';
};

const saveBudget = async () => {
  const bVal = Number(budget.value);
  const iVal = Number(incomeTarget.value);
  const sVal = Number(savingsTarget.value);
  await saveSettings({
    monthly_budget: Number.isFinite(bVal) && bVal > 0 ? bVal : null,
    monthly_income_target: Number.isFinite(iVal) && iVal > 0 ? iVal : null,
    monthly_savings_target: Number.isFinite(sVal) && sVal > 0 ? sVal : null
  });
  flash('Targets saved');
};

const addCat = async () => {
  if (!catName.value.trim()) return;
  await addCategory(catName.value, catKind.value);
  catName.value = '';
  flash('Category added');
};

const recCategories = computed(() =>
  categoriesOf(recKind.value === 'income' ? 'income' : recKind.value === 'investment' ? 'investment' : 'expense')
);

const saveRec = async () => {
  const value = Number(recAmount.value);
  if (!recLabel.value.trim() || !Number.isFinite(value) || value <= 0) return;

  await saveRecurring({
    label: recLabel.value.trim(),
    kind: recKind.value,
    category_id: recCategory.value,
    account_id: recAccountId.value,
    amount: value,
    every_n_months: Math.min(12, Math.max(1, Number(recEvery.value) || 1)),
    day_of_month: Math.min(28, Math.max(1, Number(recDay.value) || 1)),
    anchor_month: `${currentMonth()}-01`,
    active: true
  });

  recLabel.value = '';
  recAmount.value = '';
  showRec.value = false;
  flash('Recurring item saved');
};

const postAll = async () => {
  const n = await applyRecurring(currentMonth());
  flash(n ? `Posted ${n} item${n > 1 ? 's' : ''}` : 'Already up to date');
};

const cadence = (n: number) => (n === 1 ? 'every month' : `every ${n} months`);

const leave = async () => {
  await signOut();
  await router.replace('/login');
};

const kinds: CategoryKind[] = ['expense', 'income', 'investment', 'lending'];
</script>

<template>
  <div class="screen">
    <TopBar title="Settings" :subtitle="store.email" />

    <!-- appearance -->
    <div class="section-title">Appearance</div>

    <div class="panel">
      <div class="chips">
        <button
          v-for="opt in (['system', 'light', 'dark'] as ThemePref[])"
          :key="opt"
          class="chip"
          :class="{ on: themePref === opt }"
          @click="setThemePref(opt)"
        >
          {{ opt === 'system' ? 'Match device' : opt === 'light' ? 'Light' : 'Dark' }}
        </button>
      </div>
    </div>

    <!-- Gemini -->
    <div class="section-title">AI analysis</div>

    <div class="panel">
      <label class="field">
        <span>Google Gemini API key</span>
        <input
          v-model="key"
          class="input"
          type="password"
          placeholder="AIza… or AQ.…"
          autocapitalize="none"
          autocomplete="off"
          spellcheck="false"
        />
      </label>

      <button class="btn primary block" :disabled="checking" @click="saveKey">
        {{ checking ? 'Verifying…' : 'Verify and save' }}
      </button>

      <p v-if="keyNote" class="tiny" style="margin: 10px 0 0" :style="{ color: keyNote.includes('saved') || keyNote.includes('removed') ? 'var(--income)' : 'var(--expense)' }">
        {{ keyNote }}
      </p>

      <p class="muted tiny" style="margin: 10px 0 0">
        Without a key the analysis tab uses the built-in rules. The key is stored on your own
        Supabase row and only ever sent to Google.
      </p>
    </div>

    <!-- targets -->
    <div class="section-title">Monthly targets</div>

    <div class="panel">
      <div class="grid2">
        <label class="field">
          <span>Income target</span>
          <input v-model="incomeTarget" class="input" inputmode="decimal" placeholder="e.g. 100000" />
        </label>
        <label class="field">
          <span>Spending budget</span>
          <input v-model="budget" class="input" inputmode="decimal" placeholder="e.g. 40000" />
        </label>
      </div>
      <label v-if="store.schemaV3Ready" class="field">
        <span>Savings / investing target (per month)</span>
        <input v-model="savingsTarget" class="input" inputmode="decimal" placeholder="e.g. 20000" />
      </label>
      <button class="btn primary block" @click="saveBudget">Save targets</button>
      <p class="muted tiny" style="margin: 10px 0 0">
        Income target counts income only. The spending budget counts spending only. Investments and transfers into
        emergency-fund / savings accounts count toward the savings target.
      </p>
    </div>

    <!-- ChatGPT / MCP connection -->
    <div class="section-title">Connect ChatGPT / MCP</div>

    <div class="panel">
      <p class="muted tiny" style="margin: 0 0 12px">
        Give ChatGPT, Claude, or any MCP client read-only access to all your phone app data (expenses, banks, bills,
        goals, and targets).
      </p>

      <label class="field">
        <span>Your deployed Vercel URL</span>
        <div class="row">
          <input v-model="mcpBaseUrl" class="input" placeholder="https://your-app.vercel.app" autocapitalize="none" />
          <button class="btn sm" @click="saveMcpUrl">Save</button>
        </div>
      </label>

      <label class="field">
        <span>New access token</span>
        <div class="row">
          <input v-model="tokenName" class="input" placeholder="e.g. ChatGPT" />
          <button class="btn sm primary" :disabled="creatingToken || !tokenName.trim()" @click="generateToken">
            <Icon name="plug" :size="15" /> Generate
          </button>
        </div>
      </label>

      <div v-if="newToken" class="token-box">
        <div class="tiny" style="font-weight: 700; color: var(--income)">Copy now — shown only once:</div>
        <div class="row" style="margin-top: 6px">
          <code class="token-code">{{ connectorUrl }}</code>
          <button class="btn sm" aria-label="Copy URL" @click="copyText(connectorUrl)">
            <Icon name="copy" :size="15" />
          </button>
        </div>
        <div class="tiny muted" style="margin-top: 8px">Bearer token (for Claude / Cursor):</div>
        <div class="row" style="margin-top: 4px">
          <code class="token-code">{{ newToken }}</code>
          <button class="btn sm" aria-label="Copy token" @click="copyText(newToken)">
            <Icon name="copy" :size="15" />
          </button>
        </div>
      </div>

      <p v-if="tokenError" class="tiny c-expense" style="margin: 8px 0 0">{{ tokenError }}</p>

      <div v-if="tokens.length" class="list" style="margin-top: 10px">
        <div v-for="tok in tokens" :key="tok.id" class="item">
          <div class="body">
            <div class="title">{{ tok.name }}</div>
            <div class="meta">
              Created {{ tok.created_at.slice(0, 10) }} ·
              {{ tok.last_used_at ? `last used ${tok.last_used_at.slice(0, 10)}` : 'never used' }}
            </div>
          </div>
          <DeleteButton label="Revoke token" @confirm="revokeToken(tok.id)" />
        </div>
      </div>

      <details class="mcp-help">
        <summary>How to connect ChatGPT</summary>
        <ol class="tiny muted">
          <li>Deploy this repo to Vercel (with <code>OCULAR_SUPABASE_URL</code> &amp; <code>OCULAR_SUPABASE_ANON_KEY</code> env vars) and paste your Vercel URL above.</li>
          <li>In ChatGPT: <strong>Settings → Apps &amp; Connectors → Advanced</strong> → enable <strong>Developer mode</strong>.</li>
          <li>Click <strong>Create</strong>, paste the connector URL (with <code>?token=…</code>) as MCP Server URL, and pick <strong>No authentication</strong>.</li>
          <li>Enable the connector in a chat and ask anything about your spending, banks, bills, or goals.</li>
        </ol>
      </details>
    </div>

    <!-- recurring -->
    <div class="section-title">Recurring items</div>

    <div class="panel">
      <p class="muted tiny" style="margin: 0 0 12px">
        Anything on a fixed schedule — rent, SIPs, salary, or the trip you make every third month.
        Post them into {{ monthLabel(currentMonth()) }} with one tap.
      </p>

      <div v-if="store.recurring.length" class="list">
        <div v-for="r in store.recurring" :key="r.id" class="item">
          <div class="body">
            <div class="title">{{ r.label }}</div>
            <div class="meta">
              {{ r.kind }} · {{ categoryById(r.category_id)?.name ?? 'Uncategorised' }} ·
              {{ cadence(r.every_n_months) }}, day {{ r.day_of_month }}
            </div>
          </div>
          <div class="amt">{{ money(r.amount) }}</div>
          <DeleteButton label="Delete recurring item" @confirm="deleteRecurring(r.id)" />
        </div>
      </div>

      <div class="row" style="margin-top: 12px">
        <button class="btn sm" @click="showRec = !showRec">{{ showRec ? 'Cancel' : '＋ Add' }}</button>
        <button v-if="store.recurring.length" class="btn sm primary" @click="postAll">Post due items</button>
      </div>

      <div v-if="showRec" style="margin-top: 14px">
        <label class="field">
          <span>Name</span>
          <input v-model="recLabel" class="input" placeholder="Trip to Dehradun" />
        </label>

        <label class="field">
          <span>Type</span>
          <select v-model="recKind" class="input">
            <option value="expense">Expense</option>
            <option value="income">Income</option>
            <option value="investment">Investment</option>
          </select>
        </label>

        <label class="field">
          <span>Category</span>
          <select v-model="recCategory" class="input">
            <option :value="null">— none —</option>
            <option v-for="c in recCategories" :key="c.id" :value="c.id">{{ c.name }}</option>
          </select>
        </label>

        <div class="grid2">
          <label class="field">
            <span>Amount</span>
            <input v-model="recAmount" class="input" inputmode="decimal" placeholder="0" />
          </label>
          <label class="field">
            <span>Every N months</span>
            <input v-model="recEvery" class="input" inputmode="numeric" />
          </label>
        </div>

        <label class="field">
          <span>Day of month</span>
          <input v-model="recDay" class="input" inputmode="numeric" />
        </label>

        <PaymentPicker v-if="store.schemaV3Ready" v-model="recAccountId" label="Paid from / received into" allow-none />

        <button class="btn primary block" @click="saveRec">Save recurring item</button>
      </div>
    </div>

    <!-- categories -->
    <div class="section-title">Categories</div>

    <div class="panel">
      <div class="row" style="margin-bottom: 12px">
        <select v-model="catKind" class="input" style="max-width: 130px; text-transform: capitalize">
          <option v-for="k in kinds" :key="k" :value="k">{{ k }}</option>
        </select>
        <input v-model="catName" class="input" placeholder="New category" />
        <button class="btn sm" :disabled="!catName.trim()" @click="addCat">Add</button>
      </div>

      <div class="list">
        <div v-for="c in categoriesOf(catKind)" :key="c.id" class="item">
          <div class="body">
            <div class="title">{{ c.name }}</div>
          </div>
          <button class="btn sm" @click="deleteCategory(c.id)">Archive</button>
        </div>
      </div>
    </div>

    <!-- account -->
    <div class="section-title">Account</div>

    <div class="panel">
      <p class="muted tiny" style="margin: 0 0 12px">Signed in as {{ store.email }}</p>
      <button class="btn danger block" @click="leave">Sign out</button>
    </div>

    <div v-if="toast" class="toast">{{ toast }}</div>
  </div>
</template>

<style scoped>
.token-box {
  margin-top: 10px;
  padding: 10px 12px;
  border-radius: 12px;
  background: var(--income-soft);
}

.token-code {
  flex: 1;
  min-width: 0;
  padding: 6px 8px;
  border-radius: 8px;
  background: var(--surface);
  font-size: 12px;
  word-break: break-all;
}

.mcp-help {
  margin-top: 12px;
  font-size: 13px;
}

.mcp-help summary {
  cursor: pointer;
  font-weight: 650;
  color: var(--accent);
}

.mcp-help ol {
  margin: 8px 0 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 5px;
}
</style>
