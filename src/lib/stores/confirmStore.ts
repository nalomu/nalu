import { defineStore } from "pinia";
import { ref } from "vue";

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  destructive?: boolean;
}

export const useConfirmStore = defineStore("confirm", () => {
  const current = ref<ConfirmOptions | null>(null);
  let resolver: ((value: boolean) => void) | null = null;

  function confirm(options: ConfirmOptions): Promise<boolean> {
    if (resolver) {
      resolver(false);
      resolver = null;
    }
    current.value = options;
    return new Promise<boolean>((resolve) => {
      resolver = resolve;
    });
  }

  function resolve(accepted: boolean) {
    current.value = null;
    if (resolver) {
      const fn = resolver;
      resolver = null;
      fn(accepted);
    }
  }

  return { current, confirm, resolve };
});
