<script setup>
import { computed, nextTick, ref } from 'vue';
import Icon from '../../Icon.vue';
import AppButton from '../ui/AppButton.vue';
import FormField from '../ui/FormField.vue';

const props = defineProps({
  event: { type: Object, required: true },
  memberId: { type: Number, required: true },
  save: { type: Function, required: true }
});

const seatRows = [[0, 1], [2, 3, 4]];
const cars = computed(() => props.event.carpools ?? []);
const available = car => car.seats - car.passengers.length;
const freeSeats = computed(() => cars.value.reduce((sum, car) => sum + available(car), 0));
const ownCar = computed(() => cars.value.find(car => car.id === props.memberId));
const myRide = computed(() => cars.value.find(car => car.passengers.some(person => person.id === props.memberId)));
const eligible = computed(() => props.event.mine || props.event.status === 'Going');
const canChange = computed(() => props.event.carpoolsOpen && eligible.value);
const canOffer = computed(() => canChange.value && Boolean(props.event.carpoolDeparture));
const draft = ref(null);
const nicknameInput = ref(null);
const departureDraft = ref(null);
const meetingInput = ref(null);
const busy = ref(false);
const problem = ref('');
const feedback = ref('');

async function openOffer(car = null) {
  problem.value = '';
  draft.value = car
    ? { nickname: car.nickname ?? '', departure: car.departure, seats: car.seats }
    : { nickname: '', departure: '', seats: 4 };
  await nextTick();
  nicknameInput.value?.focus();
}

async function editDeparture() {
  problem.value = '';
  departureDraft.value = props.event.carpoolDeparture ?? '';
  await nextTick();
  meetingInput.value?.focus();
}

async function change(values, message) {
  if (busy.value) return;
  busy.value = true;
  problem.value = '';
  feedback.value = '';
  try {
    await props.save(values);
    if (values.action === 'offer') draft.value = null;
    if (values.action === 'set-departure') departureDraft.value = null;
    feedback.value = message;
  } catch (error) {
    problem.value = error.message;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <details open class="group/carpool mt-6 rounded-2xl bg-panel">
    <summary class="flex min-h-11 cursor-pointer list-none flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-2xl px-3 py-2.5 [&::-webkit-details-marker]:hidden">
      <span class="flex min-w-0 items-center gap-2 font-bold"><Icon name="car" /> Fahrgemeinschaften</span>
      <span class="flex items-center gap-1.5 text-xs text-muted">
        <span class="rounded-lg bg-control px-2 py-1 tabular-nums" aria-live="polite">
          {{ cars.length }} {{ cars.length === 1 ? 'Auto' : 'Autos' }} · {{ freeSeats }} {{ freeSeats === 1 ? 'Platz frei' : 'Plätze frei' }}
        </span>
        <Icon name="next" class="size-4 group-open/carpool:rotate-90" />
      </span>
    </summary>

    <div class="px-3 pb-3">
      <div v-if="event.carpoolDeparture || (event.mine && event.carpoolsOpen)" class="mb-2 flex flex-wrap items-center justify-between gap-x-2">
        <p v-if="event.carpoolDeparture" class="my-1 flex items-start gap-1.5 text-sm text-muted">
          <Icon name="pin" class="size-4" /><span class="wrap-anywhere"><strong>Abfahrtsort</strong> · {{ event.carpoolDeparture }}</span>
        </p>
        <AppButton v-if="event.mine && event.carpoolsOpen && departureDraft === null" variant="soft" :disabled="busy" @click="editDeparture">
          {{ event.carpoolDeparture ? 'Abfahrtsort ändern' : 'Abfahrtsort festlegen' }}
        </AppButton>
      </div>
      <form v-if="departureDraft !== null && event.mine && event.carpoolsOpen" class="mb-3 grid gap-2 rounded-xl bg-surface p-3"
        @submit.prevent="change({ action: 'set-departure', meetingPoint: departureDraft }, 'Abfahrtsort für alle Autos gespeichert.')">
        <FormField class="!my-0">Abfahrtsort<input ref="meetingInput" v-model="departureDraft" required maxlength="80" placeholder="z. B. Bahnhof Bern"></FormField>
        <div class="flex flex-wrap gap-2">
          <AppButton type="submit" :disabled="busy">Abfahrtsort speichern</AppButton>
          <AppButton variant="plain" :disabled="busy" @click="departureDraft = null">Abbrechen</AppButton>
        </div>
      </form>
      <p v-if="cars.length === 0" class="my-2 text-sm text-muted">Es wurde noch kein Auto angeboten.</p>
      <ul v-else class="m-0 grid list-none gap-2 p-0 sm:grid-cols-2">
        <li v-for="car in cars" :key="car.id" class="grid min-w-0 content-start gap-2 rounded-xl bg-surface p-3">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0 wrap-anywhere">
              <strong v-if="car.nickname" class="block">{{ car.nickname }}</strong>
              <span :class="car.nickname ? 'text-sm text-muted' : 'font-bold'">{{ car.driver }}{{ car.id === memberId ? ' (du)' : '' }}</span>
              <p class="m-0 text-xs text-muted"><template v-if="!event.carpoolDeparture">{{ car.meetingPoint }} · </template>{{ car.departure }} Uhr</p>
            </div>
            <span class="shrink-0 rounded-lg bg-control px-2 py-1 text-xs text-muted">
              {{ available(car) ? available(car) + ' frei' : 'Voll' }}
            </span>
          </div>

          <div class="car-seat-plan" role="group" aria-label="Sitzplan">
            <div class="car-wheels car-wheels--front" aria-hidden="true"></div>
            <div class="car-wheels car-wheels--rear" aria-hidden="true"></div>
            <div class="car-lights car-lights--front" aria-hidden="true"></div>
            <div class="car-cabin">
              <div v-for="(row, index) in seatRows" :key="index"
                :class="index === 0 ? 'grid-cols-2' : 'grid-cols-3'"
                class="grid gap-1.5" role="group" :aria-label="index === 0 ? 'Vordersitze' : 'Rückbank'">
                <div v-for="seat in row" :key="seat"
                  class="grid min-h-11 min-w-0 place-content-center rounded-lg border px-1 py-1 text-center text-xs wrap-anywhere"
                  :class="seat === 0 ? 'border-brand bg-brand text-on-brand'
                    : car.passengers[seat - 1] ? 'border-control bg-control text-ink'
                    : seat <= car.seats ? 'border-dashed border-line text-muted' : 'border-transparent text-muted/70'">
                  <template v-if="seat === 0">
                    <span>Fahrer</span><strong>{{ car.driver }}</strong>
                  </template>
                  <template v-else-if="seat > car.seats">
                    <span aria-hidden="true">–</span><span class="sr-only">Nicht angeboten</span>
                  </template>
                  <template v-else>{{ car.passengers[seat - 1]?.name ?? 'Frei' }}</template>
                </div>
              </div>
            </div>
            <div class="car-lights car-lights--rear" aria-hidden="true"></div>
          </div>

          <div v-if="canChange" class="flex flex-wrap items-center gap-1">
            <template v-if="car.id === memberId">
              <AppButton v-if="canOffer" variant="soft" :disabled="busy" @click="openOffer(car)">Bearbeiten</AppButton>
              <AppButton variant="danger-plain" :disabled="busy || !!draft" @click="change({ action: 'withdraw' }, 'Dein Auto wurde zurückgezogen.')">Auto zurückziehen</AppButton>
            </template>
            <AppButton v-else-if="myRide?.id === car.id" variant="soft" :disabled="busy" @click="change({ action: 'leave' }, 'Dein Platz ist wieder frei.')">
              Platz freigeben
            </AppButton>
            <AppButton v-else-if="!ownCar" variant="soft" :disabled="busy || available(car) === 0"
              :aria-label="(myRide ? 'Wechseln zu ' : 'Mitfahren bei ') + car.driver"
              @click="change({ action: 'join', driverId: car.id }, 'Du fährst mit ' + car.driver + '.')">
              {{ myRide ? 'Auto wechseln' : 'Mitfahren' }}
            </AppButton>
          </div>
        </li>
      </ul>

      <p v-if="!event.carpoolsOpen" class="mb-0 text-sm text-muted">Die Fahrgemeinschaften können nach Terminbeginn nicht mehr geändert werden.</p>
      <p v-else-if="!eligible" class="mb-0 text-sm text-muted">Wähle «Dabei», um mitzufahren oder ein Auto anzubieten.</p>
      <p v-else-if="!event.carpoolDeparture" class="mb-0 text-sm text-muted">
        Sobald ein Gastgeber den Abfahrtsort festlegt, kannst du ein Auto anbieten.
      </p>
      <AppButton v-else-if="!ownCar && !draft" class="mt-3" :disabled="busy" @click="openOffer()">Fahrgemeinschaft bilden</AppButton>

      <form v-if="draft && canOffer" class="mt-3 grid gap-2 rounded-xl bg-surface p-3"
        @submit.prevent="change({ action: 'offer', ...draft }, ownCar ? 'Dein Auto wurde aktualisiert.' : 'Dein Auto wurde hinzugefügt.')">
        <h4 class="m-0 flex items-center gap-2 text-sm"><Icon name="car" /> {{ ownCar ? 'Auto bearbeiten' : 'Als Fahrer anbieten' }}</h4>
        <FormField class="!my-0">Auto-Spitzname (optional)<input ref="nicknameInput" v-model="draft.nickname" maxlength="35" placeholder="z. B. Seeflitzer"></FormField>
        <div class="grid grid-cols-2 gap-2 [&>label]:min-w-0">
          <FormField>Abfahrt am Termintag<input v-model="draft.departure" type="time" required></FormField>
          <FormField>Mitfahrplätze
            <select v-model.number="draft.seats" class="min-h-11 rounded-xl border border-line bg-panel px-2 text-base">
              <option v-for="count in 4" :key="count" :value="count">{{ count }}</option>
            </select>
          </FormField>
        </div>
        <div class="flex flex-wrap gap-2">
          <AppButton type="submit" :disabled="busy">{{ ownCar ? 'Speichern' : 'Auto anbieten' }}</AppButton>
          <AppButton variant="plain" :disabled="busy" @click="draft = null">Abbrechen</AppButton>
        </div>
      </form>
      <p v-if="problem" role="alert" class="mb-0 text-sm text-danger">{{ problem }}</p>
      <p v-if="feedback" role="status" class="mb-0 text-sm text-muted">{{ feedback }}</p>
    </div>
  </details>
</template>

<style scoped>
.car-seat-plan {
  position: relative;
  isolation: isolate;
  display: grid;
  align-content: space-between;
  width: calc(100% - 16px);
  max-width: 206px;
  min-height: 254px;
  margin-inline: auto;
  padding: 14px 10px 12px;
  border: 2px solid var(--color-line);
  border-radius: 43px 43px 25px 25px;
  background: var(--color-wash);
}

.car-wheels {
  position: absolute;
  display: flex;
  justify-content: space-between;
  inset-inline: -12px;
  pointer-events: none;
  z-index: -1;
}

.car-wheels--front { top: 35px; }
.car-wheels--rear { bottom: 32px; }

.car-wheels::before,
.car-wheels::after {
  content: '';
  width: 14px;
  height: 27px;
  border-radius: 4px;
  background: var(--color-control);
  box-shadow: inset 0 0 0 1px var(--color-line);
}

.car-lights {
  display: flex;
  justify-content: space-between;
  margin-inline: 12px;
}

.car-lights--front {
  color: #f2f7f3;
  margin-bottom: 22px;
}

.car-lights--rear {
  color: #ef7773;
  margin-top: 19px;
}

.car-lights::before,
.car-lights::after {
  content: '';
  width: 19px;
  height: 5px;
  border-radius: 6px;
  background: currentColor;
}

.car-cabin {
  position: relative;
  display: grid;
  gap: 6px;
  padding: 19px 7px 7px;
  border-radius: 21px 21px 13px 13px;
  background: var(--color-surface);
}

.car-cabin::before {
  content: '';
  position: absolute;
  top: 7px;
  left: 25%;
  width: 19px;
  height: 5px;
  border-radius: 6px;
  transform: translateX(-50%);
  background: #111315;
}
</style>
