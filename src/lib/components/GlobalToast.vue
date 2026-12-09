<script setup lang="ts">
import { storeToRefs } from "pinia";
import { CheckCircle2, CircleAlert, Info, X } from "lucide-vue-next";
import { useToastStore, type ToastItem } from "$lib/stores/toastStore";

const toastStore = useToastStore();
const { items } = storeToRefs(toastStore);

async function triggerAction(item: ToastItem) {
  const fn = item.onAction;
  toastStore.dismiss(item.id);
  await fn?.();
}
</script>

<template>
  <Teleport to="body">
    <div
      class="pointer-events-none fixed bottom-5 right-5 z-[100] flex max-w-sm flex-col gap-2"
      aria-live="polite"
      aria-atomic="true"
    >
      <TransitionGroup name="toast-slide">
        <div
          v-for="item in items"
          :key="item.id"
          class="surface-overlay pointer-events-auto flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-sm text-popover-foreground"
        >
          <CheckCircle2 v-if="item.variant === 'success'" class="h-4 w-4 shrink-0 text-success" />
          <CircleAlert v-else-if="item.variant === 'error'" class="h-4 w-4 shrink-0 text-destructive" />
          <Info v-else class="h-4 w-4 shrink-0 text-primary" />

          <span class="min-w-0 flex-1 text-xs font-medium leading-snug">{{ item.message }}</span>

          <button
            v-if="item.actionLabel && item.onAction"
            type="button"
            class="shrink-0 rounded-md bg-accent px-2 py-1 text-xs font-medium text-accent-foreground transition-colors hover:bg-primary hover:text-primary-foreground"
            @click="triggerAction(item)"
          >
            {{ item.actionLabel }}
          </button>

          <button
            type="button"
            class="shrink-0 rounded-md p-0.5 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            aria-label="Close"
            @click="toastStore.dismiss(item.id)"
          >
            <X class="h-3.5 w-3.5" />
          </button>
        </div>
      </TransitionGroup>
    </div>
  </Teleport>
</template>

<style scoped>
.toast-slide-enter-active,
.toast-slide-leave-active {
  transition: opacity 0.18s ease, transform 0.18s cubic-bezier(0.16, 1, 0.3, 1);
}
.toast-slide-enter-from {
  opacity: 0;
  transform: translateY(10px) scale(0.97);
}
.toast-slide-leave-to {
  opacity: 0;
  transform: translateX(14px) scale(0.97);
}
</style>
