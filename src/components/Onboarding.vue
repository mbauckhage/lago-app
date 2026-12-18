<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue';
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
const emit = defineEmits(['account', 'stage', 'navigate', 'signout']);
const dialog = ref(null);
const photo = ref(null);
const home = ref(null);
const name = ref(props.account.name);
const birthday = ref(props.account.birthday || '');
const nicknames = ref((props.account.nicknames || []).join('\n'));
const problem = ref('');
const pending = ref(false);
const step = ref(0);
const steps = computed(() => [
  { tab: 'Feed', title: 'Deine Übersicht', text: 'Hier findest du kommende Termine und Einladungen. Öffne einen Termin, um zu antworten, Mitfahrten zu planen oder selbst einen neuen Termin zu erstellen.' },
  { tab: 'Chat', title: 'Im Gespräch bleiben', text: 'Im Chat findest du die Unterhaltungen zu deinen Terminen und kannst dich mit den anderen Beteiligten austauschen.' },
  { tab: 'Calendar', title: 'Alles im Kalender', text: 'Im Kalender siehst du deine Termine nach Datum. Deinen persönlichen Kalenderlink findest du in den Einstellungen.' },
  ...(props.account.crewEnabled ? [{ tab: 'Crew', title: 'Deine Crew', text: 'Entdecke deine Gruppen, ihre Mitglieder und die gemeinsame Crewkarte.' }] : []),
  { tab: 'Profile', title: 'Dein Profil', text: 'Hier findest du deine Termine. Über das Zahnrad kannst du dein Profil, Benachrichtigungen und weitere Einstellungen jederzeit ändern.' }
]);
const inTour = computed(() => props.account.onboarding_stage === 'tour');

async function openIfEligible() {
  if (!props.eligible || dialog.value?.open || document.querySelector('dialog[open]')) return;
  await nextTick();
  if (!props.eligible || !dialog.value || document.querySelector('dialog[open]')) return;
  dialog.value.showModal();
  if (inTour.value) emit('navigate', steps.value[step.value].tab);
}
watch(() => props.eligible, openIfEligible, { flush: 'post' });
onMounted(openIfEligible);

async function advance(stage) {
  const updated = await props.api('/me/onboarding', 'PUT', { stage });
  emit('stage', updated.onboarding_stage);
  if (updated.onboarding_stage === 'tour') {
    step.value = 0;
    emit('navigate', steps.value[0].tab);
  }
}

async function saveProfile() {
  if (pending.value) return;
  problem.value = '';
  if (photo.value?.pending || home.value?.pending) {
    problem.value = 'Bitte warte, bis die Änderung gespeichert ist.';
    return;
  }
  pending.value = true;
  try {
    const data = { name: name.value.trim() };
    if (props.account.crewEnabled) {
      data.birthday = birthday.value;
      data.nicknames = nicknames.value.split(/\r?\n/).map(value => value.trim()).filter(Boolean);
    }
    const updated = await props.api('/me', 'PATCH', data);
    emit('account', updated);
    await advance('tour');
  } catch (error) {
    problem.value = error.message;
  } finally {
    pending.value = false;
  }
}

function move(offset) {
  step.value += offset;
  emit('navigate', steps.value[step.value].tab);
}

async function finish() {
  if (pending.value) return;
  pending.value = true;
  problem.value = '';
  try {
    await advance('complete');
  } catch (error) {
    problem.value = error.message;
  } finally {
    pending.value = false;
  }
}
</script>

<template>
  <dialog ref="dialog" aria-labelledby="onboarding-title" @cancel.prevent
    class="m-auto max-h-[90dvh] w-[min(calc(100%-32px),530px)] max-w-none overflow-y-auto overscroll-contain rounded-[23px] border-0 bg-surface p-6 text-ink shadow-[0_12px_36px_#0006] backdrop:bg-[#0009] max-[600px]:w-[calc(100%-24px)]"
    :class="{ '!top-4 !bottom-auto': inTour }">
    <template v-if="!inTour">
      <p class="mb-1 text-xs font-bold uppercase tracking-wider text-muted">Willkommen bei Lago</p>
      <h2 id="onboarding-title" class="text-[23px] font-bold tracking-[-.03em]">Richte dein Profil ein</h2>
      <p class="mt-2 text-sm text-muted">Dein Anzeigename ist für andere Mitglieder sichtbar. Alle Angaben kannst du später in den Profileinstellungen ändern.</p>
      <form class="mt-4" @submit.prevent="saveProfile">
        <div class="mb-4 flex items-center gap-3">
          <button type="button" class="rounded-full" aria-label="Profilfoto auswählen" :disabled="pending" @click="photo?.choosePhoto()">
            <AppAvatar :name="name" :photo="account.photo" large />
          </button>
          <span class="text-sm">Profilfoto hinzufügen <span class="text-muted">(optional)</span></span>
        </div>
        <ProfilePhoto ref="photo" :photo="account.photo" :account-id="account.id" :save="savePhoto" />
        <FormField>Anzeigename
          <input v-model="name" maxlength="35" required :disabled="pending" autocomplete="nickname">
        </FormField>
        <template v-if="account.crewEnabled">
          <FormField>Geburtstag (optional)
            <input v-model="birthday" type="date" autocomplete="bday" :max="DateTime.now().setZone('Europe/Zurich').toISODate()" :disabled="pending">
          </FormField>
          <p class="-mt-1 text-sm text-muted">Das vollständige Datum sehen alle freigegebenen Mitglieder unter «Crew».</p>
          <FormField>Spitznamen (optional)
            <textarea v-model="nicknames" rows="3" maxlength="740" placeholder="Ein Spitzname pro Zeile" :disabled="pending"></textarea>
          </FormField>
          <p class="text-sm text-muted">Deine Adresse ist optional und wird auf den Karten deiner Crews angezeigt.</p>
          <CrewHome ref="home" :api="api" />
        </template>
        <p v-if="problem || appError" role="alert" class="my-3 text-sm text-danger">{{ problem || appError }}</p>
        <div class="mt-4 flex flex-wrap items-center justify-between gap-2">
          <AppButton variant="plain" :disabled="pending" @click="emit('signout')">Abmelden</AppButton>
          <AppButton type="submit" :disabled="pending">Weiter zur Einführung</AppButton>
        </div>
      </form>
    </template>
    <template v-else>
      <p class="mb-1 text-xs font-bold uppercase tracking-wider text-muted">Einführung · {{ step + 1 }} / {{ steps.length }}</p>
      <h2 id="onboarding-title" aria-live="polite" class="text-[23px] font-bold tracking-[-.03em]">{{ steps[step].title }}</h2>
      <p class="my-3 text-sm leading-relaxed text-muted">{{ steps[step].text }}</p>
      <p v-if="problem" role="alert" class="my-3 text-sm text-danger">{{ problem }}</p>
      <div class="mt-4 flex flex-wrap items-center justify-between gap-2">
        <AppButton variant="plain" :disabled="pending" @click="finish">Überspringen</AppButton>
        <div class="flex gap-2">
          <AppButton v-if="step > 0" variant="soft" :disabled="pending" @click="move(-1)">Zurück</AppButton>
          <AppButton v-if="step < steps.length - 1" :disabled="pending" @click="move(1)">Weiter</AppButton>
          <AppButton v-else :disabled="pending" @click="finish">Los geht’s</AppButton>
        </div>
      </div>
    </template>
  </dialog>
</template>
