<script setup>
import { onMounted, ref } from 'vue';
import AppSheet from './ui/AppSheet.vue';
import AppButton from './ui/AppButton.vue';
import { readPhoto } from '../photos.js';

const props = defineProps({ group: Object, ratio: Number, api: Function });
const emit = defineEmits(['saved', 'close']);
const sheet = ref(null), canvas = ref(null), picker = ref(null);
const ready = ref(false), busy = ref(false), error = ref(''), zoom = ref(1);
let image, drag, x, y, scale, request = 0;

onMounted(() => {
  sheet.value.showModal();
  if (props.group.photo) load(props.group.photo);
});

async function load(source) {
  const id = ++request;
  ready.value = false;
  error.value = '';
  try {
    const next = new Image();
    next.src = source;
    await next.decode();
    if (id !== request || !canvas.value) return;
    image = next;
    const c = canvas.value;
    c.width = 1440;
    c.height = Math.round(c.width / props.ratio);
    scale = Math.max(c.width / image.width, c.height / image.height);
    x = image.width / 2;
    y = image.height / 2;
    zoom.value = 1;
    ready.value = true;
    draw();
  } catch {
    if (id === request) error.value = 'Das Bild konnte nicht geladen werden.';
  } finally {
    if (source.startsWith('blob:')) URL.revokeObjectURL(source);
  }
}

function choose(event) {
  const file = event.target.files[0];
  event.target.value = '';
  if (file) load(URL.createObjectURL(file));
}

function draw() {
  const c = canvas.value;
  const w = c.width / (scale * zoom.value), h = c.height / (scale * zoom.value);
  x = Math.max(w/2, Math.min(image.width-w/2, x));
  y = Math.max(h/2, Math.min(image.height-h/2, y));
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.drawImage(image, x-w/2, y-h/2, w, h, 0, 0, c.width, c.height);
}

function start(event) {
  if (!event.isPrimary || busy.value) return;
  canvas.value.setPointerCapture(event.pointerId);
  drag = { x: event.clientX, y: event.clientY, id: event.pointerId };
}
function move(event) {
  if (drag?.id !== event.pointerId) return;
  const factor = canvas.value.width / canvas.value.clientWidth / (scale * zoom.value);
  x += (drag.x - event.clientX) * factor;
  y += (drag.y - event.clientY) * factor;
  drag.x = event.clientX;
  drag.y = event.clientY;
  draw();
}

async function save() {
  busy.value = true;
  error.value = '';
  try {
    const blob = await new Promise(resolve => canvas.value.toBlob(resolve, 'image/jpeg', 0.9));
    if (!blob) throw new Error('Bild konnte nicht gespeichert werden.');
    const photo = await readPhoto(blob);
    const updated = await props.api('/admin/groups/' + encodeURIComponent(props.group.id), 'PATCH', { photo });
    emit('saved', updated);
    sheet.value?.close();
  } catch (problem) {
    error.value = problem.message;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <AppSheet ref="sheet" @close="emit('close')">
    <template #title>Titelbild bearbeiten</template>
    <div class="grid gap-3">
      <input ref="picker" hidden type="file" accept="image/jpeg,image/png,image/webp" @change="choose">
      <AppButton class="justify-self-start" variant="soft" :disabled="busy" @click="picker.click()">Foto auswählen</AppButton>
      <div v-show="ready" class="crop-frame">
        <canvas ref="canvas" class="w-full cursor-grab touch-none"
          @pointerdown="start" @pointermove="move" @lostpointercapture="drag = null" />
      </div>
      <label v-if="ready" class="hidden gap-2 text-sm sm:grid">Zoom
        <input v-model.number="zoom" type="range" min="1" max="4" step=".01" :disabled="busy" @input="draw">
      </label>
      <p v-if="error" role="alert" class="text-danger">{{ error }}</p>
      <div class="flex justify-end gap-2">
        <AppButton variant="plain" :disabled="busy" @click="sheet.close()">Abbrechen</AppButton>
        <AppButton :disabled="busy || !ready" @click="save">{{ busy ? 'Speichert …' : 'Speichern' }}</AppButton>
      </div>
    </div>
  </AppSheet>
</template>

<style scoped>
.crop-frame { position: relative; overflow: hidden; border-radius: 16px; }
.crop-frame canvas { display: block; }
.crop-frame::after {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  background:
    linear-gradient(#ffffff9c 0 0) 33.333% 0 / 1px 100%,
    linear-gradient(#ffffff9c 0 0) 66.667% 0 / 1px 100%,
    linear-gradient(#ffffff9c 0 0) 0 33.333% / 100% 1px,
    linear-gradient(#ffffff9c 0 0) 0 66.667% / 100% 1px;
  background-repeat: no-repeat;
  filter: drop-shadow(0 0 1px #0008);
}
</style>
