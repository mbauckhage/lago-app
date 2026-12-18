<script setup>
import { computed, ref, useId } from 'vue';
import AppButton from '../ui/AppButton.vue';
import FormField from '../ui/FormField.vue';

const props = defineProps({
  event: { type: Object, required: true },
  loadMembers: { type: Function, required: true },
  save: { type: Function, required: true }
});
const kind = ref('');
const name = ref('');
const memberId = ref(null);
const members = ref([]);
const loading = ref(false);
const memberError = ref('');
const saving = ref(false);
const message = ref('');
const typeId = useId();
const ownRequest = computed(() => props.event.mine ? null : props.event.plusOneRequests?.[0]);
const pending = computed(() => props.event.plusOneRequests?.filter(request => request.status === 'pending') ?? []);
const canRequest = computed(() => !ownRequest.value || ownRequest.value.status === 'declined');
const statuses = { pending: 'Anfrage offen', accepted: 'Anfrage angenommen', declined: 'Anfrage abgelehnt' };

async function loadOptions() {
  memberId.value = null;
  loading.value = true;
  memberError.value = '';
  try {
    members.value = await props.loadMembers();
  } catch (error) {
    members.value = [];
    memberError.value = error.message;
  } finally {
    loading.value = false;
  }
}

function choose(value) {
  kind.value = value;
  message.value = '';
  if (value === 'member' && !loading.value) void loadOptions();
}

async function submit(selection, requestId) {
  if (saving.value) return;
  saving.value = true;
  message.value = '';
  try {
    await props.save(selection, requestId);
    kind.value = '';
    name.value = '';
    memberId.value = null;
    if (requestId) message.value = statuses[selection.status];
  } catch (error) {
    message.value = error.message;
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <section class="grid min-w-0 gap-3 rounded-2xl bg-panel panel-inset py-4" aria-label="Plus eins willkommen">
    <h3 class="m-0 text-[17px] font-bold tracking-[-.02em]">Plus eins willkommen</h3>
    <template v-if="event.mine">
      <p v-if="!pending.length" class="m-0 text-sm text-muted">Keine offenen Plus-eins-Anfragen.</p>
      <ul v-else class="m-0 grid list-none gap-3 p-0">
        <li v-for="request in pending" :key="request.id" class="grid gap-1 border-t border-line pt-3">
          <strong class="wrap-anywhere">{{ request.name }}</strong>
          <span class="text-sm text-muted wrap-anywhere">{{ request.companionType === 'member' ? 'Lago-Mitglied' : 'Externer Gast' }} · Begleitung von {{ request.requester }}</span>
          <div class="flex flex-wrap gap-2">
            <AppButton variant="primary" :disabled="saving" @click="submit({ status: 'accepted' }, request.id)">Annehmen</AppButton>
            <AppButton variant="soft" :disabled="saving" @click="submit({ status: 'declined' }, request.id)">Ablehnen</AppButton>
          </div>
        </li>
      </ul>
    </template>
    <template v-else>
      <p v-if="ownRequest" class="m-0 text-sm text-muted wrap-anywhere" role="status">
        {{ statuses[ownRequest.status] }} · {{ ownRequest.name }}
      </p>
      <form v-if="canRequest" class="grid gap-2" @submit.prevent="submit(kind === 'external' ? { name } : { memberId })">
        <fieldset class="m-0 min-w-0 border-0 p-0">
          <legend class="mb-1.5 px-0 text-sm font-bold">Wer kommt mit?</legend>
          <div class="grid grid-cols-2 gap-2">
            <label v-for="[value, label] in [['external', 'Externer Gast'], ['member', 'Lago-Mitglied']]" :key="value"
              class="flex min-h-11 min-w-0 items-center gap-1.5 rounded-xl border border-line bg-surface px-2 text-[13px] font-semibold has-checked:border-brand">
              <input type="radio" :name="typeId" :value="value" :checked="kind === value" class="shrink-0 accent-brand" @change="choose(value)">
              <span class="wrap-anywhere">{{ label }}</span>
            </label>
          </div>
        </fieldset>
        <FormField v-if="kind === 'external'" class="my-0">
          Name deiner Begleitung
          <input v-model.trim="name" maxlength="100" required autocomplete="off">
        </FormField>
        <template v-else-if="kind === 'member'">
          <p v-if="loading" role="status" class="m-0 text-sm text-muted">Mitglieder werden geladen…</p>
          <div v-else-if="memberError" class="grid gap-1">
            <span class="text-sm text-danger">{{ memberError }}</span>
            <AppButton variant="soft" @click="loadOptions">Erneut laden</AppButton>
          </div>
          <FormField v-else-if="members.length" class="my-0">
            Nicht eingeladene Lago-Mitglieder
            <select v-model="memberId" required class="min-h-11 w-full min-w-0 rounded-xl border border-line bg-surface px-2.5 text-base">
              <option :value="null" disabled>Mitglied auswählen</option>
              <option v-for="person in members" :key="person.id" :value="person.id">{{ person.name }}</option>
            </select>
          </FormField>
          <p v-else class="m-0 text-sm text-muted">Alle verfügbaren Lago-Mitglieder sind bereits eingeladen.</p>
        </template>
        <AppButton v-if="kind" variant="primary" class="justify-self-start" type="submit"
          :disabled="saving || (kind === 'external' ? !name : !memberId)">Anfrage senden</AppButton>
      </form>
    </template>
    <p v-if="message" class="m-0 text-sm" role="status">{{ message }}</p>
  </section>
</template>
