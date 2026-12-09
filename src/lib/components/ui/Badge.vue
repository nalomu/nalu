<script setup lang="ts">
import { computed } from "vue";

type Variant = "default" | "secondary" | "accent" | "success" | "warning" | "destructive" | "outline";

const props = withDefaults(
  defineProps<{
    variant?: Variant;
  }>(),
  {
    variant: "secondary",
  },
);

const variantClasses = computed(() => {
  switch (props.variant) {
    case "default":
      return "bg-primary text-primary-foreground border-transparent";
    case "accent":
      return "bg-accent text-accent-foreground border-primary/15";
    case "success":
      return "bg-success/12 text-success border-success/20";
    case "warning":
      return "bg-warning/12 text-warning border-warning/20";
    case "destructive":
      return "bg-destructive/12 text-destructive border-destructive/20";
    case "outline":
      return "bg-transparent text-muted-foreground border-border";
    default:
      return "bg-secondary text-secondary-foreground border-transparent";
  }
});
</script>

<template>
  <span
    class="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium leading-4 tracking-tight"
    :class="variantClasses"
  >
    <slot />
  </span>
</template>
