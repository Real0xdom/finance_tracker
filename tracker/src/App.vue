<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import Icon from './components/Icon.vue';
import { bootstrap, clearError, session, store } from './lib/store';
import { configured } from './lib/supabase';

const route = useRoute();
const router = useRouter();
const booting = ref(true);

/** Every screen opens at its top, not at the previous screen's scroll position. */
const scrollTop = () => window.scrollTo({ top: 0, left: 0, behavior: 'instant' as ScrollBehavior });

/**
 * Hide the tab bar while a text field has focus: on Android the fixed bar rides up
 * on top of the keyboard and covers the field being typed into.
 */
const typing = ref(false);
const isField = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'submit', 'date'].includes((el as HTMLInputElement).type)));

document.addEventListener('focusin', (e) => {
  if (!isField(e.target)) return;
  typing.value = true;
  // keep the field visible above the keyboard once it has opened
  const el = e.target as HTMLElement;
  setTimeout(() => el.scrollIntoView({ block: 'center', behavior: 'smooth' }), 300);
});

document.addEventListener('focusout', () => {
  // a tiny delay so moving focus from one field to the next does not flash the bar
  setTimeout(() => (typing.value = isField(document.activeElement)), 120);
});

onMounted(async () => {
  if (configured) await bootstrap();
  booting.value = false;

  // the guard runs before the session is restored, so land the user correctly now
  await router.replace(session.value ? (route.path === '/login' ? '/' : route.fullPath) : '/login');
});

const tabs = [
  { to: '/', name: 'home', label: 'Home', icon: 'home' },
  { to: '/income', name: 'income', label: 'Income', icon: 'income' },
  { to: '/analysis', name: 'analysis', label: 'Analysis', icon: 'chart' },
  { to: '/settings', name: 'settings', label: 'Settings', icon: 'settings' }
] as const;
</script>

<template>
  <div v-if="!configured" class="screen">
    <div class="panel">
      <h1>Not configured</h1>
      <p class="muted">
        This build has no Supabase URL or anon key baked in. Set <code>FT_SUPABASE_URL</code> and
        <code>FT_SUPABASE_ANON_KEY</code> and rebuild.
      </p>
    </div>
  </div>

  <div v-else-if="booting" class="boot">
    <div class="boot-logo">₹</div>
    <div class="boot-bar"><i></i></div>
  </div>

  <template v-else>
    <RouterView v-slot="{ Component }">
      <Transition name="page" mode="out-in" @before-enter="scrollTop">
        <component :is="Component" :key="route.name" />
      </Transition>
    </RouterView>

    <nav v-if="session && route.name !== 'login'" class="tabbar" :class="{ hidden: typing }" aria-label="Main">
      <RouterLink
        v-for="tab in tabs.slice(0, 2)"
        :key="tab.name"
        :to="tab.to"
        class="tab"
        :class="{ active: route.name === tab.name }"
      >
        <Icon :name="tab.icon" :size="22" />
        <span>{{ tab.label }}</span>
      </RouterLink>

      <!-- the most frequent action gets the centre spot -->
      <RouterLink to="/spend" class="fab" :class="{ active: route.name === 'spend' }" aria-label="Add spend">
        <Icon name="plus" :size="28" :stroke="2.4" />
      </RouterLink>

      <RouterLink
        v-for="tab in tabs.slice(2)"
        :key="tab.name"
        :to="tab.to"
        class="tab"
        :class="{ active: route.name === tab.name }"
      >
        <Icon :name="tab.icon" :size="22" />
        <span>{{ tab.label }}</span>
      </RouterLink>
    </nav>

    <Transition name="toast">
      <div v-if="store.error" class="toast bad" @click="clearError()">{{ store.error }}</div>
    </Transition>
  </template>
</template>
