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

const hosts = computed(() => props.event.hosts?.length
  ? props.event.hosts
  : [{ id: props.event.host_id, name: props.event.host, photo: props.event.host_photo }]);
const participants = computed(() => {
  const byId = new Map(props.event.guests.map(guest => [guest.id, guest]));
  for (const host of hosts.value) byId.set(host.id, { ...host, status: 'Going', isHost: true });
  const companions = (props.event.externalGuests ?? []).map(guest => ({
    id: 'external-' + guest.id, name: guest.name, status: 'Going', external: true
  }));
  return [...byId.values(), ...companions];
});
const personCount = computed(() => participants.value.length);
const deadline = computed(() => props.event.rsvpDeadline
  ? DateTime.fromISO(props.event.rsvpDeadline, { zone: 'Europe/Zurich' })
  : null);
const formattedDeadline = computed(() => deadline.value?.setLocale('de-CH').toLocaleString(DateTime.DATETIME_MED));

const responseGroups = computed(() => ['Going', 'Maybe', 'Declined', null].map(status => ({
  color: ({ Going: '#93e6c2', Maybe: '#ffd18a', Declined: '#ffa9b3' })[status] ?? '#bdd4e3',
  label: status === null ? 'Offen' : props.responseLabel(status),
  people: participants.value.filter(person => person.status === status)
})));
const selectedGroupIndex = ref(0);
const selectedGroup = computed(() => responseGroups.value[selectedGroupIndex.value]);
const responseListId = useId();

watch(() => props.event.id, () => { selectedGroupIndex.value = 0; });

function toggleGuestGroup(index) {
  selectedGroupIndex.value = selectedGroupIndex.value === index ? null : index;
}
</script>

<template>
  <div :class="$slots.header ? 'grid gap-2 rounded-2xl bg-panel panel-inset py-4' : 'grid gap-2'">
    <slot name="header" />
    <img v-if="event.photo" class="block rounded-xl h-[clamp(190px,52vw,305px)] w-full bg-wash object-cover" :src="event.photo" alt="">
    <p class="m-0 flex flex-wrap items-center gap-x-1 text-[13px] leading-[1.4] text-muted">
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
    <p v-if="deadline && !event.finished" class="m-0 text-[13px] leading-[1.4] text-muted">
      Antwort erbeten bis {{ formattedDeadline }}<template v-if="deadline <= DateTime.now()"> · Antworten sind weiterhin möglich</template>
    </p>
    <div v-if="event.place" class="flex flex-wrap items-center gap-1.5 text-[13px] leading-[1.4] text-muted [&_svg]:size-[15px]">
      <Icon name="pin" /> {{ event.place }}
    </div>
    <div class="flex flex-wrap items-center gap-1.5 text-[13px] leading-[1.4] text-muted [&_svg]:size-[15px]">
      <Icon name="members" /> {{ personCount }} {{ personCount === 1 ? 'Person' : 'Personen' }}
    </div>
    <p v-if="event.note" class="m-0 whitespace-pre-wrap wrap-anywhere">{{ event.note }}</p>
    <p v-if="!event.mine && !event.cancelled && !event.finished" class="m-0 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] leading-[1.4] text-muted">
      Deine Antwort <strong :data-rsvp="event.status" class="rounded-lg bg-[var(--reply-fill,var(--color-wash))] px-2 py-1 text-xs text-[var(--reply-ink,var(--color-on-wash))]">{{ responseLabel(event.status) }}</strong>
    </p>
  </div>
  <slot v-if="$slots.attendance" name="attendance" />
  <EventAttendance v-else-if="event.mine && !event.cancelled && event.attendanceEnd" :key="event.id"
    :event="event" :save="saveAttendance" />
  <section class="rounded-2xl bg-panel panel-inset py-4" aria-label="Antwortübersicht">
    <div class="mb-2 flex items-center justify-between gap-2">
      <h3 class="text-[17px] font-bold tracking-[-.02em]">Antwortübersicht</h3>
      <span class="text-[13px] text-muted">{{ personCount }} {{ personCount === 1 ? 'Person' : 'Personen' }}</span>
    </div>
    <div aria-hidden="true" class="mt-5 mb-2 flex h-3 gap-[3px] overflow-hidden rounded-full">
      <span v-for="group in responseGroups" v-show="group.people.length" :key="group.label"
        :style="{ flex: group.people.length, backgroundColor: group.color }" />
    </div>
    <div class="grid grid-cols-4 gap-1" role="group" aria-label="Antworten nach Status">
      <button v-for="(group, index) in responseGroups" :key="group.label" type="button"
        class="flex flex-col items-center gap-1 border-b-2 border-transparent py-2 text-[13px] hover:bg-control aria-pressed:border-current aria-pressed:text-(--accent)"
        :style="{ '--accent': group.color }" :aria-pressed="selectedGroupIndex === index"
        :aria-controls="responseListId" @click="toggleGuestGroup(index)">
        <strong class="text-2xl text-(--accent) tabular-nums">{{ group.people.length }}</strong>
        {{ group.label }}
      </button>
    </div>
    <div :id="responseListId" aria-live="polite">
      <ul v-if="selectedGroup?.people.length" :aria-label="selectedGroup.label" class="mt-3 flex list-none flex-wrap gap-x-4 p-0">
        <li v-for="person in selectedGroup.people" :key="person.id">
          <div v-if="person.external" class="flex min-h-11 items-center gap-2 text-sm wrap-anywhere">
            <span aria-hidden="true" class="grid size-8 shrink-0 place-items-center rounded-full text-xs font-bold text-surface"
              :style="{ backgroundColor: selectedGroup.color }">{{ person.name.trim().charAt(0).toUpperCase() }}</span>
            <span>{{ person.name }} <span class="text-xs text-muted">· Plus eins</span></span>
          </div>
          <button v-else type="button" class="flex min-h-11 items-center gap-2 text-left text-sm wrap-anywhere hover:underline"
            @click="$emit('profile', person)">
            <span aria-hidden="true" class="grid size-8 shrink-0 place-items-center rounded-full text-xs font-bold text-surface"
              :style="{ backgroundColor: selectedGroup.color }">{{ person.name.trim().charAt(0).toUpperCase() }}</span>
            <span>
              {{ person.name }}
              <span v-if="person.isHost" class="ms-0.5 inline-block whitespace-nowrap text-muted" title="Gastgeber">
                <Icon name="home" class="size-3.5!" />
                <span class="sr-only">Gastgeber</span>
              </span>
            </span>
          </button>
        </li>
      </ul>
      <p v-else-if="selectedGroup" class="mt-2 mb-0 text-[13px] text-muted">Keine Personen in dieser Gruppe.</p>
    </div>
  </section>
  <slot name="plus-one" />
  <EventCarpools v-if="!event.cancelled" :key="event.id" :event="event" :member-id="memberId" :save="saveCarpool" />
  <div v-if="event.mine && !event.cancelled" class="panel-inset flex flex-wrap items-center gap-x-4 gap-y-2">
    <AppButton variant="link" class="px-0!" :disabled="busy" @click="$emit('edit')">Termin bearbeiten</AppButton>
    <AppButton variant="link" class="px-0!" :disabled="busy" @click="$emit('cancel')">Termin absagen</AppButton>
  </div>
  <AppButton v-else-if="event.mine" variant="danger-plain" class="panel-inset justify-self-start" :disabled="busy" @click="$emit('remove')">Termin löschen</AppButton>
  <RsvpControls v-else-if="!event.cancelled && !event.finished" class="mt-0! [--rsvp-background:color-mix(in_srgb,var(--color-surface),black_15%)]"
    :event="event" @respond="$emit('respond', $event)" />
</template>
