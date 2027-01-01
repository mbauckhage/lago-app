<script>
// Keep a fallback across sign-outs in this tab when browser storage is unavailable.
const shown = new Set();
</script>

<script setup>
import { onMounted, onUnmounted, ref, watch } from 'vue';
import release from '../release-notes.json';
import AppButton from './ui/AppButton.vue';
import AppSheet from './ui/AppSheet.vue';

const props = defineProps({ accountId: Number, eligible: Boolean });
const sheet = ref(null);
const storageKey = `lago.whats-new:${props.accountId}`;

function showIfDue() {
  if (!sheet.value || !props.eligible || document.visibilityState !== 'visible'
    || !release.highlights.length || document.querySelector('dialog[open]')
    || shown.has(storageKey)) return;

  try {
    if (Number(localStorage.getItem(storageKey)) >= release.version) return;
  } catch { /* Browser storage can be unavailable. */ }

  sheet.value.showModal();
  shown.add(storageKey);
  try { localStorage.setItem(storageKey, String(release.version)); } catch {}
}

watch(() => props.eligible, showIfDue, { flush: 'post' });
onMounted(() => {
  document.addEventListener('visibilitychange', showIfDue);
  showIfDue();
});
onUnmounted(() => document.removeEventListener('visibilitychange', showIfDue));
</script>

<template>
  <AppSheet ref="sheet">
    <template #title>Was ist neu?</template>
    <ul class="my-2 divide-y divide-line">
      <li v-for="highlight in release.highlights" :key="highlight.title" class="py-3">
        <h3 class="text-base font-bold">{{ highlight.title }}</h3>
        <p class="mt-1 mb-0 text-sm leading-relaxed text-muted">{{ highlight.description }}</p>
      </li>
    </ul>
    <AppButton variant="primary" class="mt-3 w-full" @click="sheet.close()">Verstanden</AppButton>
    <p v-if="release.releaseName" class="mt-3 mb-0 text-center text-xs text-muted">Version {{ release.releaseName }}</p>
  </AppSheet>
</template>
