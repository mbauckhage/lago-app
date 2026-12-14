<script setup>
import Icon from '../../Icon.vue';

const props = defineProps({ event: { type: Object, required: true } });
const emit = defineEmits(['respond']);
const responses = [
  { status: 'Going', label: 'Dabei' },
  { status: 'Maybe', label: 'Vielleicht' },
  { status: 'Declined', label: 'Abgesagt' }
];

function respond(status) {
  if (props.event.status !== status) emit('respond', status);
}
</script>

<template>
  <div class="mt-3 grid grid-cols-3 gap-0.5 rounded-xl bg-(--rsvp-background,var(--color-surface)) p-[3px]" role="group" :aria-label="'Antwort auf ' + event.title">
    <button v-for="{ status, label } in responses" :key="status" type="button"
      class="rsvp-segment flex min-h-11 min-w-0 items-center justify-center gap-0.5 rounded-[9px] px-0.5 text-xs font-bold text-muted hover:bg-control max-[360px]:flex-col"
      :data-rsvp="status" :aria-pressed="event.status === status" @click="respond(status)">
      <Icon v-if="event.status === status" name="check" class="size-3.5 shrink-0" aria-hidden="true" />
      {{ label }}
    </button>
  </div>
</template>

<style scoped>
.rsvp-segment[aria-pressed="true"] {
  background: var(--reply-fill);
  color: var(--reply-ink);
  cursor: default;
  scale: 1;
}
</style>
