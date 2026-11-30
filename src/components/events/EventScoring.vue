<script setup>
import { ref } from 'vue';
import AppButton from '../ui/AppButton.vue';

const props = defineProps({ eventId: Number, api: Function });
const open = ref(false);
const busy = ref(false);
const error = ref('');
const saved = ref(false);
const people = ref(null);
let revision;
const path = '/events/' + props.eventId + '/crew-scoring';
const scores = { attended: 5, organized: 6, hosted: 12, no_show: -4 };

async function load() {
  open.value = true;
  busy.value = true;
  error.value = '';
  saved.value = false;
  try {
    const result = await props.api(path);
    revision = result.revision;
    people.value = result.people;
  } catch (err) {
    error.value = err.message;
    people.value = null;
  } finally {
    busy.value = false;
  }
}

async function save() {
  busy.value = true;
  error.value = '';
  try {
    const results = people.value.filter(person => person.outcome).map(({ id, outcome, drove }) => ({
      id, outcome, drove: Boolean(scores[outcome] > 0 && drove)
    }));
    const result = await props.api(path, 'PUT', { revision, results });
    revision = result.revision;
    open.value = false;
    saved.value = true;
  } catch (err) {
    error.value = err.message;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section class="mt-4 rounded-xl border border-line bg-panel p-3" aria-label="Crew-Punkte erfassen">
    <AppButton v-if="!open" variant="soft" @click="load">{{ saved ? 'Teilnahme bearbeiten' : 'Teilnahme bestätigen' }}</AppButton>
    <p v-if="saved" role="status" class="mt-2 text-sm text-muted">Crew-Punkte gespeichert.</p>
    <template v-if="open">
      <h3 class="m-0 text-base font-bold">Teilnahme bestätigen</h3>
      <p class="my-2 text-sm text-muted">Gastgeben gilt für einen Anlass zu Hause oder eine selbst ausgerichtete Feier. Fahrdienst gilt bei mindestens einer mitfahrenden Person.</p>
      <p v-if="error" role="alert" class="text-sm text-danger">{{ error }}</p>
      <p v-if="busy && !people" role="status" class="text-sm text-muted">Teilnahme wird geladen …</p>
      <fieldset v-for="person in people" :key="person.id" :disabled="busy"
        class="my-2 min-w-0 rounded-lg border border-line p-2">
        <legend class="px-1 text-sm font-semibold">{{ person.name }}</legend>
        <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
          <select v-model="person.outcome" :aria-label="'Teilnahme von ' + person.name"
            class="min-h-10 max-w-full rounded-lg border border-line bg-control px-2 text-sm"
            @change="person.drove = scores[person.outcome] > 0 && person.drove">
            <option value="">Abwesend oder entschuldigt · 0</option>
            <option value="attended">Teilgenommen · +5</option>
            <option value="organized">Organisiert · +6</option>
            <option value="hosted">Gastgegeben · +12</option>
            <option v-if="person.committed" value="no_show">Zugesagt und unentschuldigt gefehlt · −4</option>
          </select>
          <label v-if="scores[person.outcome] > 0" class="flex items-center gap-1.5 text-sm">
            <input v-model="person.drove" type="checkbox"> Fahrdienst · +2
          </label>
        </div>
      </fieldset>
      <div class="mt-3 flex flex-wrap gap-2">
        <AppButton v-if="people" variant="primary" :disabled="busy" @click="save">Punkte speichern</AppButton>
        <AppButton v-if="error" variant="soft" :disabled="busy" @click="load">Neu laden</AppButton>
        <AppButton variant="plain" :disabled="busy" @click="open = false">Schliessen</AppButton>
      </div>
    </template>
  </section>
</template>
