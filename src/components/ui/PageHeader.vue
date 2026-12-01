<script setup>
import { ref } from 'vue';
import Icon from '../../Icon.vue';

defineProps({ title: String, backLabel: String, wrapTitle: Boolean });
defineEmits(['back']);

const heading = ref(null);
defineExpose({ focus: () => heading.value?.focus() });
</script>

<template>
  <header class="flex items-center gap-3 border-b border-line pb-3">
    <button type="button" class="grid size-11 shrink-0 place-items-center rounded-full bg-panel"
      :aria-label="backLabel" @click="$emit('back')"><Icon name="prev" /></button>
    <div class="min-w-0 flex-1">
      <h1 ref="heading" tabindex="-1" class="m-0 text-xl" :class="wrapTitle ? 'wrap-anywhere' : 'truncate'">{{ title }}</h1>
      <small class="text-muted"><slot name="subtitle" /></small>
    </div>
    <slot />
  </header>
</template>
