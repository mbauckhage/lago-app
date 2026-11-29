<script setup>
defineProps({ count: Number, compact: Boolean });
</script>

<template>
  <span v-if="count > 0" class="inline-flex shrink-0 items-center justify-center rounded-full bg-brand font-bold text-on-brand tabular-nums"
    :class="compact ? 'min-h-4 min-w-4 px-1 text-[10px] leading-none' : 'min-w-6 px-2 py-0.5 text-xs'">
    <span aria-hidden="true">{{ compact && count > 99 ? '99+' : count }}</span>
    <span class="sr-only">{{ count === 1 ? '1 ungelesene Nachricht' : count + ' ungelesene Nachrichten' }}</span>
  </span>
</template>
