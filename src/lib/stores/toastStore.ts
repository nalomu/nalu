import { defineStore } from "pinia";
import { ref } from "vue";

export type ToastVariant = "default" | "success" | "error";

export interface ToastItem {
  id: number;
  message: string;
  variant: ToastVariant;
  actionLabel?: string;
  onAction?: () => void | Promise<void>;
}

export interface ShowToastOptions {
  variant?: ToastVariant;
  duration?: number;
  actionLabel?: string;
  onAction?: () => void | Promise<void>;
}

let nextToastId = 1;

export const useToastStore = defineStore("toast", () => {
  const items = ref<ToastItem[]>([]);
  const timers = new Map<number, ReturnType<typeof setTimeout>>();

  function dismiss(id: number) {
    const timer = timers.get(id);
    if (timer) {
      clearTimeout(timer);
      timers.delete(id);
    }
    items.value = items.value.filter((item) => item.id !== id);
  }

  function show(message: string, options: ShowToastOptions = {}) {
    const id = nextToastId++;
    const duration = options.duration ?? (options.onAction ? 5000 : 2800);
    const toast: ToastItem = {
      id,
      message,
      variant: options.variant ?? "default",
      actionLabel: options.actionLabel,
      onAction: options.onAction,
    };
    items.value = [...items.value.slice(-3), toast];

    if (duration > 0) {
      const timer = setTimeout(() => dismiss(id), duration);
      timers.set(id, timer);
    }
    return id;
  }

  function success(message: string, options: Omit<ShowToastOptions, "variant"> = {}) {
    return show(message, { ...options, variant: "success" });
  }

  function error(message: string, options: Omit<ShowToastOptions, "variant"> = {}) {
    return show(message, { ...options, variant: "error", duration: options.duration ?? 4000 });
  }

  return { items, show, success, error, dismiss };
});
