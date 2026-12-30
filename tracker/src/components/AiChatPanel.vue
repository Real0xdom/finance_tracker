<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { chatWithFinance } from '../lib/gemini';
import { renderMarkdown } from '../lib/markdown';
import { store } from '../lib/store';
import type { ChatMessage } from '../lib/types';
import Icon from './Icon.vue';

const STORAGE_KEY = 'ft-ai-chat';

const loadSaved = (): ChatMessage[] => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as ChatMessage[]) : [];
  } catch {
    return [];
  }
};

const messages = ref<ChatMessage[]>(loadSaved());
const input = ref('');
const loading = ref(false);
const error = ref('');
const scroller = ref<HTMLDivElement>();

const hasKey = computed(() => Boolean(store.settings.gemini_api_key?.trim()));

const suggestions = [
  'Where did most of my money go this month?',
  'Am I on track for my monthly income target?',
  'Which bills or credit cards are due soon?',
  'How are my savings goals doing?'
];

watch(
  messages,
  (val) => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(val.slice(-30)));
    } catch {
      /* ignore storage quota */
    }
  },
  { deep: true }
);

const scrollDown = async () => {
  await nextTick();
  scroller.value?.scrollTo({ top: scroller.value.scrollHeight, behavior: 'smooth' });
};

const clear = () => {
  messages.value = [];
  error.value = '';
};

const ask = async (question: string) => {
  const text = question.trim();
  if (!text || loading.value) return;

  error.value = '';
  input.value = '';
  messages.value.push({ role: 'user', content: text });
  loading.value = true;
  await scrollDown();

  const res = await chatWithFinance(messages.value);
  loading.value = false;

  if (res.error) {
    error.value = res.error;
  } else if (res.reply) {
    messages.value.push({ role: 'assistant', content: res.reply });
  }

  await scrollDown();
};
</script>

<template>
  <div class="chat-wrap">
    <!-- Missing key state -->
    <div v-if="!hasKey" class="panel empty" style="margin-top: 8px">
      <div class="empty-ico t-accent"><Icon name="sparkle" /></div>
      <strong>Set up AI Chat</strong>
      <p class="tiny muted" style="margin: 6px 0 14px">
        Add your free Google Gemini API key in Settings to ask questions about your spending, banks, bills, goals, and
        income targets.
      </p>
      <RouterLink to="/settings" class="btn primary sm">Open Settings</RouterLink>
    </div>

    <template v-else>
      <div ref="scroller" class="chat-messages">
        <!-- Welcome state -->
        <div v-if="!messages.length" class="chat-welcome">
          <div class="welcome-ico"><Icon name="sparkle" :size="26" /></div>
          <h2>Ask anything about your money</h2>
          <p class="muted tiny">
            Sees your expenses, income, banks (Kotak, Axis, cards), upcoming bills, goals, and targets.
          </p>
          <div class="suggestions">
            <button v-for="s in suggestions" :key="s" type="button" class="suggestion" @click="ask(s)">
              {{ s }}
            </button>
          </div>
        </div>

        <!-- Chat bubbles -->
        <div v-for="(msg, idx) in messages" :key="idx" class="bubble" :class="msg.role">
          <!-- eslint-disable-next-line vue/no-v-html -->
          <div v-if="msg.role === 'assistant'" class="md" v-html="renderMarkdown(msg.content)" />
          <div v-else>{{ msg.content }}</div>
        </div>

        <div v-if="loading" class="bubble assistant typing">
          <span></span><span></span><span></span>
        </div>

        <p v-if="error" class="tiny c-expense" style="text-align: center; margin: 4px 0">{{ error }}</p>
      </div>

      <!-- Composer -->
      <form class="composer" @submit.prevent="ask(input)">
        <button
          v-if="messages.length"
          type="button"
          class="clear-btn"
          aria-label="Clear chat"
          :disabled="loading"
          @click="clear"
        >
          <Icon name="trash" :size="18" />
        </button>
        <input
          v-model="input"
          class="input composer-input"
          placeholder="Ask about your finances…"
          enterkeyhint="send"
          autocomplete="off"
        />
        <button type="submit" class="send-btn" aria-label="Send" :disabled="!input.trim() || loading">
          <Icon name="send" :size="18" />
        </button>
      </form>
    </template>
  </div>
</template>

<style scoped>
.chat-wrap {
  display: flex;
  flex-direction: column;
  min-height: calc(100vh - 210px);
}

.chat-messages {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 6px 0 84px;
}

.chat-welcome {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  padding: 18px 6px 8px;
}

.welcome-ico {
  display: grid;
  place-items: center;
  width: 52px;
  height: 52px;
  margin-bottom: 10px;
  border-radius: 16px;
  background: var(--invest-soft);
  color: var(--invest);
}

.chat-welcome h2 {
  margin: 0 0 6px;
  font-size: 18px;
  font-weight: 700;
}

.chat-welcome p {
  margin: 0 0 16px;
  max-width: 320px;
}

.suggestions {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
}

.suggestion {
  padding: 12px 14px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--surface);
  box-shadow: var(--shadow);
  font-size: 14px;
  text-align: left;
  cursor: pointer;
}

.suggestion:active {
  background: var(--surface-2);
}

.bubble {
  max-width: 88%;
  padding: 11px 14px;
  border-radius: 18px;
  font-size: 14.5px;
  line-height: 1.48;
  word-wrap: break-word;
}

.bubble.user {
  align-self: flex-end;
  background: var(--accent);
  color: #fff;
  border-bottom-right-radius: 6px;
  white-space: pre-wrap;
}

.bubble.assistant {
  align-self: flex-start;
  background: var(--surface);
  border: 1px solid var(--line);
  border-bottom-left-radius: 6px;
  box-shadow: var(--shadow);
}

.md :deep(p) {
  margin: 0 0 8px;
}

.md :deep(p:last-child) {
  margin-bottom: 0;
}

.md :deep(ul),
.md :deep(ol) {
  margin: 4px 0 8px;
  padding-left: 18px;
}

.md :deep(li) {
  margin-bottom: 3px;
}

.md :deep(table) {
  width: 100%;
  border-collapse: collapse;
  margin: 6px 0;
  font-size: 13px;
  display: block;
  overflow-x: auto;
}

.md :deep(th),
.md :deep(td) {
  padding: 5px 8px;
  border: 1px solid var(--line);
  text-align: left;
  white-space: nowrap;
}

.md :deep(th) {
  background: var(--surface-2);
  font-weight: 700;
}

.typing {
  display: flex;
  gap: 5px;
  padding: 14px 16px;
}

.typing span {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--muted);
  animation: pulse 1.2s infinite ease-in-out;
}

.typing span:nth-child(2) {
  animation-delay: 0.2s;
}

.typing span:nth-child(3) {
  animation-delay: 0.4s;
}

@keyframes pulse {
  0%,
  80%,
  100% {
    opacity: 0.25;
  }
  40% {
    opacity: 1;
  }
}

.composer {
  position: fixed;
  right: 0;
  bottom: calc(var(--safe-bottom) + var(--tabbar-h) + 8px);
  left: 0;
  z-index: 25;
  display: flex;
  align-items: center;
  gap: 8px;
  max-width: 640px;
  margin: 0 auto;
  padding: 6px 14px;
}

.composer-input {
  flex: 1;
  min-width: 0;
  background: var(--surface);
  box-shadow: var(--shadow);
  border-radius: 999px;
  padding: 0 16px;
}

.send-btn,
.clear-btn {
  display: grid;
  place-items: center;
  flex: none;
  width: 46px;
  height: 46px;
  border: 0;
  border-radius: 50%;
  cursor: pointer;
}

.send-btn {
  background: var(--accent);
  color: #fff;
  box-shadow: var(--shadow);
}

.send-btn:disabled {
  opacity: 0.4;
}

.clear-btn {
  background: var(--surface);
  border: 1px solid var(--line);
  color: var(--muted);
}
</style>
