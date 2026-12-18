<script setup>
import { onMounted, onUnmounted, ref, watch } from 'vue';
import FormField from './ui/FormField.vue';

const props = defineProps({ api: { type: Function, required: true } });
const home = ref(null), query = ref(''), results = ref([]);
const saving = ref(false), searching = ref(false), error = ref('');
let timer, request = 0;

watch(query, value => {
  clearTimeout(timer);
  const current = ++request;
  results.value = [];
  searching.value = value.trim().length >= 3;
  if (!searching.value) return;
  error.value = '';
  timer = setTimeout(async () => {
    try {
      const data = await props.api('/me/home-addresses', 'POST', { query: value });
      if (current === request) results.value = data.results;
    } catch (err) {
      if (current === request) error.value = err.message;
    } finally {
      if (current === request) searching.value = false;
    }
  }, 300);
});
onUnmounted(() => { clearTimeout(timer); request++; });

async function update(method = 'GET', body) {
  if (saving.value) return;
  saving.value = true;
  error.value = '';
  query.value = '';
  try {
    home.value = await props.api('/me/home', method, body);
  } catch (err) {
    error.value = err.message;
  } finally {
    saving.value = false;
  }
}
onMounted(() => update());
</script>

<template>
  <section class="my-5 grid gap-3" aria-label="Zuhause auf der Crewkarte">
    <h3 class="font-semibold">Zuhause auf der Crewkarte</h3>
    <template v-if="home">
      <div v-if="home.address" class="flex items-center justify-between gap-3 text-sm">
        <span>{{ home.address }}</span>
        <button type="button" :disabled="saving" class="min-h-11 underline" @click="update('PUT', { addressId: null })">Entfernen</button>
      </div>
      <FormField>{{ home.address ? 'Adresse ändern' : 'Schweizer Adresse suchen' }}
        <input v-model="query" type="search" maxlength="120" :disabled="saving" placeholder="Strasse, Hausnummer, Ort">
      </FormField>
      <p class="text-xs text-muted">Die Suche läuft über swisstopo. Eine neue Adresse ist privat und hebt bisherige Freigaben auf.</p>
      <p v-if="searching" role="status" class="text-sm">Suche läuft …</p>
      <div v-else-if="results.length" class="grid divide-y divide-line rounded-xl border border-line">
        <button v-for="item in results" :key="item.addressId" type="button" class="min-h-11 px-3 text-left text-sm"
          :disabled="saving" @click="update('PUT', { addressId: item.addressId })">{{ item.label }}</button>
      </div>
      <p v-else-if="query.trim().length >= 3 && !error" role="status" class="text-sm">Keine Adresse gefunden.</p>
      <template v-if="home.address">
        <p class="text-sm text-muted">Mitglieder der ausgewählten Crews sehen deinen Namen und die Lage deines Hauses. Bei Bedarf sucht Lago beim Freigeben den Gebäudeumriss über OpenStreetMap.</p>
        <label v-for="group in home.groups" :key="group.id" class="flex min-h-12 items-center justify-between gap-3">
          {{ group.name }}
          <input type="checkbox" role="switch" class="settings-switch" :checked="group.shared" :disabled="saving"
            @change="update('PATCH', { groupId: group.id, revision: home.revision, shared: $event.target.checked })">
        </label>
        <p v-if="!home.groups.length" class="text-sm text-muted">Du bist noch keiner Crew zugeteilt.</p>
      </template>
    </template>
    <p v-if="error" role="alert" class="text-sm text-danger">{{ error }}</p>
    <button v-if="error && !home" type="button" @click="update()">Erneut laden</button>
  </section>
</template>
