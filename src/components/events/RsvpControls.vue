<script setup>
import Icon from '../../Icon.vue';

const props = defineProps({ event: { type: Object, required: true }, busy: Boolean });
const emit = defineEmits(['respond']);
const responses = [
  { status: 'Going', label: 'Dabei', tone: 'going' },
  { status: 'Maybe', label: 'Vielleicht', tone: 'maybe' },
  { status: 'Declined', label: 'Abgesagt', tone: 'declined' }
];

function respond(status) {
  if (props.event.status !== status) emit('respond', status);
}
</script>

<template>
  <div class="mt-3 grid grid-cols-3 gap-0.5 rounded-xl bg-surface p-[3px]" role="group" :aria-label="'Antwort auf ' + event.title">
    <button v-for="{ status, label, tone } in responses" :key="status" type="button"
      class="rsvp-segment flex min-h-11 min-w-0 items-center justify-center gap-0.5 rounded-[9px] px-0.5 text-xs font-bold text-muted hover:bg-control max-[360px]:flex-col"
      :data-tone="tone" :aria-pressed="event.status === status" :disabled="busy" @click="respond(status)">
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

.rsvp-segment[data-tone="going"] {
  --reply-fill: #295950;
  --reply-ink: #b9efda;
}

.rsvp-segment[data-tone="maybe"] {
  --reply-fill: #605139;
  --reply-ink: #ffe0a0;
}

.rsvp-segment[data-tone="declined"] {
  --reply-fill: #65424c;
  --reply-ink: #ffc4cc;
}
</style>
