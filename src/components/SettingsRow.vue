<script setup>
import Icon from '../Icon.vue';

defineProps({ label: String, description: String, icon: String });
</script>

<template>
  <button type="button"
    class="flex min-h-16 w-full cursor-pointer items-center gap-3 panel-inset py-2.5 text-left hover:bg-control focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand">
    <slot>
      <span class="grid size-9 shrink-0 place-items-center rounded-[10px] bg-wash text-on-wash"><Icon :name="icon" /></span>
    </slot>
    <span class="min-w-0 flex-1 wrap-anywhere">
      <strong class="block text-sm font-semibold text-ink">{{ label }}</strong>
      <small v-if="description" class="block text-xs text-muted">{{ description }}</small>
    </span>
    <slot name="trailing" />
    <Icon name="next" class="size-4! text-muted" />
  </button>
</template>
