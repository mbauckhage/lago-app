<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue';
import AppButton from '../ui/AppButton.vue';
import FormField from '../ui/FormField.vue';

const props = defineProps({ event: { type: Object, required: true }, save: Function });
const now = ref(Date.now());
let timer;
onMounted(() => { timer = setInterval(() => { now.value = Date.now(); }, 15000); });
onUnmounted(() => clearInterval(timer));

const ended = computed(() => Date.parse(props.event.attendanceEnd) <= now.value);
const attendance = computed(() => props.event.attendance?.confirmed ? props.event.attendance : null);
const guests = computed(() => {
  const members = new Map(props.event.guests.map(guest => [guest.id, guest]));
  for (const guest of attendance.value?.savedGuests ?? []) {
    if (!members.has(guest.id)) members.set(guest.id, guest);
  }
  return [...members.values()].filter(guest => !attendance.value?.hostIds.includes(guest.id));
});
const editing = ref(false);
const selected = ref([]);
const saving = ref(false);
const error = ref('');
const revision = ref(0);
const latestRevision = computed(() => props.event.attendance?.revision ?? 0);
const stale = computed(() => editing.value && revision.value !== latestRevision.value);
const selection = computed(() => selected.value.filter(id => guests.value.some(guest => guest.id === id)));

function openList() {
  error.value = '';
  revision.value = latestRevision.value;
  selected.value = attendance.value?.guestIds ?? guests.value.filter(guest => guest.status === 'Going').map(guest => guest.id);
  editing.value = true;
}

async function confirm() {
  if (saving.value || stale.value) return;
  saving.value = true;
  error.value = '';
  try {
    await props.save({ guestIds: selection.value, revision: revision.value });
    editing.value = false;
  } catch (problem) {
    error.value = problem.message;
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <section v-if="ended" class="my-5 rounded-xl bg-surface p-3" aria-label="Anwesenheit">
    <h3 class="text-[17px] font-bold">{{ attendance && !editing ? 'Anwesenheit bestätigt' : 'Wer war tatsächlich dabei?' }}</h3>
    <template v-if="!editing">
      <p v-if="attendance" class="mt-1 mb-2 text-[13px] text-muted">{{ attendance.guestIds.length }} Gäste bestätigt</p>
      <AppButton variant="soft" class="mt-2" @click="openList">{{ attendance ? 'Anwesenheit korrigieren' : 'Anwesenheit prüfen' }}</AppButton>
    </template>
    <form v-else @submit.prevent="confirm">
      <p class="mt-2 mb-2 text-[13px] text-muted">
        {{ attendance ? 'Passe die bestätigte Liste an.' : 'Zusagen sind vorausgewählt. Entferne den Haken bei abwesenden Gästen und wähle weitere anwesende Gäste aus.' }}
      </p>
      <fieldset v-if="guests.length" class="border-0 !px-0" :disabled="saving || stale">
        <legend>Anwesende Gäste</legend>
        <FormField v-for="guest in guests" :key="guest.id" checkbox>
          <input v-model="selected" type="checkbox" :value="guest.id"> {{ guest.name }}
        </FormField>
      </fieldset>
      <p v-else class="text-[13px] text-muted">Derzeit gibt es keine eingeladenen Gäste.</p>
      <p class="my-2 text-[13px] text-muted" aria-live="polite">{{ selection.length }} von {{ guests.length }} Gästen ausgewählt</p>
      <p v-if="stale || error" role="alert" class="my-2 text-sm text-danger">
        {{ stale ? 'Die Liste wurde inzwischen geändert. Lade die aktuelle Auswahl.' : error }}
      </p>
      <div class="flex flex-wrap gap-2">
        <AppButton v-if="stale" variant="soft" :disabled="saving" @click="openList">Aktuelle Auswahl laden</AppButton>
        <AppButton v-else type="submit" :disabled="saving">{{ attendance ? 'Korrektur speichern' : 'Teilnahme bestätigen' }}</AppButton>
        <AppButton variant="plain" :disabled="saving" @click="editing = false">Abbrechen</AppButton>
      </div>
    </form>
  </section>
</template>
