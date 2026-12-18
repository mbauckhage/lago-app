<script setup>
import { nextTick, onMounted, ref, watch } from 'vue';
import { DateTime } from 'luxon';
import AppAvatar from './ui/AppAvatar.vue';
import AppButton from './ui/AppButton.vue';
import FormField from './ui/FormField.vue';
import ProfilePhoto from './ProfilePhoto.vue';
import CrewHome from './CrewHome.vue';

const props = defineProps({
  account: { type: Object, required: true },
  api: { type: Function, required: true },
  savePhoto: { type: Function, required: true },
  appError: String,
  eligible: Boolean
});
const emit = defineEmits(['account', 'signout']);
const dialog = ref(null);
const photo = ref(null);
const photoActions = ref(null);
const home = ref(null);
const name = ref(props.account.name);
const birthday = ref(props.account.birthday || '');
const nicknames = ref((props.account.nicknames || []).join(', '));
const problem = ref('');
const pending = ref(false);

async function openIfEligible() {
  if (!props.eligible || dialog.value?.open || document.querySelector('dialog[open]')) return;
  await nextTick();
  if (!props.eligible || !dialog.value || document.querySelector('dialog[open]')) return;
  dialog.value.showModal();
}
watch(() => props.eligible, openIfEligible, { flush: 'post' });
onMounted(openIfEligible);

async function saveProfile() {
  if (pending.value) return;
  problem.value = '';
  if (photo.value?.pending || home.value?.pending) {
    problem.value = 'Bitte warte, bis die Änderung gespeichert ist.';
    return;
  }
  pending.value = true;
  try {
    const data = { name: name.value.trim(), completeOnboardingFor: props.account.id };
    if (props.account.crewEnabled) {
      data.birthday = birthday.value;
      if (nicknames.value.trim() !== (props.account.nicknames || []).join(', ')) {
        data.nicknames = nicknames.value.split(',').map(value => value.trim()).filter(Boolean);
      }
    }
    const updated = await props.api('/me', 'PATCH', data);
    emit('account', updated);
  } catch (error) {
    problem.value = error.message;
  } finally {
    pending.value = false;
  }
}
</script>

<template>
  <dialog ref="dialog" aria-labelledby="onboarding-title" @cancel.prevent
    class="m-auto max-h-[90dvh] w-[min(calc(100%-32px),530px)] max-w-none overflow-y-auto overscroll-contain rounded-[23px] border-0 bg-surface p-6 text-ink shadow-[0_12px_36px_#0006] backdrop:bg-[#0009] max-[600px]:w-[calc(100%-24px)]">
    <p class="mb-1 text-xs font-bold uppercase tracking-wider text-muted">Willkommen bei Lago</p>
    <h2 id="onboarding-title" class="text-[23px] font-bold tracking-[-.03em]">Richte dein Profil ein</h2>
    <p class="mt-2 text-sm text-muted">Alle Angaben kannst du später in den Profileinstellungen ändern.</p>
    <form class="mt-4" @submit.prevent="saveProfile">
      <div class="mb-4 flex items-center gap-4">
        <button type="button" class="rounded-full" aria-label="Profilfoto auswählen" :disabled="pending" @click="photo?.choosePhoto()">
          <AppAvatar :name="name" :photo="account.photo" large />
        </button>
        <div class="min-w-0">
          <span class="text-sm">Profilfoto hinzufügen</span>
          <div ref="photoActions" class="-ms-[15px] flex flex-wrap"></div>
        </div>
      </div>
      <ProfilePhoto ref="photo" :photo="account.photo" :account-id="account.id" :save="savePhoto" :action-target="photoActions" />
      <FormField>Anzeigename
        <input v-model="name" maxlength="35" required :disabled="pending" autocomplete="nickname">
      </FormField>
      <template v-if="account.crewEnabled">
        <FormField>Geburtstag (optional)
          <input v-model="birthday" type="date" autocomplete="bday" :class="{ 'birthday-date-hint': !birthday }" :max="DateTime.now().setZone('Europe/Zurich').toISODate()" :disabled="pending">
        </FormField>
        <FormField>Spitznamen (optional)
          <input v-model="nicknames" type="text" maxlength="738" placeholder="Mehrere Spitznamen mit Komma trennen" :disabled="pending">
        </FormField>
        <CrewHome ref="home" :api="api" />
      </template>
      <p v-if="problem || appError" role="alert" class="my-3 text-sm text-danger">{{ problem || appError }}</p>
      <div class="mt-4 flex flex-wrap items-center justify-between gap-2">
        <AppButton variant="plain" :disabled="pending" @click="emit('signout')">Abmelden</AppButton>
        <AppButton type="submit" :disabled="pending">Los geht’s</AppButton>
      </div>
    </form>
  </dialog>
</template>
