<script setup lang="ts">
defineProps<{
  title: string;
  subtitle?: string;
}>();
</script>

<template>
  <header class="mb-5 flex flex-wrap items-center justify-between gap-3">
    <div class="min-w-0 flex items-center gap-2.5">
      <slot name="icon" />
      <div class="min-w-0">
        <div class="flex items-center gap-2">
          <h1 class="truncate text-lg font-semibold tracking-tight text-foreground">{{ title }}</h1>
          <slot name="meta" />
        </div>
        <p v-if="subtitle" class="mt-0.5 truncate text-xs text-muted-foreground">{{ subtitle }}</p>
      </div>
    </div>
    <div v-if="$slots.actions" class="flex shrink-0 items-center gap-2">
      <slot name="actions" />
    </div>
  </header>
</template>
