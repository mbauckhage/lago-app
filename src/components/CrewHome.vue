<script setup>
import { onBeforeUnmount, ref } from 'vue';
import AppButton from './ui/AppButton.vue';
import FormField from './ui/FormField.vue';

const props = defineProps({ group: { type: Object, required: true }, api: { type: Function, required: true } });
const home = ref(null);
const query = ref('');
const results = ref(null);
const busy = ref(false);
const feedback = ref('');
const error = ref('');
let active = true;
onBeforeUnmount(() => { active = false; });
const endpoint = '/crews/' + encodeURIComponent(props.group.id) + '/home';

async function run(action) {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  feedback.value = '';
  try {
    await action();
  } catch (problem) {
    if (active) error.value = problem.message;
  } finally {
    busy.value = false;
  }
}

function load() {
  return run(async () => {
    const saved = await props.api(endpoint);
    if (active) home.value = saved;
  });
}

function search() {
  return run(async () => {
    results.value = null;
    const data = await props.api('/me/home-addresses', 'POST', { query: query.value.trim() });
    if (active) results.value = data.results;
  });
}

function save(change) {
  return run(async () => {
    const saved = await props.api(endpoint, 'PUT', change);
    if (!active) return;
    home.value = saved;
    query.value = '';
    results.value = null;
    feedback.value = 'Änderung gespeichert.';
  });
}
</script>

<template>
  <details class="mb-4 rounded-2xl border border-line bg-panel px-4" @toggle="$event.target.open && load()">
    <summary class="cursor-pointer py-3.5 text-sm font-bold">Mein Zuhause auf der Crewkarte</summary>
    <div class="space-y-3 pb-4 text-sm">
      <p v-if="error" class="m-0 text-danger" role="alert">{{ error }}</p>
      <template v-if="!home">
        <p v-if="busy" class="m-0 text-muted" role="status">Einstellungen werden geladen …</p>
        <AppButton v-else variant="soft" @click="load">Erneut laden</AppButton>
      </template>
      <template v-else>
        <p class="m-0 text-muted">Diese Einstellungen gelten nur für «{{ group.name }}». Deine genaue Adresse erscheint nicht auf der Crewkarte.</p>
        <div v-if="home.address" class="rounded-xl bg-surface p-3">
          <strong class="block">Gespeicherte Adresse</strong>
          <span>{{ home.address }}</span>
          <AppButton class="block !px-0" variant="danger-plain" :disabled="busy" @click="save({ addressId: null })">Adresse und Freigabe entfernen</AppButton>
        </div>
        <form @submit.prevent="search">
          <FormField>Schweizer Adresse suchen
            <input v-model="query" type="search" autocomplete="off" minlength="3" maxlength="120" required :disabled="busy" @input="results = null">
          </FormField>
          <p class="text-xs text-muted">Deine Suche und die Prüfung der gewählten Adresse laufen über geo.admin.ch (swisstopo). Das Speichern allein teilt nichts.</p>
          <AppButton variant="soft" type="submit" :disabled="busy || query.trim().length < 3">Adresse suchen</AppButton>
        </form>
        <template v-if="results">
          <p v-if="!results.length" class="m-0 text-muted" role="status">Keine Adresse gefunden.</p>
          <template v-else>
            <p class="m-0 font-semibold">Adresse auswählen und für «{{ group.name }}» speichern:</p>
            <ul class="divide-y divide-line">
              <li v-for="candidate in results" :key="candidate.addressId">
                <button type="button" class="min-h-11 w-full text-left underline" :disabled="busy"
                  @click="save({ addressId: candidate.addressId })">{{ candidate.label }}</button>
              </li>
            </ul>
          </template>
        </template>
        <p class="m-0 text-xs text-muted">Nur bei Freigabe sehen die Mitglieder dieser Crew deinen Namen und den Standort deines Hauses. Für den Gebäudeumriss können die Koordinaten an OpenStreetMap (Overpass) gesendet werden.</p>
        <label class="flex min-h-11 items-center justify-between gap-3 font-semibold">
          Zuhause mit «{{ group.name }}» teilen
          <input type="checkbox" role="switch" class="settings-switch" :checked="home.shared" :disabled="busy || !home.address"
            @change="save({ shared: $event.target.checked }); $event.target.checked = home.shared">
        </label>
        <p v-if="feedback" class="m-0 text-muted" role="status">{{ feedback }}</p>
      </template>
    </div>
  </details>
</template>
