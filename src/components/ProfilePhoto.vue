<script setup>
import { computed, nextTick, onBeforeUnmount, ref, useId } from 'vue';
import Icon from '../Icon.vue';
import AppButton from './ui/AppButton.vue';
import { readPhoto } from '../photos.js';

const props = defineProps({ photo: String, accountId: Number, save: Function, actionTarget: Object });
const emit = defineEmits(['saved']);
const fileInput = ref(null);
const editButton = ref(null);
const cancelButton = ref(null);
const cropControl = ref(null);
const cropHelpId = useId();
function choosePhoto() {
  if (!pending.value) fileInput.value?.click();
}
const source = ref('');
const image = ref(null);
const zoom = ref(1);
const horizontal = ref(50);
const vertical = ref(50);
const error = ref('');
const loading = ref(false);
const saving = ref(false);
const adjusted = ref(false);
const editingSavedPhoto = ref(false);
const pending = computed(() => loading.value || saving.value);
const pointers = new Map();
let saveTimer;
let currentSave;
const crop = computed(() => {
  if (!image.value) return null;
  const size = Math.min(image.value.naturalWidth, image.value.naturalHeight) / zoom.value;
  return { size, x: (image.value.naturalWidth - size) * horizontal.value / 100,
    y: (image.value.naturalHeight - size) * vertical.value / 100 };
});
const editorStyle = computed(() => {
  const { naturalWidth, naturalHeight } = image.value;
  const aspect = Math.min(naturalWidth, naturalHeight) / Math.max(naturalWidth, naturalHeight);
  return { '--crop-diameter': `${Math.min(96 * aspect, 62.5)}%` };
});
const previewStyle = computed(() => {
  if (!crop.value) return {};
  const { size, x, y } = crop.value;
  return { width: `${image.value.naturalWidth / size * 100}%`, maxWidth: 'none',
    left: `${-x / size * 100}%`, top: `${-y / size * 100}%` };
});

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function adjustCrop(nextZoom, from, to = from) {
  const { size, x, y } = crop.value;
  const { naturalWidth, naturalHeight } = image.value;
  const nextSize = Math.min(naturalWidth, naturalHeight) / nextZoom;
  const maxX = naturalWidth - nextSize;
  const maxY = naturalHeight - nextSize;
  const nextX = clamp(x + (from.x - to.x) * size + to.x * (size - nextSize), 0, maxX);
  const nextY = clamp(y + (from.y - to.y) * size + to.y * (size - nextSize), 0, maxY);
  if (nextZoom === zoom.value && nextX === x && nextY === y) return;
  zoom.value = nextZoom;
  horizontal.value = maxX ? nextX / maxX * 100 : 50;
  vertical.value = maxY ? nextY / maxY * 100 : 50;
  adjusted.value = true;
}

function cropPoint(event) {
  const bounds = event.currentTarget.getBoundingClientRect();
  return {
    x: (event.clientX - bounds.left) / bounds.width,
    y: (event.clientY - bounds.top) / bounds.height
  };
}

function gesture() {
  const [first, second] = pointers.values();
  if (!second) return { center: first, distance: 0 };
  return {
    center: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
    distance: Math.hypot(first.x - second.x, first.y - second.y)
  };
}

function startGesture(event) {
  if (pending.value || event.button !== 0 || pointers.size >= 2) return;
  const point = cropPoint(event);
  if (Math.hypot(point.x - 0.5, point.y - 0.5) > 0.5) return;
  clearTimeout(saveTimer);
  pointers.set(event.pointerId, point);
  event.currentTarget.setPointerCapture(event.pointerId);
}

function moveGesture(event) {
  if (!pointers.has(event.pointerId)) return;
  const previous = gesture();
  pointers.set(event.pointerId, cropPoint(event));
  const current = gesture();
  const multiplier = previous.distance > 0.001 ? current.distance / previous.distance : 1;
  adjustCrop(clamp(zoom.value * multiplier, 1, 4), previous.center, current.center);
}

function endGesture(event) {
  if (pointers.delete(event.pointerId) && !pointers.size && adjusted.value && !editingSavedPhoto.value) persist();
}

function scheduleSave() {
  clearTimeout(saveTimer);
  if (adjusted.value && !pointers.size && !editingSavedPhoto.value) saveTimer = setTimeout(() => persist(), 300);
}

function zoomWithWheel(event) {
  if (pending.value || pointers.size) return;
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? event.currentTarget.clientHeight : 1;
  adjustCrop(clamp(zoom.value * Math.exp(-event.deltaY * unit * 0.002), 1, 4), cropPoint(event));
  scheduleSave();
}

function zoomWithSlider(event) {
  if (pending.value || pointers.size) {
    event.target.value = zoom.value;
    return;
  }
  adjustCrop(Number(event.target.value), { x: 0.5, y: 0.5 });
}

const arrowOffsets = {
  ArrowLeft: { x: -0.03, y: 0 },
  ArrowRight: { x: 0.03, y: 0 },
  ArrowUp: { x: 0, y: -0.03 },
  ArrowDown: { x: 0, y: 0.03 }
};

function moveWithKeys(event) {
  if (!Object.hasOwn(arrowOffsets, event.key)) return;
  event.preventDefault();
  if (pending.value || pointers.size) return;
  const { x, y } = arrowOffsets[event.key];
  adjustCrop(zoom.value, { x: 0, y: 0 }, { x, y });
  scheduleSave();
}

function reset() {
  clearTimeout(saveTimer);
  pointers.clear();
  adjusted.value = false;
  editingSavedPhoto.value = false;
  source.value = '';
  image.value = null;
  error.value = '';
}

async function edit(src) {
  loading.value = true;
  error.value = '';
  image.value = null;
  try {
    const loaded = new Image();
    await new Promise((resolve, reject) => { loaded.onload = resolve; loaded.onerror = reject; loaded.src = src; });
    image.value = loaded;
    source.value = src;
    zoom.value = 1;
    horizontal.value = vertical.value = 50;
  } catch {
    error.value = 'Das Foto konnte nicht gelesen werden. Wähle ein anderes Bild.';
  } finally {
    loading.value = false;
  }
}

async function editSavedPhoto() {
  editingSavedPhoto.value = true;
  await edit(props.photo);
  await nextTick();
  (cropControl.value ?? cancelButton.value?.$el)?.focus();
}

async function select(event) {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file || loading.value) return;
  loading.value = true;
  try {
    // A debounced crop save can start while the file picker is open.
    await currentSave;
    reset();
    await edit(await readPhoto(file));
  } catch (cause) {
    error.value = cause.message;
  } finally {
    loading.value = false;
  }
  if (image.value) await persist();
}

async function getCropPhoto() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = Math.min(512, Math.max(1, Math.round(crop.value.size)));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Bildverarbeitung nicht verfügbar.');
  const { x, y, size } = crop.value;
  context.drawImage(image.value, x, y, size, size, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Das Foto konnte nicht gespeichert werden.');
  return readPhoto(blob);
}
function persist(remove = false) {
  if (pending.value) return;
  clearTimeout(saveTimer);
  adjusted.value = false;
  saving.value = true;
  currentSave = saveCrop(remove);
  return currentSave;
}

async function saveCrop(remove) {
  error.value = '';
  try {
    await props.save(remove ? '' : await getCropPhoto(), props.accountId);
    if (remove) reset();
    emit('saved');
  } catch (cause) {
    error.value = cause.message;
  } finally {
    saving.value = false;
  }
}

async function finish() {
  if (adjusted.value) {
    await persist();
    if (error.value) {
      if (editingSavedPhoto.value) adjusted.value = true;
      return;
    }
  }
  closeEditor();
}

async function closeEditor() {
  reset();
  await nextTick();
  editButton.value?.$el.focus();
}

onBeforeUnmount(() => {
  if (adjusted.value && !editingSavedPhoto.value) persist();
  clearTimeout(saveTimer);
});
defineExpose({ choosePhoto, get pending() { return pending.value || (adjusted.value && !editingSavedPhoto.value); } });
</script>

<template>
  <fieldset class="min-w-0 border-0 p-0" :disabled="loading">
    <legend class="sr-only">Profilfoto</legend>
    <input ref="fileInput" type="file" class="hidden" aria-label="Profilfoto auswählen" accept="image/jpeg,image/png,image/webp" @change="select">
    <div v-if="image" class="mt-4 grid max-w-sm gap-3">
      <div class="relative grid aspect-square place-items-center overflow-hidden rounded-xl bg-surface" :style="editorStyle">
        <div class="crop-image pointer-events-none absolute inset-0 grid place-items-center" aria-hidden="true">
          <div class="relative aspect-square w-(--crop-diameter)">
            <img :src="source" alt="" draggable="false" class="absolute" :style="previewStyle">
          </div>
        </div>
        <div ref="cropControl" class="relative aspect-square w-(--crop-diameter) touch-none select-none rounded-full
            cursor-grab ring-1 ring-white/70 active:cursor-grabbing focus-visible:outline-2
            focus-visible:outline-offset-2 focus-visible:outline-brand"
          role="group" tabindex="0" aria-label="Profilfoto-Ausschnitt" :aria-describedby="cropHelpId" data-no-horizontal-swipe
          @pointerdown="startGesture" @pointermove="moveGesture"
          @pointerup="endGesture" @pointercancel="endGesture" @lostpointercapture="endGesture"
          @wheel.prevent="zoomWithWheel" @keydown="moveWithKeys"></div>
      </div>
      <p :id="cropHelpId" class="text-[13px] text-muted">
        Ziehen zum Verschieben. Zoomen mit zwei Fingern oder Mausrad.
        <span class="sr-only">Mit den Pfeiltasten lässt sich das Foto ebenfalls verschieben.</span>
      </p>
      <label class="grid gap-1 text-[13px]">Vergrösserung
        <input :value="zoom" type="range" min="1" max="4" step="0.01"
          @input="zoomWithSlider" @change="scheduleSave">
      </label>
    </div>
    <p v-if="pending" class="sr-only" role="status">Profilfoto wird aktualisiert…</p>
    <p v-if="error" role="alert" class="text-[13px] text-danger">{{ error }}</p>
    <div v-if="photo || image || error" class="flex flex-wrap gap-2" :class="{ 'mt-2': !actionTarget || image || error }">
      <Teleport :to="actionTarget" :disabled="!actionTarget">
        <AppButton v-if="photo && !image && !editingSavedPhoto" ref="editButton" variant="plain" class="w-11 shrink-0 px-0!" :disabled="pending"
          aria-label="Ausschnitt bearbeiten" title="Ausschnitt bearbeiten" @click="editSavedPhoto">
          <Icon name="edit" />
        </AppButton>
        <AppButton v-if="photo && !editingSavedPhoto" variant="plain" class="w-11 shrink-0 px-0!" :disabled="pending"
          aria-label="Foto entfernen" title="Foto entfernen" @click="persist(true)">
          <Icon name="trash" />
        </AppButton>
      </Teleport>
      <AppButton v-if="image && error && !editingSavedPhoto" variant="soft" :disabled="pending" @click="persist()">Erneut versuchen</AppButton>
      <AppButton v-if="editingSavedPhoto" ref="cancelButton" variant="plain" :disabled="pending" @click="closeEditor">Abbrechen</AppButton>
      <AppButton v-if="image || (error && !editingSavedPhoto)" variant="plain" :disabled="pending" @click="finish">Fertig</AppButton>
    </div>
  </fieldset>
</template>

<style scoped>
.crop-image {
  mask-image: radial-gradient(circle closest-side, black var(--crop-diameter), rgb(0 0 0 / 35%) var(--crop-diameter));
}
</style>
