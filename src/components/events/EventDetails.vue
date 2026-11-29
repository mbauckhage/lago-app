<script setup>
import { computed } from 'vue';
import { DateTime } from 'luxon';
import { memberColor } from '../../member-color.js';
import Icon from '../../Icon.vue';
import AppButton from '../ui/AppButton.vue';
import RsvpControls from './RsvpControls.vue';

const props = defineProps({
  event: { type: Object, required: true },
  busy: Boolean,
  labelDate: { type: Function, required: true },
  responseLabel: { type: Function, required: true }
});
defineEmits(['profile', 'edit', 'cancel', 'respond']);

const hosts = computed(() => props.event.hosts ?? [{ id: props.event.host_id, name: props.event.host }]);
const deadline = computed(() => props.event.rsvpDeadline
  ? DateTime.fromISO(props.event.rsvpDeadline, { zone: 'Europe/Zurich' })
  : null);
const formattedDeadline = computed(() => deadline.value?.setLocale('de-CH').toLocaleString(DateTime.DATETIME_MED));
const guestGroups = computed(() => ['Going', 'Maybe', 'Declined', null].map(status => ({
  status,
  label: props.responseLabel(status),
  guests: props.event.guests.filter(guest => guest.status === status)
})));
</script>

<template>
  <img v-if="event.photo" class="block h-[clamp(190px,52vw,305px)] w-full bg-wash object-cover" :src="event.photo" alt="">
  <p class="flex flex-wrap items-center gap-x-1 text-[13px] leading-[1.4] text-muted">
    Organisiert von
    <template v-for="(host, index) in hosts" :key="host.id">
      <button type="button" class="min-h-11 underline underline-offset-2" :style="{ color: memberColor(host.id) }"
        @click="$emit('profile', host)">{{ host.name }}</button><span v-if="index < hosts.length - 1">,</span>
    </template>
    <span v-if="event.cancelled" class="ml-auto inline-block rounded-lg bg-danger-wash px-2 py-[5px] text-xs font-bold text-danger">Abgesagt</span>
  </p>
  <div class="flex flex-wrap items-center gap-1.5 text-[13px] leading-[1.4] text-muted [&_svg]:size-[15px]">
    <Icon name="calendar" /> {{ labelDate(event.date) }} · {{ event.time }}<template v-if="event.endTime"> – {{ event.endDate === event.date ? '' : labelDate(event.endDate) + ' · ' }}{{ event.endTime }}</template>
  </div>
  <p v-if="deadline" class="mt-2 text-[13px] leading-[1.4] text-muted">
    Antwort erbeten bis {{ formattedDeadline }}<template v-if="deadline <= DateTime.now()"> · Antworten sind weiterhin möglich</template>
  </p>
  <div v-if="event.place" class="flex flex-wrap items-center gap-1.5 text-[13px] leading-[1.4] text-muted [&_svg]:size-[15px]">
    <Icon name="pin" /> {{ event.place }}
  </div>
  <p v-if="event.note" class="whitespace-pre-wrap wrap-anywhere">{{ event.note }}</p>
  <RsvpControls v-if="!event.mine && !event.cancelled" :event="event" @respond="$emit('respond', $event)" />
  <h3 class="mt-6 mb-2 text-[17px] font-bold tracking-[-.02em]">Antwortübersicht</h3>
  <p v-if="!event.guests.length" class="text-[13px] leading-[1.4] text-muted">Derzeit sind keine Mitglieder eingeladen.</p>
  <div v-else class="mb-[18px] grid gap-2 sm:grid-cols-2">
    <div v-for="group in guestGroups" :key="group.label" class="min-w-0 rounded-xl border border-line px-3 py-2">
      <h4 class="flex items-center justify-between gap-2 text-sm font-bold">
        {{ group.label }}
        <span class="rounded-full bg-wash px-2 py-1 text-xs tabular-nums text-on-wash">{{ group.guests.length }}</span>
      </h4>
      <ul v-if="group.guests.length" class="m-0 list-none p-0">
        <li v-for="guest in group.guests" :key="guest.id">
          <button type="button" class="min-h-11 text-left text-[13px] wrap-anywhere hover:underline"
            @click="$emit('profile', guest)">{{ guest.name }}</button>
        </li>
      </ul>
    </div>
  </div>
  <div v-if="event.mine && !event.cancelled" class="flex flex-wrap items-center gap-2">
    <AppButton variant="primary" :disabled="busy" @click="$emit('edit')">Termin bearbeiten</AppButton>
    <AppButton variant="danger-plain"  :disabled="busy" @click="$emit('cancel')">Termin absagen</AppButton>
  </div>
</template>
