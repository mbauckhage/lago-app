<script setup>
import { computed, ref } from 'vue';
import Icon from '../../Icon.vue';

const props = defineProps({ event: { type: Object, required: true } });

const shareUrl = computed(() => {
  const url = new URL('/', location.origin);
  url.searchParams.set('event', props.event.id);
  url.searchParams.set('view', 'event');
  return url.href;
});
const shareFeedback = ref('');
const showShareUrl = ref(false);

async function shareEvent() {
  shareFeedback.value = '';
  showShareUrl.value = false;
  const data = { title: props.event.title, url: shareUrl.value };
  if (navigator.share) {
    try {
      await navigator.share(data);
      return;
    } catch (error) {
      if (error.name === 'AbortError') return;
    }
  }
  try {
    await navigator.clipboard.writeText(data.url);
    shareFeedback.value = 'Terminlink kopiert.';
  } catch {
    showShareUrl.value = true;
    shareFeedback.value = 'Kopiere den Terminlink manuell.';
  }
}
</script>

<template>
  <div class="shrink-0 text-right">
    <button type="button" class="inline-grid size-11 cursor-pointer place-items-center rounded-xl text-ink hover:bg-control focus-visible:outline-2 focus-visible:outline-brand"
      aria-label="Teilen" title="Teilen" @click="shareEvent">
      <Icon name="share" />
    </button>
    <input v-if="showShareUrl" class="mt-2 block min-h-11 w-32 rounded-xl border border-line bg-surface px-3 text-base"
      aria-label="Terminlink" :value="shareUrl" readonly @focus="$event.target.select()">
    <p role="status" class="m-0 max-w-32 text-sm text-muted">{{ shareFeedback }}</p>
  </div>
</template>
