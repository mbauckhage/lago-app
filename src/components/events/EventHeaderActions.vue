<script setup>
import { unreadActivity } from '../../chat-activity.js';
import Icon from '../../Icon.vue';
import UnreadBadge from '../UnreadBadge.vue';
import EventShare from './EventShare.vue';

defineProps({ event: { type: Object, required: true } });
defineEmits(['chat']);
</script>

<template>
  <div class="flex shrink-0 items-start">
    <button type="button" title="Chat"
      class="relative inline-grid size-11 cursor-pointer place-items-center rounded-xl text-ink hover:bg-control focus-visible:outline-2 focus-visible:outline-brand"
      @click="$emit('chat')">
      <span class="sr-only">Chat</span>
      <Icon name="chat" aria-hidden="true" />
      <UnreadBadge :count="unreadActivity(event)" compact class="absolute top-0 right-0" />
    </button>
    <EventShare :event="event" />
  </div>
</template>
