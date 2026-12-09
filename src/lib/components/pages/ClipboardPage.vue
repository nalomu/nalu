<script setup lang="ts">
import ClipboardImage from "../ClipboardImage.vue";
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { storeToRefs } from "pinia";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import {
  Trash2,
  Copy,
  Trash,
  Radio,
  FileText,
  Type,
  Image as ImageIcon,
  Search,
  X,
  AppWindow,
  Scissors,
  ShieldAlert,
  RefreshCw,
} from "lucide-vue-next";
import type { ClipboardEntry } from "$lib/types";
import { useClipboardStore } from "$lib/stores/clipboardStore";
import { useToastStore } from "$lib/stores/toastStore";
import { useConfirmStore } from "$lib/stores/confirmStore";
import { useI18n } from "$lib/i18n";
import { useAiRefresh } from "$lib/composables/useAiRefresh";
import PageHeader from "$lib/components/ui/PageHeader.vue";
import Badge from "$lib/components/ui/Badge.vue";
import EmptyState from "$lib/components/ui/EmptyState.vue";

type FilterKind = "all" | "text" | "image" | "file";

const { t } = useI18n();
const store = useClipboardStore();
const toastStore = useToastStore();
const confirmStore = useConfirmStore();
const { monitoring } = storeToRefs(store);
const entries = ref<ClipboardEntry[]>([]);
const searchQuery = ref("");
const filterKind = ref<FilterKind>("all");

let interval: ReturnType<typeof setInterval>;
let unlistenHistory: UnlistenFn | undefined;
let disposed = false;

function isImageEntry(entry: ClipboardEntry) {
  return entry.content_type === "image" || entry.content_type.startsWith("image/") || entry.content_type === "image_file";
}

function entryKind(entry: ClipboardEntry): Exclude<FilterKind, "all"> {
  if (isImageEntry(entry)) return "image";
  if (entry.content_type === "file") return "file";
  return "text";
}

const filteredEntries = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  return entries.value.filter((entry) => {
    if (filterKind.value !== "all" && entryKind(entry) !== filterKind.value) return false;
    if (!q) return true;
    return entry.content.toLowerCase().includes(q) || entry.content_type.toLowerCase().includes(q);
  });
});

async function loadHistory() {
  try {
    entries.value = await invoke("get_clipboard_history", { limit: 200 });
  } catch (error) {
    console.error(error);
  }
}

async function copyEntry(entry: ClipboardEntry) {
  try {
    await invoke("write_clipboard_entry_to_system", {
      content: entry.content,
      contentType: entry.content_type,
    });
    toastStore.success(t("shell.copiedToClipboard"));
  } catch (error) {
    console.error(error);
  }
}

async function deleteEntry(id: string) {
  await invoke("delete_clipboard_entry", { id });
  await loadHistory();
}

async function clearAll() {
  const ok = await confirmStore.confirm({
    title: t("shell.clearClipboardConfirmTitle"),
    message: t("shell.clearClipboardConfirmBody"),
    confirmText: t("clipboard.clearAll"),
    destructive: true,
  });
  if (!ok) return;
  await invoke("clear_clipboard_history");
  await loadHistory();
}

async function openPopup() {
  await invoke("toggle_clipboard_popup");
}

function displayText(entry: ClipboardEntry) {
  if (isImageEntry(entry)) return t("clipboardExt.image");
  if (entry.content_type === "file") return entry.content.split("/").pop() || entry.content;
  const compact = entry.content.replace(/\s+/g, " ").trim();
  return compact.length > 200 ? `${compact.slice(0, 200)}…` : compact;
}

onMounted(async () => {
  const unlisten = await listen("clipboard-history-changed", loadHistory);
  if (disposed) {
    unlisten();
    return;
  }
  unlistenHistory = unlisten;
  await loadHistory();
  if (!disposed) interval = setInterval(loadHistory, 5000);
});

onBeforeUnmount(() => {
  disposed = true;
  clearInterval(interval);
  unlistenHistory?.();
});
useAiRefresh(loadHistory);
</script>

<template>
  <div class="mx-auto max-w-4xl px-6 py-6">
    <PageHeader :title="t('clipboard.title')">
      <template #icon>
        <span class="flex h-8 w-8 items-center justify-center rounded-lg bg-accent text-primary">
          <Scissors class="h-4 w-4" />
        </span>
      </template>
      <template #meta>
        <Badge variant="secondary">{{ entries.length }}</Badge>
      </template>
      <template #actions>
        <button
          type="button"
          class="inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors"
          :class="
            monitoring
              ? 'border-success/35 bg-success/10 text-success hover:bg-success/15'
              : 'border-border bg-card text-muted-foreground hover:bg-secondary hover:text-foreground'
          "
          @click="store.toggleMonitoring"
        >
          <span class="h-1.5 w-1.5 rounded-full" :class="monitoring ? 'bg-success' : 'bg-muted-foreground/50'" />
          <Radio class="h-3.5 w-3.5" />
          {{ monitoring ? t("clipboardExt.monitoring") : t("clipboardExt.monitorOff") }}
        </button>

        <button
          type="button"
          class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          @click="openPopup"
        >
          <AppWindow class="h-3.5 w-3.5" />
          {{ t("clipboardExt.openPopup") }}
        </button>

        <button
          v-if="entries.length"
          type="button"
          class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-destructive/25 px-2.5 text-xs font-medium text-destructive transition-colors hover:bg-destructive/10"
          @click="clearAll"
        >
          <Trash class="h-3.5 w-3.5" />
          {{ t("clipboard.clearAll") }}
        </button>
      </template>
    </PageHeader>

    <!-- Compact Full Disk Access Notice (only shown on Clipboard page when needed) -->
    <div
      v-if="store.showDiskAccessNotice"
      role="status"
      class="mb-4 flex flex-wrap items-center gap-2.5 rounded-xl border border-warning/35 bg-warning/10 px-3.5 py-2.5 text-xs"
    >
      <ShieldAlert class="h-4 w-4 shrink-0 text-warning" />
      <span class="min-w-0 flex-1 text-foreground">{{ t("clipboard.diskAccessGuide") }}</span>
      <div class="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          class="inline-flex h-7 items-center gap-1 rounded-lg bg-warning px-2.5 text-[11px] font-medium text-white shadow-xs transition-opacity hover:opacity-90"
          @click="store.openDiskAccessSettings().catch(console.error)"
        >
          {{ t("clipboard.openDiskAccess") }}
        </button>
        <button
          type="button"
          class="inline-flex h-7 items-center gap-1 rounded-lg border border-border bg-card px-2 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          :title="t('clipboard.recheckDiskAccess')"
          @click="store.refreshDiskAccess().catch(console.error)"
        >
          <RefreshCw class="h-3 w-3" />
          {{ t("clipboard.recheckDiskAccess") }}
        </button>
        <button
          type="button"
          class="flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          :title="t('clipboard.dismissDiskAccess')"
          @click="store.dismissDiskAccessNotice"
        >
          <X class="h-3.5 w-3.5" />
        </button>
      </div>
    </div>

    <!-- Search + Type filter bar -->
    <div class="mb-4 flex flex-wrap items-center gap-2.5">
      <div class="relative min-w-[220px] flex-1">
        <Search class="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
        <input
          v-model="searchQuery"
          type="text"
          class="h-8 w-full rounded-lg border border-border bg-card pl-8 pr-7 text-xs text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-primary/50 focus:ring-2 focus:ring-primary/15"
          :placeholder="t('shell.clipboardSearch')"
        />
        <button
          v-if="searchQuery"
          type="button"
          class="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
          @click="searchQuery = ''"
        >
          <X class="h-3 w-3" />
        </button>
      </div>

      <div class="flex items-center gap-0.5 rounded-lg border border-border bg-card p-0.5 shadow-xs">
        <button
          v-for="kind in (['all', 'text', 'image', 'file'] as const)"
          :key="kind"
          type="button"
          class="rounded-md px-2.5 py-1 text-xs font-medium transition-colors"
          :class="filterKind === kind ? 'bg-accent text-accent-foreground' : 'text-muted-foreground hover:text-foreground'"
          @click="filterKind = kind"
        >
          {{ kind === "all" ? t("shell.clipboardAll") : t(`clipboardExt.${kind}`) }}
        </button>
      </div>
    </div>

    <!-- History list -->
    <div v-if="filteredEntries.length === 0">
      <EmptyState :title="searchQuery || filterKind !== 'all' ? t('clipboardExt.noMatch') : t('clipboard.noHistory')">
        <template #icon>
          <Scissors class="h-5 w-5" />
        </template>
      </EmptyState>
    </div>

    <div v-else class="space-y-1.5">
      <div
        v-for="entry in filteredEntries"
        :key="entry.id"
        role="button"
        tabindex="0"
        class="surface-card group flex items-center gap-3 rounded-xl px-3.5 py-2.5 transition-colors hover:border-primary/35 hover:bg-card-hover"
        @click="copyEntry(entry)"
        @keydown.enter.prevent="copyEntry(entry)"
      >
        <ClipboardImage
          v-if="isImageEntry(entry)"
          :id="entry.id"
          :content="entry.content"
          class="h-12 w-12 shrink-0 rounded-lg border border-border object-cover"
        />
        <span
          v-else
          class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-muted-foreground"
        >
          <FileText v-if="entry.content_type === 'file'" class="h-4 w-4 text-warning" />
          <ImageIcon v-else-if="isImageEntry(entry)" class="h-4 w-4 text-primary" />
          <Type v-else class="h-4 w-4 text-primary" />
        </span>

        <div class="min-w-0 flex-1">
          <p class="max-h-[2.4rem] overflow-hidden line-clamp-2 break-all text-[13px] leading-snug text-foreground">
            {{ displayText(entry) }}
          </p>
          <div class="mt-1 flex items-center gap-2 text-[10px] text-subtle-foreground">
            <span class="uppercase">{{ entryKind(entry) }}</span>
            <span>·</span>
            <span class="font-mono tabular-nums">{{ entry.created_at.split(/[T ]/)[0] }}</span>
          </div>
        </div>

        <div class="flex shrink-0 items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
          <button
            type="button"
            class="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-primary"
            :title="t('common.copy')"
            @click.stop="copyEntry(entry)"
          >
            <Copy class="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            class="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
            :title="t('common.delete')"
            @click.stop="deleteEntry(entry.id)"
          >
            <Trash2 class="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
