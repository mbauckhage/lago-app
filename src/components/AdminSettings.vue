<script setup>
import { nextTick, onMounted, ref } from 'vue';
import { readPhoto } from '../photos.js';
import AppAvatar from './ui/AppAvatar.vue';
import AppButton from './ui/AppButton.vue';
import FormField from './ui/FormField.vue';

const props = defineProps({ api: Function, view: String, crewEnabled: Boolean });
const emit = defineEmits(['member-change']);
const groups = ref([]);
const members = ref([]);
const loading = ref(true);
const loaded = ref(false);
const problem = ref('');
const groupPending = ref(new Set());
const pending = ref(new Set());
const newName = ref('');
const deleting = ref(null);
const groupPath = id => '/admin/groups/' + encodeURIComponent(id);

async function load() {
  problem.value = '';
  loading.value = true;
  try {
    [groups.value, members.value] = await Promise.all([
      props.api('/admin/groups'), props.view === 'admin' ? props.api('/admin/members') : []
    ]);
    loaded.value = true;
  } catch (err) {
    problem.value = err.message;
  } finally {
    loading.value = false;
  }
}
onMounted(load);

const memberKey = (person, field) => person.id + ':' + field;

async function changeMember(person, field, patch, input) {
  const key = memberKey(person, field);
  pending.value.add(key);
  problem.value = '';
  try {
    const updated = await props.api('/admin/members/' + person.id, 'PATCH', patch);
    if (patch.group) {
      const { id } = patch.group;
      person.groups = person.groups.filter(group => group !== id);
      if (updated.groups.includes(id)) person.groups.push(id);
    } else {
      person[field] = updated[field];
    }
    emit('member-change', person.id, patch.admin === undefined ? undefined : updated.admin);
  } catch (err) {
    if (field === 'category') input.value = person.category || '';
    else if (field === 'race_points') input.value = person.race_points;
    else if (input) input.checked = patch.group ? person.groups.includes(patch.group.id) : person[field];
    problem.value = err.message;
  } finally {
    pending.value.delete(key);
  }
}

async function changeGroup(key, action) {
  if (groupPending.value.has(key)) return;
  groupPending.value.add(key);
  problem.value = '';
  try {
    await action();
  } catch (err) {
    problem.value = err.message;
  } finally {
    groupPending.value.delete(key);
  }
}

function createGroup() {
  return changeGroup('new', async () => {
    groups.value.push(await props.api('/admin/groups', 'POST', { name: newName.value }));
    newName.value = '';
  });
}

function renameGroup(group, input) {
  const name = input.value.trim();
  if (name === group.name) {
    input.value = group.name;
    return;
  }
  return changeGroup(group.id, async () => {
    const updated = await props.api(groupPath(group.id), 'PATCH', { name });
    group.name = input.value = updated.name;
  });
}

function updateGroupPhoto(group, file) {
  return changeGroup(group.id, async () => {
    const photo = file ? await readPhoto(file) : '';
    if (photo === undefined) throw new Error('Wähle eine Bilddatei.');
    const updated = await props.api(groupPath(group.id), 'PATCH', { photo });
    group.photo = updated.photo;
  });
}

async function confirmDelete(group, button) {
  const row = button.closest('section');
  deleting.value = group.id;
  await nextTick();
  row.querySelector('[data-cancel-delete]')?.focus();
}

function deleteGroup(group) {
  return changeGroup(group.id, async () => {
    await props.api(groupPath(group.id), 'DELETE');
    groups.value = groups.value.filter(row => row.id !== group.id);
    deleting.value = null;
  });
}
</script>

<template>
  <p v-if="loading" class="text-sm text-muted" role="status">Wird geladen…</p>
  <p v-if="problem" class="mb-3 rounded-xl bg-danger-wash px-3 py-2 text-sm text-danger" role="alert">{{ problem }}</p>
  <AppButton v-if="!loading && !loaded" variant="soft" @click="load">Erneut laden</AppButton>

  <template v-if="loaded && view === 'admin'">
    <fieldset v-for="person in members" :key="person.id" class="m-0 min-w-0 rounded-none border-0 border-b border-line px-0 pt-1 pb-3 wrap-anywhere">
      <legend class="pt-4 text-base">{{ person.name }}</legend>
      <p class="mt-0 mb-1 text-sm text-muted">{{ person.email }} · {{ person.approved ? 'Freigegeben' : 'Freigabe ausstehend' }}</p>
      <FormField v-if="crewEnabled">Kategorie
        <select :value="person.category || ''" :disabled="pending.has(memberKey(person, 'category'))"
          @change="changeMember(person, 'category', { category: $event.target.value || null }, $event.target)">
          <option value="">Nicht zugewiesen</option>
          <option value="core">core · Rot</option>
          <option value="ad_on">Ad on · Blau</option>
          <option value="circle">circle · Grün</option>
        </select>
      </FormField>
      <FormField v-if="crewEnabled && person.approved">Manuelle Crew-Punkte der laufenden Saison
        <input type="number" min="0" max="2147483647" step="1" required :value="person.race_points"
          :disabled="pending.has(memberKey(person, 'race_points'))"
          @change="changeMember(person, 'race_points', { racePoints: $event.target.valueAsNumber }, $event.target)">
      </FormField>
      <FormField v-for="group in groups" :key="group.id" checkbox>
        <input type="checkbox" :checked="person.groups.includes(group.id)"
          :disabled="pending.has(memberKey(person, group.id))"
          @change="changeMember(person, group.id, { group: { id: group.id, selected: $event.target.checked } }, $event.target)">
        {{ group.name }}
      </FormField>
      <FormField v-if="person.approved" checkbox>
        <input type="checkbox" :checked="person.admin" :disabled="person.owner || pending.has(memberKey(person, 'admin'))"
          @change="changeMember(person, 'admin', { admin: $event.target.checked }, $event.target)">
        {{ person.owner ? 'Adminzugriff · Inhaberkonto' : 'Adminzugriff' }}
      </FormField>
      <AppButton v-else variant="primary" class="mt-2" :disabled="pending.has(memberKey(person, 'approved'))"
        @click="changeMember(person, 'approved', { approved: true })">Mitglied freigeben</AppButton>
    </fieldset>
  </template>

  <template v-if="loaded && view === 'groups'">
    <form class="mb-5 border-b border-line pb-4" @submit.prevent="createGroup">
      <FormField>Neue Gruppe<input v-model="newName" :readonly="groupPending.has('new')" maxlength="50" required></FormField>
      <AppButton variant="primary" type="submit" :disabled="groupPending.has('new') || !newName.trim()">Gruppe erstellen</AppButton>
    </form>
    <p v-if="!groups.length" class="text-sm text-muted">Es gibt noch keine Gruppen.</p>
    <section v-for="group in groups" :key="group.id" class="border-b border-line pb-2">
      <div class="flex items-end gap-2">
        <FormField class="min-w-0 flex-1">Gruppenname
          <input :value="group.name" :readonly="groupPending.has(group.id) || deleting === group.id" maxlength="50"
            @blur="renameGroup(group, $event.currentTarget)" @keydown.enter.prevent="$event.currentTarget.blur()">
        </FormField>
        <AppButton v-if="deleting !== group.id" variant="plain" class="mb-3" :disabled="groupPending.has(group.id)"
          :aria-label="`Gruppe ${group.name} löschen`" @click="confirmDelete(group, $event.currentTarget)">Löschen</AppButton>
      </div>
      <div v-if="crewEnabled && deleting !== group.id" class="mb-2 flex flex-wrap items-center gap-2">
        <AppAvatar :name="group.name" :photo="group.photo" class="!size-11" />
        <input :id="'crew-photo-' + group.id" type="file" class="peer sr-only" accept="image/jpeg,image/png,image/webp"
          :disabled="groupPending.has(group.id)" :aria-label="'Crew-Foto für ' + group.name"
          @change="event => { const file = event.target.files[0]; event.target.value = ''; if (file) updateGroupPhoto(group, file); }">
        <label :for="'crew-photo-' + group.id"
          class="cursor-pointer rounded-xl px-3 py-2 text-sm font-semibold hover:bg-control peer-focus-visible:outline-2 peer-focus-visible:outline-brand peer-disabled:pointer-events-none peer-disabled:opacity-50">
          {{ group.photo ? 'Crew-Foto ersetzen' : 'Crew-Foto hinzufügen' }}
        </label>
        <AppButton v-if="group.photo" variant="plain" :disabled="groupPending.has(group.id)"
          @click="updateGroupPhoto(group)">Foto entfernen</AppButton>
      </div>
      <div v-if="deleting === group.id" class="pb-2">
        <p class="mt-0 mb-2 text-sm text-muted">Einladungen über diese Gruppe entfallen.</p>
        <div class="flex flex-wrap gap-2">
          <AppButton variant="danger" :disabled="groupPending.has(group.id)" @click="deleteGroup(group)">Gruppe löschen</AppButton>
          <AppButton data-cancel-delete variant="plain" :disabled="groupPending.has(group.id)" @click="deleting = null">Abbrechen</AppButton>
        </div>
      </div>
    </section>
  </template>
</template>
