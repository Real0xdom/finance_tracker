<script setup lang="ts">
import { useRouter } from 'vue-router';
import Icon from './Icon.vue';

/** Sticky screen header: optional back button, title, optional subtitle and a right-side slot. */
const props = defineProps<{ title: string; subtitle?: string; back?: boolean | string }>();
const router = useRouter();

const goBack = () => {
  if (typeof props.back === 'string') router.push(props.back);
  else if (window.history.length > 1) router.back();
  else router.push('/');
};
</script>

<template>
  <header class="topbar">
    <button v-if="back" class="back" type="button" aria-label="Back" @click="goBack">
      <Icon name="back" :size="22" />
    </button>
    <div class="titles">
      <h1>{{ title }}</h1>
      <p v-if="subtitle" class="subtitle">{{ subtitle }}</p>
    </div>
    <div class="spacer"></div>
    <slot />
  </header>
</template>
