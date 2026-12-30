<template>
  <div :class="$style.chat">
    <div ref="scroller" :class="$style.messages">
      <div v-if="!messages.length" :class="$style.welcome">
        <RiSparkling2Line size="34" :class="$style.spark" />
        <h2>{{ t('finance.ai.welcomeTitle') }}</h2>
        <p :class="$style.muted">{{ t('finance.ai.welcomeText') }}</p>
        <div :class="$style.suggestions">
          <button v-for="s of suggestions" :key="s" type="button" :class="$style.suggestion" @click="ask(s)">
            {{ s }}
          </button>
        </div>
      </div>

      <div
        v-for="(msg, index) of messages"
        :key="index"
        :class="[$style.message, msg.role === 'user' ? $style.user : $style.assistant]"
      >
        <!-- eslint-disable-next-line vue/no-v-html -->
        <div v-if="msg.role === 'assistant'" :class="$style.markdown" v-html="renderMarkdown(msg.content)" />
        <div v-else>{{ msg.content }}</div>
      </div>

      <div v-if="loading" :class="[$style.message, $style.assistant, $style.typing]"><span /><span /><span /></div>
      <p v-if="error" :class="$style.error">{{ error }}</p>
    </div>

    <form :class="$style.composer" @submit.prevent="ask(input)">
      <Button
        textual
        size="s"
        color="dimmed"
        :icon="RiDeleteBinLine"
        :tooltip="t('finance.ai.clear')"
        :disabled="!messages.length || loading"
        @click="clear"
      />
      <textarea
        v-model="input"
        :class="$style.input"
        rows="1"
        :placeholder="t('finance.ai.placeholder')"
        data-testid="ai-input"
        @keydown.enter.exact.prevent="ask(input)"
      />
      <Button type="submit" :icon="RiSendPlane2Fill" :disabled="!input.trim() || loading" testId="ai-send" />
      <Button
        textual
        size="s"
        color="dimmed"
        :icon="RiPlugLine"
        :tooltip="t('finance.api.title')"
        @click="apiDialog = true"
      />
    </form>

    <ApiAccessDialog :open="apiDialog" @close="apiDialog = false" />
  </div>
</template>

<script lang="ts" setup>
import ApiAccessDialog from './ApiAccessDialog.vue';
import Button from '@components/base/button/Button.vue';
import { useStorage } from '@store/storage/useStorage.ts';
import { renderMarkdown } from '@utils/markdown/renderMarkdown.ts';
import { RiDeleteBinLine, RiPlugLine, RiSendPlane2Fill, RiSparkling2Line } from '@remixicon/vue';
import { useLocalStorage } from '@vueuse/core';
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';

type ChatMessage = { role: 'user' | 'assistant'; content: string };

const { t } = useI18n();
const storage = useStorage();
const scroller = useTemplateRef('scroller');

const messages = useLocalStorage<ChatMessage[]>('ocular-ai-chat', []);
const input = ref('');
const loading = ref(false);
const error = ref('');
const apiDialog = ref(false);

const suggestions = computed(() => [
  t('finance.ai.suggestion1'),
  t('finance.ai.suggestion2'),
  t('finance.ai.suggestion3'),
  t('finance.ai.suggestion4')
]);

const scrollDown = () =>
  nextTick(() => scroller.value?.scrollTo({ top: scroller.value.scrollHeight, behavior: 'smooth' }));
watch(() => messages.value.length, scrollDown, { immediate: true });

const clear = () => {
  messages.value = [];
  error.value = '';
};

const ask = async (question: string) => {
  const text = question.trim();
  if (!text || loading.value) return;

  error.value = '';
  input.value = '';
  messages.value = [...messages.value, { role: 'user', content: text }];
  loading.value = true;
  void scrollDown();

  try {
    const token = await storage.getAccessToken();
    if (!token) throw new Error(t('finance.ai.loginRequired'));

    const res = await fetch(`${import.meta.env.BASE_URL}api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ messages: messages.value.slice(-20) })
    });

    const body = (await res.json().catch(() => ({}))) as { reply?: string; error?: string };
    if (!res.ok || !body.reply) throw new Error(body.error ?? t('finance.ai.failed'));

    messages.value = [...messages.value, { role: 'assistant', content: body.reply }];
  } catch (err) {
    error.value = err instanceof Error ? err.message : t('finance.ai.failed');
  } finally {
    loading.value = false;
    void scrollDown();
  }
};
</script>

<style lang="scss" module>
@use '@styles/globals.scss';

.chat {
  display: flex;
  flex-direction: column;
  height: 100%;
  max-width: 860px;
  margin: 0 auto;
  width: 100%;
  min-height: 0;
}

.messages {
  flex-grow: 1;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 8px 4px 16px;
  min-height: 0;
}

.welcome {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 8px;
  margin: auto 0;
  padding: 24px 8px;

  h2 {
    font-size: var(--font-size-m);
    font-weight: var(--font-weight-xl);
  }
}

.spark {
  color: var(--c-secondary);
}

.muted {
  color: var(--c-text-dark-muted);
  font-size: var(--font-size-xs);
  max-width: 460px;
}

.suggestions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  margin-top: 12px;
  width: min(560px, 100%);
}

.suggestion {
  all: unset;
  cursor: pointer;
  padding: 10px 12px;
  border-radius: var(--border-radius-m);
  background: var(--grid-background-odd);
  border: 1px solid var(--grid-border-color);
  font-size: var(--font-size-xs);
  text-align: left;
  transition: all var(--transition-s);

  &:hover {
    border-color: var(--c-primary-pure);
  }
}

.message {
  max-width: 85%;
  padding: 10px 14px;
  border-radius: 14px;
  font-size: var(--font-size-xs);
  line-height: 1.5;
  word-wrap: break-word;
  animation: var(--animation-fade-in-right) var(--transition-s);

  &.user {
    align-self: flex-end;
    background: var(--c-primary);
    color: var(--c-text-light);
    border-bottom-right-radius: 4px;
    white-space: pre-wrap;
  }

  &.assistant {
    align-self: flex-start;
    background: var(--grid-background-odd);
    border: 1px solid var(--grid-border-color);
    border-bottom-left-radius: 4px;
  }
}

.markdown {
  display: flex;
  flex-direction: column;
  gap: 8px;

  ul,
  ol {
    padding-left: 18px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  ul {
    list-style: disc;
  }

  ol {
    list-style: decimal;
  }

  strong {
    font-weight: var(--font-weight-xl);
  }

  em {
    font-style: italic;
  }

  code {
    font-family: monospace;
    background: var(--input-field-background);
    padding: 0 4px;
    border-radius: 4px;
  }

  h3,
  h4,
  h5,
  h6 {
    font-weight: var(--font-weight-xl);
  }

  table {
    border-collapse: collapse;
    width: 100%;
    display: block;
    overflow-x: auto;
  }

  th,
  td {
    border: 1px solid var(--grid-border-color);
    padding: 4px 8px;
    text-align: left;
    white-space: nowrap;
  }

  th {
    font-weight: var(--font-weight-l);
    background: var(--input-field-background);
  }
}

.typing {
  display: flex;
  gap: 4px;

  span {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--c-text-dark-muted);
    animation: blink 1.2s infinite ease-in-out;

    &:nth-child(2) {
      animation-delay: 0.2s;
    }

    &:nth-child(3) {
      animation-delay: 0.4s;
    }
  }
}

@keyframes blink {
  0%,
  80%,
  100% {
    opacity: 0.25;
  }
  40% {
    opacity: 1;
  }
}

.error {
  color: var(--c-danger);
  font-size: var(--font-size-xs);
  text-align: center;
}

.composer {
  display: flex;
  align-items: flex-end;
  gap: 6px;
  padding: 8px 0 12px;
}

.input {
  all: unset;
  flex-grow: 1;
  box-sizing: border-box;
  min-height: 36px;
  max-height: 140px;
  padding: 8px 12px;
  border-radius: var(--border-radius-m);
  background: var(--input-field-background);
  font-size: var(--input-field-font-size);
  white-space: pre-wrap;
  field-sizing: content;

  &:focus {
    box-shadow: inset 0 0 0 2px var(--c-primary);
  }
}

@include globals.onMobileDevices {
  .suggestions {
    grid-template-columns: 1fr;
  }

  .message {
    max-width: 92%;
  }

  .chat {
    padding: 0 8px;
  }
}
</style>
