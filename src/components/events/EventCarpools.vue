<script setup>
import { computed, nextTick, ref, watch } from 'vue';
import Icon from '../../Icon.vue';
import AppButton from '../ui/AppButton.vue';
import AppDropdown from '../ui/AppDropdown.vue';
import FormField from '../ui/FormField.vue';
import TimeField from '../ui/TimeField.vue';

const props = defineProps({
  event: { type: Object, required: true },
  memberId: { type: Number, required: true },
  save: { type: Function, required: true }
});

const view = ref('start');
const formTitle = ref(null);
const form = ref('');
const draft = ref({});
const busy = ref(false);
const problem = ref('');
const feedback = ref('');

const cars = computed(() => props.event.carpools ?? []);
const requests = computed(() => props.event.carpoolRequests ?? []);
const ownCar = computed(() => cars.value.find(car => car.id === props.memberId));
const ride = computed(() => cars.value.find(car => car.passengers.some(person => person.id === props.memberId)));
const myStop = computed(() => ride.value?.passengers.find(person => person.id === props.memberId));
const ownRequest = computed(() => requests.value.find(request => request.id === props.memberId));
const canChange = computed(() => props.event.carpoolsOpen && (props.event.mine || props.event.status === 'Going'));
const free = car => car.seats - car.passengers.length;
const freeSeats = computed(() => cars.value.reduce((total, car) => total + free(car), 0));
const savedRole = computed(() => ownCar.value ? 'drive' : ride.value || ownRequest.value ? 'ride' : '');
const visibleView = computed(() => canChange.value ? savedRole.value || view.value : 'start');
const plannedCars = computed(() => cars.value.filter(car => car.departure || car.passengers.length));
const visibleCars = computed(() => {
  if (visibleView.value === 'drive') return ownCar.value ? [ownCar.value] : [];
  return visibleView.value === 'ride' ? cars.value : plannedCars.value;
});
const canRequest = computed(() => canChange.value && !ownCar.value && !ride.value);
const canPlan = computed(() => canChange.value && ownCar.value && free(ownCar.value) > 0);
const availablePeople = computed(() => {
  const booked = new Set(cars.value.flatMap(car => [car.id, ...car.passengers.map(person => person.id)]));
  const participants = [...(props.event.hosts ?? []), ...(props.event.guests ?? []).filter(person => person.status === 'Going')];
  return [...new Map(participants.map(person => [person.id, person])).values()].filter(person =>
    person.id !== props.memberId && !booked.has(person.id) &&
    !requests.value.some(request => request.id === person.id && request.driverId && request.driverId !== props.memberId));
});
const driverOptions = computed(() => [
  { value: null, label: 'Egal mit wem' },
  ...cars.value.map(car => ({ value: car.id, label: car.driver }))
]);
const pickupOptions = [
  { value: false, label: 'Fahrer schlägt Ort vor' },
  { value: true, label: 'Wunschort angeben' }
];
const seatOptions = computed(() => [1, 2, 3, 4].map(value => ({
  value, label: String(value), disabled: value < (ownCar.value?.passengers.length ?? 0)
})));
const planOptions = [
  { value: false, label: 'Plane ich später' },
  { value: true, label: 'Stopps jetzt planen' }
];
const passengerOptions = computed(() =>
  availablePeople.value.map(person => ({ value: person.id, label: person.name })));
const driverName = id => cars.value.find(car => car.id === id)?.driver;
const sortedPassengers = car => [...car.passengers].sort((a, b) =>
  (a.pickupTime ?? '99:99').localeCompare(b.pickupTime ?? '99:99'));
const legacyTrip = car => [car?.departure, car?.meetingPoint].filter(Boolean).join(' · ');
const pickupDetails = person => [person?.pickupTime, person?.pickupPlace].filter(Boolean).join(' · ');
const title = computed(() => ({
  request: 'Mitfahrt suchen',
  offer: ownCar.value ? 'Plätze ändern' : 'Auto anbieten',
  stop: draft.value.edit ? 'Stopp ändern' : draft.value.plan ? 'Stopp planen' : 'Mitnehmen'
}[form.value]));

function openForm(kind, values = {}, focus = true) {
  form.value = kind;
  draft.value = values;
  problem.value = '';
  if (focus) void nextTick(() => formTitle.value?.focus());
}

function openRequest(driverId = ownRequest.value?.driverId ?? null, focus = true) {
  const place = ownRequest.value?.pickupPlace ?? '';
  openForm('request', { driverId, pickupPlace: place, wantsPlace: Boolean(place) }, focus);
}

function closeForm() {
  form.value = '';
  problem.value = '';
}

watch([visibleView, savedRole], ([role]) => {
  closeForm();
  if (role === 'ride' && !savedRole.value) openRequest(null, false);
  if (role === 'drive' && !savedRole.value) openOffer(false);
});

function openOffer(focus = true) {
  openForm('offer', { seats: ownCar.value?.seats ?? 4, planNow: false }, focus);
}

function openStop(person = null, edit = false) {
  openForm('stop', {
    passengerId: person?.id ?? null, pickupPlace: person?.pickupPlace ?? '',
    pickupTime: person?.pickupTime ?? '', plan: !person, edit
  });
}

function selectPassenger(id) {
  draft.value.passengerId = id;
  draft.value.pickupPlace = requests.value.find(request => request.id === id)?.pickupPlace ?? '';
}

async function change(values, message = '', afterSave) {
  if (busy.value || !canChange.value) return;
  busy.value = true;
  problem.value = '';
  feedback.value = '';
  try {
    await props.save(values);
    closeForm();
    feedback.value = message;
    await afterSave?.();
  } catch (error) {
    problem.value = error.message;
  } finally {
    busy.value = false;
  }
}

function submit() {
  const values = draft.value;
  if (form.value === 'request') {
    if (values.wantsPlace && !values.pickupPlace.trim()) {
      problem.value = 'Gib einen Abholort an.';
      return;
    }
    return change({ action: 'request', driverId: values.driverId, pickupPlace: values.wantsPlace ? values.pickupPlace : '' },
      '', () => { view.value = 'start'; });
  }
  if (form.value === 'offer') {
    return change({ action: 'offer', seats: values.seats }, '', async () => {
      view.value = 'start';
      await nextTick();
      if (values.planNow && canPlan.value && availablePeople.value.length) openStop();
    });
  }
  if (form.value === 'stop') {
    if (values.plan && !availablePeople.value.some(person => person.id === values.passengerId)) {
      problem.value = 'Wähle eine Person aus.';
      return;
    }
    if (values.plan && !values.pickupPlace.trim()) {
      problem.value = 'Gib einen Abholort an.';
      return;
    }
    return change({ action: 'take', passengerId: values.passengerId,
      pickupPlace: values.pickupPlace, pickupTime: values.pickupTime || null }, 'Abholung gespeichert.');
  }
}
</script>

<template>
  <section v-if="event.carpoolsOpen || plannedCars.length" class="mt-6 rounded-2xl bg-panel p-3" aria-label="Fahrgemeinschaften">
    <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h3 class="m-0 flex items-center gap-2 font-bold"><Icon name="car" /> Fahrgemeinschaften</h3>
      <span v-if="cars.length" class="text-xs text-muted">{{ cars.length }} {{ cars.length === 1 ? 'Auto' : 'Autos' }} · {{ freeSeats }} frei</span>
    </div>

    <div v-if="canChange" class="role-choices mb-3 grid" :data-role="visibleView" role="group" aria-label="Rolle in der Fahrgemeinschaft">
      <div class="role-choice min-w-0" :inert="visibleView === 'drive'">
        <AppButton class="flex w-full items-center gap-1.5 text-left whitespace-nowrap focus-visible:-outline-offset-2 max-[380px]:gap-1 max-[380px]:px-2"
          :class="{ 'disabled:cursor-default': savedRole && !busy }" :aria-expanded="visibleView === 'ride'" :disabled="busy || Boolean(savedRole)" @click="view = visibleView === 'ride' ? 'start' : 'ride'">
          <Icon name="seat" class="size-6 shrink-0 max-[380px]:size-4" /> Mitfahren
        </AppButton>
      </div>
      <div class="role-choice min-w-0" :inert="visibleView === 'ride'">
        <AppButton class="flex w-full items-center gap-1.5 text-left whitespace-nowrap focus-visible:-outline-offset-2 max-[380px]:gap-1 max-[380px]:px-2"
          :class="{ 'disabled:cursor-default': savedRole && !busy }" :aria-expanded="visibleView === 'drive'" :disabled="busy || Boolean(savedRole)" @click="view = visibleView === 'drive' ? 'start' : 'drive'">
          <Icon name="car" class="size-6 shrink-0 max-[380px]:size-4" /> {{ ownCar ? 'Mein Auto' : 'Auto anbieten' }}
        </AppButton>
      </div>
    </div>
    <p v-else-if="event.carpoolsOpen" class="my-2 text-sm text-muted">Wähle «Dabei», um mitzufahren oder ein Auto anzubieten.</p>

    <template v-if="visibleView === 'ride'">
      <div v-if="ride || ownRequest" class="mb-3 rounded-xl border border-line bg-wash px-3 pt-3">
        <strong>{{ ride ? 'Du fährst mit ' + ride.driver : 'Du suchst einen Platz' }}</strong>
        <p class="m-0 text-sm text-muted">
          {{ ride ? pickupDetails(myStop) || legacyTrip(ride) || 'Abholort offen' : ownRequest.pickupPlace || 'Abholort offen' }}
          <template v-if="!ride && driverName(ownRequest.driverId)"> · Wunsch: {{ driverName(ownRequest.driverId) }}</template>
        </p>
        <div class="mt-1 flex flex-wrap gap-x-6">
          <AppButton v-if="ownRequest" variant="plain" class="px-0!" :disabled="busy" @click="openRequest()">Bearbeiten</AppButton>
          <AppButton variant="danger-plain" class="px-0!" :disabled="busy"
            @click="change({ action: 'leave' }, ride ? 'Platz freigegeben.' : '')">
            {{ ride ? 'Platz freigeben' : 'Zurückziehen' }}
          </AppButton>
        </div>
      </div>
    </template>

    <template v-if="visibleView === 'drive' && ownCar">
      <div class="mb-3 rounded-xl border border-line bg-wash px-3 pt-3">
        <strong>Du fährst</strong>
        <div class="mt-1 flex flex-wrap gap-x-6">
          <AppButton variant="plain" class="px-0!" :disabled="busy" @click="openOffer()">Plätze ändern</AppButton>
          <AppButton variant="danger-plain" class="px-0!" :disabled="busy" @click="change({ action: 'withdraw' })">Auto zurückziehen</AppButton>
        </div>
      </div>
      <h4 class="mb-1 font-bold">Wer braucht einen Platz?</h4>
      <ul v-if="requests.length" class="mb-3 grid list-none gap-2 p-0">
        <li v-for="request in requests" :key="request.id" class="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface p-3">
          <div class="min-w-0 wrap-anywhere">
            <strong>{{ request.name }}</strong>
            <p class="m-0 text-sm text-muted">{{ request.pickupPlace || 'Abholort offen' }}<template v-if="driverName(request.driverId)"> · Wunsch: {{ driverName(request.driverId) }}</template></p>
          </div>
          <AppButton v-if="canPlan && (!request.driverId || request.driverId === memberId)" :disabled="busy" @click="openStop(request)">
            Mitnehmen
          </AppButton>
        </li>
      </ul>
      <p v-else class="mt-0 mb-6 text-xs text-muted">Keine offenen Mitfahrwünsche.</p>
    </template>

    <form v-if="canChange && form" class="mb-3 grid gap-3 border-t border-line pt-3" @submit.prevent="submit">
      <h4 ref="formTitle" tabindex="-1" class="m-0 font-bold">{{ title }}</h4>
      <template v-if="form === 'request'">
        <AppDropdown v-model="draft.driverId" label="Mit wem?" :options="driverOptions" />
        <AppDropdown v-model="draft.wantsPlace" label="Abholung" :options="pickupOptions" />
        <FormField v-if="draft.wantsPlace" class="!my-0">Wunschort<input v-model="draft.pickupPlace" required maxlength="100"></FormField>
        <AppButton type="submit" :disabled="busy">{{ ownRequest ? 'Speichern' : 'Mitfahrt anfragen' }}</AppButton>
      </template>
      <template v-else-if="form === 'offer'">
        <AppDropdown v-model="draft.seats" label="Mitfahrplätze" :options="seatOptions" />
        <AppDropdown v-if="!ownCar" v-model="draft.planNow" label="Abholplan" :options="planOptions" />
        <AppButton type="submit" :disabled="busy">{{ ownCar ? 'Speichern' : 'Auto anbieten' }}</AppButton>
      </template>
      <template v-else-if="form === 'stop'">
        <AppDropdown v-if="draft.plan" :model-value="draft.passengerId" label="Person" :options="passengerOptions"
          @update:model-value="selectPassenger" />
        <strong v-else>{{ ownCar?.passengers.find(person => person.id === draft.passengerId)?.name || requests.find(person => person.id === draft.passengerId)?.name }}</strong>
        <FormField class="!my-0">Abholort<input v-model="draft.pickupPlace" :required="draft.plan" maxlength="100"></FormField>
        <TimeField v-model="draft.pickupTime" label="Abholzeit (optional)" class="m-0!" />
        <AppButton type="submit" :disabled="busy">{{ draft.plan || draft.edit ? 'Stopp speichern' : 'Platz zusagen' }}</AppButton>
      </template>
      <AppButton v-if="savedRole" variant="plain" :disabled="busy" @click="closeForm">Abbrechen</AppButton>
      <p v-if="problem" role="alert" class="m-0 text-sm text-danger">{{ problem }}</p>
    </form>

    <template v-if="visibleCars.length">
      <h4 class="mb-2 font-bold">{{ { start: 'Geplante Fahrten', ride: 'Wer fährt?', drive: 'Meine Abholstopps' }[visibleView] }}</h4>
      <ul class="m-0 grid list-none gap-2 p-0">
        <li v-for="car in visibleCars" :key="car.id" class="min-w-0 rounded-xl bg-surface p-3">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div class="min-w-0 wrap-anywhere">
              <strong>{{ car.nickname || car.driver }}</strong>
              <p v-if="car.nickname" class="m-0 text-sm text-muted">{{ car.driver }}</p>
              <p v-if="legacyTrip(car)" class="m-0 text-sm text-muted">{{ legacyTrip(car) }}</p>
            </div>
            <span class="rounded-lg bg-control px-2 py-1 text-xs text-muted">{{ free(car) ? free(car) + ' frei' : 'Voll' }}</span>
          </div>
          <ul v-if="car.passengers.length" class="mt-2 list-none space-y-1 border-l-2 border-line pl-2">
            <li v-for="person in sortedPassengers(car)" :key="person.id" class="text-sm wrap-anywhere"
              :class="visibleView === 'drive' ? 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2' : ''">
              <div v-if="visibleView === 'drive'" class="min-w-0 py-1">
                <strong>{{ person.name }}</strong>
                <div v-if="person.pickupPlace || person.pickupTime || !legacyTrip(car)" class="text-xs text-muted">
                  <span v-if="person.pickupPlace || !legacyTrip(car)">{{ person.pickupPlace || 'Abholort offen' }}</span>
                  <time v-if="person.pickupTime" :datetime="person.pickupTime" class="whitespace-nowrap tabular-nums">
                    {{ person.pickupPlace || !legacyTrip(car) ? ' · ' : '' }}{{ person.pickupTime }} Uhr
                  </time>
                </div>
              </div>
              <span v-else><strong>{{ person.name }}</strong><span v-if="pickupDetails(person) || !legacyTrip(car)" class="text-muted"> · {{ pickupDetails(person) || 'Abholort offen' }}</span></span>
              <AppButton v-if="visibleView === 'drive'" variant="plain" class="grid w-11 place-items-center px-0!" :disabled="busy"
                :aria-label="'Stopp ändern für ' + person.name" title="Stopp ändern" @click="openStop(person, true)">
                <Icon name="edit" class="size-4!" />
              </AppButton>
            </li>
          </ul>
          <p v-else-if="!legacyTrip(car)" class="my-1 text-sm text-muted">Noch keine Stopps</p>
          <AppButton v-if="visibleView === 'ride' && canRequest && free(car)" variant="soft" class="mt-2" :disabled="busy"
            @click="openRequest(car.id)">Bei {{ car.driver }} anfragen</AppButton>
          <AppButton v-if="visibleView === 'drive' && canPlan && availablePeople.length" variant="soft" class="mt-2" :disabled="busy"
            @click="openStop()">+ Stopp planen</AppButton>
        </li>
      </ul>
    </template>
    <p v-else-if="visibleView === 'ride'" class="my-2 text-sm text-muted">Noch keine Autos angeboten.</p>
    <p v-if="problem && !form" role="alert" class="mb-0 text-sm text-danger">{{ problem }}</p>
    <p v-if="feedback" role="status" class="mb-0 text-sm text-muted">{{ feedback }}</p>
  </section>
</template>

<style scoped>
.role-choices {
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  column-gap: 0.5rem;
}

.role-choices[data-role='ride'] {
  grid-template-columns: minmax(0, 1fr) minmax(0, 0fr);
  column-gap: 0;
}

.role-choices[data-role='drive'] {
  grid-template-columns: minmax(0, 0fr) minmax(0, 1fr);
  column-gap: 0;
}

.role-choice {
  overflow: clip;
}

.role-choice[inert] {
  opacity: 0;
}

@media (prefers-reduced-motion: no-preference) {
  .role-choices {
    transition: grid-template-columns 280ms cubic-bezier(0.16, 1, 0.3, 1),
      column-gap 280ms cubic-bezier(0.16, 1, 0.3, 1);
  }

  .role-choice {
    transition: opacity 160ms ease-out;
  }
}
</style>
