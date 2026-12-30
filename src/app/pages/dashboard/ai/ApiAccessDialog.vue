<template>
  <Dialog :open="open" :native="false" :title="t('finance.api.title')" @close="emit('close')">
    <div :class="$style.container">
      <p :class="$style.muted">{{ t('finance.api.intro') }}</p>

      <div :class="$style.block">
        <span :class="$style.label">{{ t('finance.api.endpoint') }}</span>
        <code :class="$style.code">{{ endpoint }}</code>
      </div>

      <form :class="$style.create" @submit.prevent="create">
        <FormInput
          v-model="name"
          :label="t('finance.api.tokenName')"
          :placeholder="t('finance.api.tokenNamePlaceholder')"
        />
        <Button type="submit" :icon="RiKey2Line" :text="t('finance.api.generate')" :disabled="busy || !name.trim()" />
      </form>

      <div v-if="created" :class="[$style.block, $style.created]">
        <span :class="$style.label">{{ t('finance.api.copyNow') }}</span>
        <div :class="$style.copyRow">
          <code :class="$style.code">{{ chatgptUrl }}</code>
          <Button
            textual
            size="s"
            :icon="RiFileCopyLine"
            :tooltip="t('finance.api.copyUrl')"
            @click="copy(chatgptUrl)"
          />
        </div>
        <span :class="$style.label">{{ t('finance.api.tokenOnly') }}</span>
        <div :class="$style.copyRow">
          <code :class="$style.code">{{ created }}</code>
          <Button
            textual
            size="s"
            :icon="RiFileCopyLine"
            :tooltip="t('finance.api.copyToken')"
            @click="copy(created)"
          />
        </div>
        <span v-if="copied" :class="$style.ok">{{ t('finance.api.copied') }}</span>
      </div>

      <div :class="$style.block">
        <span :class="$style.label">{{ t('finance.api.tokens') }}</span>
        <p v-if="!tokens.length" :class="$style.muted">{{ t('finance.api.noTokens') }}</p>
        <div v-for="tok of tokens" :key="tok.id" :class="$style.token">
          <div :class="$style.grow">
            <b>{{ tok.name }}</b>
            <div :class="$style.muted">
              {{
                [
                  t('finance.api.createdAt', { date: tok.created_at.slice(0, 10) }),
                  tok.last_used_at
                    ? t('finance.api.lastUsed', { date: tok.last_used_at.slice(0, 10) })
                    : t('finance.api.neverUsed')
                ].join(' · ')
              }}
            </div>
          </div>
          <Button
            size="s"
            textual
            color="danger"
            :icon="RiDeleteBinLine"
            :tooltip="t('finance.api.revoke')"
            @click="revoke(tok.id)"
          />
        </div>
      </div>

      <details :class="$style.help">
        <summary>{{ t('finance.api.howTo') }}</summary>
        <ol>
          <li>{{ t('finance.api.step1') }}</li>
          <li>{{ t('finance.api.step2') }}</li>
          <li>{{ t('finance.api.step3') }}</li>
          <li>{{ t('finance.api.step4') }}</li>
        </ol>
        <p :class="$style.muted">{{ t('finance.api.otherClients') }}</p>
      </details>

      <p v-if="error" :class="$style.error">{{ error }}</p>
    </div>
  </Dialog>
</template>

<script lang="ts" setup>
import Button from '@components/base/button/Button.vue';
import Dialog from '@components/base/dialog/Dialog.vue';
import FormInput from '@components/base/form-input/FormInput.vue';
import { useStorage } from '@store/storage/useStorage.ts';
import { RiDeleteBinLine, RiFileCopyLine, RiKey2Line } from '@remixicon/vue';
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type { ApiToken } from '@store/supabase/supabase.sdk.ts';

const emit = defineEmits<{ close: [] }>();
const props = defineProps<{ open: boolean }>();

const { t } = useI18n();
const storage = useStorage();

const tokens = ref<ApiToken[]>([]);
const name = ref('ChatGPT');
const created = ref('');
const copied = ref(false);
const busy = ref(false);
const error = ref('');

const endpoint = computed(() => `${location.origin}${import.meta.env.BASE_URL}api/mcp`);
const chatgptUrl = computed(() => `${endpoint.value}?token=${created.value}`);

const load = async () => {
  const res = await storage.listApiTokens();
  if (res.error) error.value = t('finance.api.setupMissing');
  else tokens.value = res.data;
};

watch(
  () => props.open,
  (open) => {
    if (open) {
      created.value = '';
      error.value = '';
      void load();
    }
  }
);

const create = async () => {
  busy.value = true;
  error.value = '';
  const res = await storage.createApiToken(name.value.trim());
  busy.value = false;

  if (res.error) {
    error.value = res.error.message;
  } else {
    created.value = res.data.token;
    copied.value = false;
    await load();
  }
};

const revoke = async (id: string) => {
  const res = await storage.deleteApiToken(id);
  if (res.error) error.value = res.error.message;
  await load();
};

const copy = async (value: string) => {
  await navigator.clipboard.writeText(value);
  copied.value = true;
};
</script>

<style lang="scss" module>
.container {
  display: flex;
  flex-direction: column;
  gap: 14px;
  width: min(520px, 88vw);
  max-height: 75vh;
  overflow-y: auto;
  padding-top: 6px;
  font-size: var(--font-size-xs);
}

.muted {
  color: var(--c-text-dark-muted);
}

.block {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.created {
  padding: 10px;
  border-radius: var(--border-radius-m);
  border: 1px solid var(--c-success);
}

.label {
  font-weight: var(--font-weight-l);
}

.code {
  font-family: monospace;
  background: var(--input-field-background);
  padding: 6px 8px;
  border-radius: var(--border-radius-m);
  word-break: break-all;
  flex-grow: 1;
}

.copyRow {
  display: flex;
  align-items: center;
  gap: 6px;
}

.create {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 8px;
  align-items: end;
}

.token {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 0;
}

.grow {
  flex-grow: 1;
}

.ok {
  color: var(--c-success);
}

.error {
  color: var(--c-danger);
}

.help {
  summary {
    cursor: pointer;
    font-weight: var(--font-weight-l);
  }

  ol {
    list-style: decimal;
    padding: 8px 0 8px 18px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
}
</style>
