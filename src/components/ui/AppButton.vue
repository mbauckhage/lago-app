<script setup>
defineProps({ variant: { type: String, default: 'primary' }, type: { type: String, default: 'button' }, shimmer: Boolean });
const variants = {
  primary: 'bg-brand text-on-brand',
  soft: 'bg-control text-ink',
  plain: 'text-muted',
  link: 'text-on-wash hover:underline',
  icon: 'w-11 shrink-0 bg-wash text-on-wash !px-0',
  danger: 'bg-danger text-on-brand',
  'danger-plain': 'text-danger'
};
</script>

<template>
  <button :type="type" :class="[variants[variant], { 'button-shimmer': shimmer }, 'min-h-11 rounded-xl px-[13px] text-[13px] font-bold aria-pressed:bg-brand aria-pressed:text-on-brand']"><slot /></button>
</template>


<style scoped>
@media (prefers-reduced-motion: no-preference) {
  .button-shimmer {
    position: relative;
    overflow: hidden;
  }

  .button-shimmer::after {
    content: '';
    position: absolute;
    inset: 0;
    pointer-events: none;
    background: linear-gradient(110deg, transparent 32%, rgb(196 229 238 / 18%) 50%, transparent 68%);
    animation: button-shimmer 3s ease-in-out infinite;
  }
}

@keyframes button-shimmer {
  0% { transform: translateX(-100%); }
  55%, 100% { transform: translateX(100%); }
}
</style>
