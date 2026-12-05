<script setup>
import { computed, nextTick, ref, useId, watch } from 'vue';
import Icon from '../../Icon.vue';

const props = defineProps({
  label: { type: String, required: true },
  options: { type: Array, required: true },
  modelValue: { required: true },
  placeholder: { type: String, default: 'Auswählen' },
  disabled: Boolean
});
const emit = defineEmits(['update:modelValue']);
const id = useId();
const open = ref(false);
const root = ref(null);
const trigger = ref(null);
const selected = computed(() => props.options.find(option => option.value === props.modelValue));

function toggle() {
  open.value = !open.value;
  trigger.value.focus();
}

function close() {
  trigger.value.focus();
  open.value = false;
}

function select(value) {
  close();
  if (value !== props.modelValue) emit('update:modelValue', value);
}

function dismissOnFocusOut(event) {
  // Pointer interaction can briefly blur the trigger without moving focus to another element.
  if (event.relatedTarget && !root.value.contains(event.relatedTarget)) open.value = false;
}

watch(open, (isOpen, _, onCleanup) => {
  if (!isOpen) return;
  const dismissOutside = event => {
    if (!event.composedPath().includes(root.value)) open.value = false;
  };
  document.addEventListener('pointerdown', dismissOutside, true);
  onCleanup(() => document.removeEventListener('pointerdown', dismissOutside, true));
});

async function move(direction) {
  if (props.disabled) return;
  open.value = true;
  await nextTick();
  const buttons = [...root.value?.querySelectorAll('button[data-option]:enabled') ?? []];
  if (!buttons.length) return;
  const current = buttons.indexOf(document.activeElement);
  const next = current < 0 && direction < 0 ? buttons.length - 1 : (current + direction + buttons.length) % buttons.length;
  buttons[next].focus();
}

watch(() => props.disabled, disabled => {
  if (disabled) open.value = false;
});
</script>

<template>
  <div ref="root" data-app-dropdown class="relative min-w-0"
    @focusout="dismissOnFocusOut"
    @keydown.esc="event => { if (open) { event.preventDefault(); event.stopPropagation(); close(); } }"
    @keydown.down.prevent="move(1)" @keydown.up.prevent="move(-1)">
    <label :id="id + '-label'" :for="id" class="mb-1 block text-sm font-bold">{{ label }}</label>
    <button :id="id" ref="trigger" type="button" :disabled="disabled" :aria-expanded="open"
      :aria-labelledby="id + '-label ' + id + '-value'" :aria-controls="id + '-options'"
      class="flex min-h-11 w-full cursor-pointer items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3 text-left focus-visible:outline-2 focus-visible:outline-brand disabled:cursor-default disabled:opacity-50"
      @click="toggle">
      <span :id="id + '-value'" class="min-w-0 wrap-anywhere">{{ selected?.label ?? placeholder }}</span>
      <Icon name="next" class="size-4! shrink-0 text-muted" :class="open ? '-rotate-90' : 'rotate-90'" />
    </button>
    <div v-show="open" :id="id + '-options'" role="group" :aria-labelledby="id + '-label'"
      class="mt-1 max-h-48 overflow-auto rounded-xl border border-line bg-panel">
      <button v-for="option in options" :key="option.value" type="button" data-option
        :aria-pressed="option.value === modelValue" :disabled="option.disabled"
        class="flex min-h-11 w-full items-center justify-between gap-2 px-3 py-1 text-left hover:bg-control focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand disabled:opacity-50"
        @click="select(option.value)">
        <span class="min-w-0 wrap-anywhere">{{ option.label }}</span>
        <Icon v-if="option.value === modelValue" name="check" class="size-4! shrink-0 text-on-wash" />
      </button>
    </div>
  </div>
</template>
