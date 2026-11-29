<script setup>
import { ref } from 'vue';
import AppButton from './ui/AppButton.vue';
import FormField from './ui/FormField.vue';

const props = defineProps({ url: { type: String, required: true }, settings: Boolean });
const feedback = ref('');

async function copyLink() {
  try {
    await navigator.clipboard.writeText(props.url);
    feedback.value = 'Kalenderlink kopiert';
  } catch {
    feedback.value = 'Markiere den Kalenderlink und kopiere ihn manuell.';
  }
}
</script>

<template>
  <section :class="settings && 'rounded-2xl border border-line bg-panel p-4'">
    <h2 v-if="settings" class="mb-2 mt-0 text-sm font-bold">Kalender abonnieren</h2>
    <p class="mt-0 mb-2 text-[13px] leading-[1.4] text-muted">Eigene Termine und Einladungen mit «Dabei» oder «Vielleicht».</p>
    <a :href="url.replace(/^https?:/, 'webcal:')"
      class="inline-flex min-h-11 items-center rounded-xl px-[13px] text-[13px] font-bold focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-3"
      :class="settings ? 'bg-on-wash text-surface' : 'bg-brand text-on-brand'">In Kalender-App öffnen</a>
  </section>

  <section v-if="settings" class="mt-4 rounded-2xl border border-line bg-panel p-4">
    <label for="settings-calendar-url" class="mb-1.5 block text-[13px] font-medium">Privater Kalenderlink</label>
    <div class="flex gap-2">
      <input id="settings-calendar-url" class="min-h-11 min-w-0 flex-1 rounded-xl border border-line bg-surface px-[11px] text-sm"
        :value="url" readonly @focus="$event.target.select()">
      <AppButton variant="soft" @click="copyLink">Kopieren</AppButton>
    </div>
    <p role="status" class="text-sm text-muted empty:m-0">{{ feedback }}</p>
    <details class="mt-2">
      <summary class="content-center min-h-11 cursor-pointer text-[13px] font-semibold text-muted">Link verwalten</summary>
      <p class="m-0 text-[13px] text-muted">Beim Zurücksetzen wird der bisherige Link ungültig.</p>
      <slot />
    </details>
  </section>

  <template v-else>
    <FormField compact>Privater Kalenderlink<input :value="url" readonly @focus="$event.target.select()"></FormField>
    <div class="flex flex-wrap items-center gap-2">
      <AppButton variant="soft" @click="copyLink">Link kopieren</AppButton>
      <slot />
    </div>
    <p role="status" class="text-sm text-muted empty:m-0">{{ feedback }}</p>
  </template>
</template>
