<script setup>
defineProps({ name: String });
const icons = {
  info:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 11v5m0-9v.1',
  weather:'M7 18a4.5 4.5 0 0 1-.7-8.95 6 6 0 0 1 11.6 1.1A4 4 0 1 1 18 18H7Z',
  muted:'M3 3l18 18M5 17h11M10 21h4M7 8v6l-2 3M10 4a5 5 0 0 1 7 5v4',
  bell:'M5 17h14l-2-3V9a5 5 0 0 0-10 0v5zM10 21h4',
  phone:'M7 2h10v20H7zM11 18h2',
  members:'M3 20v-2a6 6 0 0 1 12 0v2M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM17 5a3 3 0 0 1 0 6m1 3a5 5 0 0 1 3 5',
  groups:'M3 5h7v7H3zM14 12h7v7h-7zM10 8h4a3 3 0 0 1 3 3m-3 5h-4a3 3 0 0 1-3-3',
  chat:'M20 14a3 3 0 0 1-3 3H9l-5 4V6a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3zM8 8h8m-8 4h5',
  reply:'m10 7-5 5 5 5m-5-5h9a5 5 0 0 1 5 5v2',
  smile:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM8 10h.01M16 10h.01M8 14a4.5 4.5 0 0 0 8 0Z',
  send:'m4 11 16-7-6 16-3-7-7-2zm7 2 9-9',
  share:'M12 15V3m-4 4 4-4 4 4M8 10H5v11h14V10h-3',
  menu:'M12 5h.01M12 12h.01M12 19h.01',
  image:'M4 4h16v16H4zM4 16l5-5 4 4 3-3 4 4M16 8h.01',
  plus:'M12 5v14M5 12h14', feed:'M4 4h16v16H4zM4 9h16m-12 4h8m-8 3h5',
  calendar:'M4 6h16v14H4zM8 4v4m8-4v4M4 10h16m-12 4h1m3 0h1m3 0h1',
  crew:'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m6-10a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm14 10v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75',
  profile:'M4 20a8 8 0 0 1 16 0M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  settings:'M9 3h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1 1-3ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  home:'m3 10 9-7 9 7M5 9v11h14V9m-9 11v-6h4v6',
  edit:'m4 20 4.5-1 11-11a2.1 2.1 0 0 0-3-3l-11 11L4 20Zm10-12 3 3',
  trash:'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5m4-5v5',
  seat:'M6 4v8a4 4 0 0 0 4 4h9v4M9 4v7a2 2 0 0 0 2 2h8M8 16l-2 4',
  car:'m5 10 2-5h10l2 5M5 10h14l2 2v6H3v-6l2-2Zm0 8v2m14-2v2M7 14h1m8 0h1',
  check:'m5 12 4 4L19 6', close:'m6 6 12 12M18 6 6 18', maybe:'M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  next:'m9 5 7 7-7 7', prev:'m15 5-7 7 7 7', pin:'M19 10c0 5-7 10-7 10S5 15 5 10a7 7 0 1 1 14 0Z M14 10a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z'
};
</script>

<template>
  <svg class="inline-block size-[21px] shrink-0 fill-none stroke-current stroke-[1.75] align-middle [stroke-linecap:round] [stroke-linejoin:round]" viewBox="0 0 24 24" aria-hidden="true"><path :d="icons[name]" /></svg>
</template>
