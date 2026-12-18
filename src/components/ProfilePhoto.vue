<script setup>
import { computed, ref } from 'vue';
import AppButton from './ui/AppButton.vue';
import { readPhoto } from '../photos.js';

const props = defineProps({ photo: String, accountId: Number, save: Function });
const emit = defineEmits(['saved']);
const fileInput = ref(null);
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
const pending = computed(() => loading.value || saving.value);
const crop = computed(() => {
  if (!image.value) return null;
  const size = Math.min(image.value.naturalWidth, image.value.naturalHeight) / zoom.value;
  return { size, x: (image.value.naturalWidth - size) * horizontal.value / 100,
    y: (image.value.naturalHeight - size) * vertical.value / 100 };
});
const previewStyle = computed(() => {
  if (!crop.value) return {};
  const { size, x, y } = crop.value;
  return { width: `${image.value.naturalWidth / size * 100}%`, maxWidth: 'none',
    left: `${-x / size * 100}%`, top: `${-y / size * 100}%` };
});
function reset() {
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

async function select(event) {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file) return;
  loading.value = true;
  reset();
  try {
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
async function persist(remove = false) {
  if (pending.value) return;
  saving.value = true;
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
defineExpose({ choosePhoto, get pending() { return pending.value; } });
</script>

<template>
  <fieldset class="min-w-0 border-0 p-0" :disabled="pending">
    <legend class="sr-only">Profilfoto</legend>
    <input ref="fileInput" type="file" class="hidden" aria-label="Profilfoto auswählen" accept="image/jpeg,image/png,image/webp" @change="select">
    <p v-if="pending" class="my-2 text-sm text-muted" role="status">Profilfoto wird aktualisiert…</p>
    <div v-if="image" class="mt-4 grid max-w-sm gap-3">
      <div class="relative mx-auto size-48 overflow-hidden rounded-full bg-wash" role="img" aria-label="Vorschau des Profilfoto-Ausschnitts">
        <img :src="source" alt="" class="absolute" :style="previewStyle">
      </div>
      <label class="grid gap-1 text-[13px]">Vergrösserung<input v-model.number="zoom" type="range" min="1" max="4" step="0.01" @change="persist()"></label>
      <label class="grid gap-1 text-[13px]">Horizontaler Ausschnitt<input v-model.number="horizontal" type="range" min="0" max="100" @change="persist()"></label>
      <label class="grid gap-1 text-[13px]">Vertikaler Ausschnitt<input v-model.number="vertical" type="range" min="0" max="100" @change="persist()"></label>
    </div>
    <p v-if="error" role="alert" class="text-[13px] text-danger">{{ error }}</p>
    <div v-if="photo || image || error" class="mt-2 flex flex-wrap gap-2">
      <AppButton v-if="photo && !image" variant="soft" @click="edit(photo)">Ausschnitt bearbeiten</AppButton>
      <AppButton v-if="photo" variant="plain" @click="persist(true)">Foto entfernen</AppButton>
      <AppButton v-if="image && error" variant="soft" @click="persist()">Erneut versuchen</AppButton>
      <AppButton v-if="image || error" variant="plain" @click="reset">Fertig</AppButton>
    </div>
  </fieldset>
</template>
