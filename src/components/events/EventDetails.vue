<script setup>
import { computed, ref, useId, watch } from 'vue';
import { DateTime } from 'luxon';
import { memberColor } from '../../member-color.js';
import Icon from '../../Icon.vue';
import AppButton from '../ui/AppButton.vue';
import RsvpControls from './RsvpControls.vue';
import EventAttendance from './EventAttendance.vue';
import EventCarpools from './EventCarpools.vue';

const props = defineProps({
  event: { type: Object, required: true },
  busy: Boolean,
  memberId: { type: Number, required: true },
  saveCarpool: { type: Function, required: true },
  labelDate: { type: Function, required: true },
  responseLabel: { type: Function, required: true },
  saveAttendance: { type: Function, required: true }
});
defineEmits(['profile', 'edit', 'cancel', 'remove', 'respond']);

const hosts = computed(() => props.event.hosts ?? [{ id: props.event.host_id, name: props.event.host }]);
const personCount = computed(() => new Set([
  ...hosts.value.map(host => host.id),
  ...props.event.guests.map(guest => guest.id)
]).size);
const deadline = computed(() => props.event.rsvpDeadline
  ? DateTime.fromISO(props.event.rsvpDeadline, { zone: 'Europe/Zurich' })
  : null);
const formattedDeadline = computed(() => deadline.value?.setLocale('de-CH').toLocaleString(DateTime.DATETIME_MED));

const guestGroups = computed(() => ['Going', 'Maybe', 'Declined', null].map(status => ({
  label: status === null ? 'Offen' : props.responseLabel(status),
  guests: props.event.guests.filter(guest => guest.status === status)
})));
const selectedGroupIndex = ref(null);
const selectedGroup = computed(() => guestGroups.value[selectedGroupIndex.value]);
const guestListId = useId();

watch(() => props.event.id, () => { selectedGroupIndex.value = null; });

function toggleGuestGroup(index) {
  selectedGroupIndex.value = selectedGroupIndex.value === index ? null : index;
}
</script>

<template>
  <div :class="$slots.header ? 'grid gap-2 rounded-2xl bg-panel p-4' : 'grid gap-2'">
    <slot name="header" />
    <img v-if="event.photo" class="block rounded-xl h-[clamp(190px,52vw,305px)] w-full bg-wash object-cover" :src="event.photo" alt="">
    <p class="flex flex-wrap items-center gap-x-1 text-[13px] leading-[1.4] text-muted">
      Organisiert von
      <template v-for="(host, index) in hosts" :key="host.id">
        <button type="button" class="min-h-8" :style="{ color: memberColor(host.id) }"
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
    <div class="flex flex-wrap items-center gap-1.5 text-[13px] leading-[1.4] text-muted [&_svg]:size-[15px]">
      <Icon name="members" /> {{ personCount }} {{ personCount === 1 ? 'Person' : 'Personen' }}
    </div>
    <p v-if="event.note" class="whitespace-pre-wrap wrap-anywhere">{{ event.note }}</p>
    <p v-if="!event.mine && !event.cancelled" class="m-0 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] leading-[1.4] text-muted">
      Deine Antwort <strong :data-rsvp="event.status" class="rounded-lg bg-[var(--reply-fill,var(--color-wash))] px-2 py-1 text-xs text-[var(--reply-ink,var(--color-on-wash))]">{{ responseLabel(event.status) }}</strong>
    </p>
  </div>
  <EventAttendance v-if="event.mine && !event.cancelled && event.attendanceEnd" :key="event.id"
    :event="event" :save="saveAttendance" />
  <h3 class="mt-6 mb-2 text-[17px] font-bold tracking-[-.02em]">Antwortübersicht</h3>
  <p v-if="!event.guests.length" class="text-[13px] leading-[1.4] text-muted">Derzeit sind keine Mitglieder eingeladen.</p>
  <div v-else class="mb-[18px]">
    <div class="flex flex-wrap gap-1.5" role="group" aria-label="Antworten nach Status">
      <button v-for="(group, index) in guestGroups" :key="group.label" type="button"
        class="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-surface px-2.5 text-xs font-bold text-muted hover:bg-control aria-pressed:bg-control aria-pressed:text-ink"
        :aria-pressed="selectedGroupIndex === index" :aria-controls="guestListId" @click="toggleGuestGroup(index)">
        {{ group.label }} <span class="tabular-nums text-on-wash">{{ group.guests.length }}</span>
      </button>
    </div>
    <div :id="guestListId" aria-live="polite">
      <ul v-if="selectedGroup?.guests.length" :aria-label="selectedGroup.label" class="mt-1 flex list-none flex-wrap gap-x-4 p-0">
        <li v-for="guest in selectedGroup.guests" :key="guest.id">
          <button type="button" class="min-h-11 text-left text-[13px] wrap-anywhere hover:underline"
            @click="$emit('profile', guest)">{{ guest.name }}</button>
        </li>
      </ul>
      <p v-else-if="selectedGroup" class="mt-2 mb-0 text-[13px] text-muted">Keine Gäste in dieser Gruppe.</p>
    </div>
  </div>
  <EventCarpools v-if="!event.cancelled" :key="event.id" :event="event" :member-id="memberId" :save="saveCarpool" />
  <div v-if="event.mine && !event.cancelled" class="mt-4 flex flex-wrap items-center gap-2">
    <AppButton variant="primary" :disabled="busy" @click="$emit('edit')">Termin bearbeiten</AppButton>
    <AppButton variant="danger-plain"  :disabled="busy" @click="$emit('cancel')">Termin absagen</AppButton>
  </div>
  <AppButton v-else-if="event.mine" variant="danger-plain" :disabled="busy" @click="$emit('remove')">Termin löschen</AppButton>
  <RsvpControls v-else-if="!event.cancelled" :event="event" @respond="$emit('respond', $event)" />
</template>
