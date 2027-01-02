<script setup>
import { unreadActivity } from '../../chat-activity.js';
import { computed } from 'vue';
import { memberColor } from '../../member-color.js';
import UnreadBadge from '../UnreadBadge.vue';
import Icon from '../../Icon.vue';
import AppAvatar from '../ui/AppAvatar.vue';
import RsvpControls from './RsvpControls.vue';
const props = defineProps({ event: { type: Object, required: true }, labelDate: { type: Function, required: true } });
defineEmits(['open', 'respond', 'profile']);
const awaitingReply = computed(() => !props.event.mine && !props.event.cancelled && !props.event.finished && !props.event.status);
</script>

<template>
          <article :class="{ 'awaiting-reply': awaitingReply }" class="relative mb-4 overflow-hidden rounded-2xl bg-panel shadow-[0_4px_16px_#0003]">
            <div class="flex items-center gap-2 panel-inset py-3 [&_strong]:block [&_strong]:text-[13px] [&_small]:mt-0.5 [&_small]:block [&_small]:text-[11px] [&_small]:text-muted">
              <button type="button" class="relative z-10" :aria-label="'Profil von ' + event.host" @click="$emit('profile', event)"><AppAvatar :name="event.host" :photo="event.host_photo" /></button>
              <span><strong><button type="button" :style="{ color: memberColor(event.host_id) }" class="relative z-10 text-left hover:underline" @click="$emit('profile', event)">{{ event.host }}</button></strong><small>{{ event.hosts?.length > 1 ? 'Mit ' + event.hosts.slice(1).map(host => host.name).join(', ') : event.mine ? 'Von dir organisiert' : 'Hat dich eingeladen' }}</small></span>
              <span v-if="event.cancelled" class="ml-auto inline-block rounded-lg bg-danger-wash px-2 py-[5px] text-xs font-bold text-danger">Abgesagt</span>
              <span v-else-if="awaitingReply" class="ml-auto rounded-lg bg-wash px-2 py-[5px] text-xs font-bold text-on-wash">Antwort ausstehend</span>
            </div>
            <img v-if="event.photo" class="block h-[clamp(190px,52vw,305px)] w-full bg-wash object-cover" :src="event.photo" alt="" loading="lazy">
            <div class="panel-inset py-4">
              <h2 class="flex flex-wrap items-center gap-2"><button :aria-label="event.title + ' – Termindetails öffnen'" class="active:scale-none after:absolute after:inset-0 block min-h-[35px] p-0 text-left text-[22px] font-[760] tracking-[-.035em] wrap-anywhere" @click="$emit('open', event)">{{ event.title }}</button><span v-if="event.unseen && !event.status && !event.mine" class="rounded-full bg-wash px-2 py-0.5 text-xs font-bold text-on-wash">Neu</span><UnreadBadge :count="unreadActivity(event)" /></h2>
              <div class="flex flex-wrap items-center gap-1.5 text-[13px] leading-[1.4] text-muted [&_svg]:size-[15px]"><Icon name="calendar" /> {{ labelDate(event.date) }} · {{ event.time }}</div>
              <div v-if="event.place" class="flex flex-wrap items-center gap-1.5 text-[13px] leading-[1.4] text-muted [&_svg]:size-[15px]"><Icon name="pin" /> {{ event.place }}</div>
              <RsvpControls class="relative z-10" v-if="!event.mine && !event.cancelled && !event.finished" :event="event" @respond="$emit('respond', event, $event)" />
            </div>
          </article>
</template>

<style scoped>
@media (prefers-reduced-motion: no-preference) {
  .awaiting-reply::before {
    content: "";
    position: absolute;
    inset: 0;
    z-index: 1;
    pointer-events: none;
    background: linear-gradient(110deg, transparent 38%, rgb(196 229 238 / 11%) 50%, transparent 62%);
    animation: invitation-shimmer 8s ease-in-out 600ms infinite both;
  }
}

@keyframes invitation-shimmer {
  from { transform: translateX(-100%); }
  22%, to { transform: translateX(100%); }
}
</style>
