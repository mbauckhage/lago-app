<script setup>
import Icon from '../../Icon.vue';
import UnreadBadge from '../UnreadBadge.vue';
defineProps({ active: Boolean, icon: String, unreadCount: Number });
</script>

<template>
  <button type="button" :aria-current="active ? 'page' : undefined"
    class="relative isolate grid min-h-12 min-w-19 justify-items-center gap-[3px] px-2.5 py-1.5 text-[11px] font-semibold text-muted max-[360px]:min-w-0 max-[360px]:flex-1 aria-[current=page]:font-bold aria-[current=page]:text-on-wash before:absolute before:top-px before:-z-10 before:h-7 before:w-13 before:rounded-3xl aria-[current=page]:before:bg-wash">
    <Icon :name="icon" /><slot />
    <UnreadBadge :count="unreadCount" compact class="pointer-events-none absolute top-0 left-[calc(50%+6px)]" />
  </button>
</template>
