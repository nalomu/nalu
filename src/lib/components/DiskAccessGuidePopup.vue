<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import {
  ShieldCheck,
  ShieldAlert,
  X,
  GripVertical,
  FolderOpen,
  ExternalLink,
  RefreshCw,
  RotateCw,
  CheckCircle2,
  MoveRight,
} from "lucide-vue-next";
import { useI18n } from "$lib/i18n";
import { initTheme } from "$lib/utils/theme";

type GuideMode = "disk" | "accessibility";

interface AppBundleInfo {
  path: string;
  name: string;
  is_bundle: boolean;
}

const route = useRoute();
const { t } = useI18n();

const mode = ref<GuideMode>(route.query.mode === "accessibility" ? "accessibility" : "disk");

watch(
  () => route.query.mode,
  (next) => {
    mode.value = next === "accessibility" ? "accessibility" : "disk";
    granted.value = false;
    void checkPermission();
  },
);
const bundleInfo = ref<AppBundleInfo>({ path: "", name: "Nalu.app", is_bundle: true });
const granted = ref(false);
const dragging = ref(false);
const checking = ref(false);
const dragError = ref("");

let cleanupTheme: (() => void) | undefined;
let unlistenMode: UnlistenFn | undefined;
let pollTimer: ReturnType<typeof setInterval> | null = null;

const title = computed(() =>
  mode.value === "accessibility" ? t("clipboard.guideAccessTitle") : t("clipboard.guideDiskTitle"),
);
const subtitle = computed(() =>
  mode.value === "accessibility" ? t("clipboard.guideAccessSubtitle") : t("clipboard.guideDiskSubtitle"),
);
const step1 = computed(() =>
  mode.value === "accessibility" ? t("clipboard.guideStep1Access") : t("clipboard.guideStep1Disk"),
);
const step3 = computed(() =>
  mode.value === "accessibility" ? t("clipboard.guideStep3Access") : t("clipboard.guideStep3Disk"),
);
const grantedText = computed(() =>
  mode.value === "accessibility" ? t("clipboard.guideGrantedAccess") : t("clipboard.guideGrantedDisk"),
);

async function loadBundleInfo() {
  try {
    bundleInfo.value = await invoke<AppBundleInfo>("get_app_bundle_info");
  } catch {}
}

async function checkPermission() {
  checking.value = true;
  try {
    if (mode.value === "accessibility") {
      granted.value = Boolean(await invoke<boolean>("check_accessibility_permission"));
    } else {
      const status = await invoke<string>("check_full_disk_access");
      granted.value = status === "granted";
    }
  } catch {
    granted.value = false;
  } finally {
    checking.value = false;
  }
}

async function startNativeDrag(event: MouseEvent) {
  if (event.button !== 0) return;
  event.preventDefault();
  dragError.value = "";
  dragging.value = true;
  try {
    await invoke("start_app_file_drag");
  } catch (err) {
    dragError.value = String(err);
  } finally {
    setTimeout(() => {
      dragging.value = false;
    }, 350);
  }
}

async function reopenSettings() {
  try {
    if (mode.value === "accessibility") {
      await invoke("open_accessibility_settings");
    } else {
      await invoke("open_full_disk_access_settings");
    }
  } catch {}
}

async function revealInFinder() {
  try {
    await invoke("reveal_app_in_finder");
  } catch {}
}

async function relaunch() {
  try {
    await invoke("relaunch_app");
  } catch {}
}

async function closeWindow() {
  try {
    await invoke("close_disk_access_guide_window");
  } catch {
    window.close();
  }
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === "Escape") {
    event.preventDefault();
    void closeWindow();
  }
}

function onWindowFocus() {
  void checkPermission();
}

onMounted(async () => {
  cleanupTheme = initTheme();
  document.body.style.backgroundColor = "transparent";
  window.addEventListener("keydown", onKeydown);
  window.addEventListener("focus", onWindowFocus);

  await loadBundleInfo();
  await checkPermission();

  try {
    unlistenMode = await listen<string>("permission-guide-mode", ({ payload }) => {
      mode.value = payload === "accessibility" ? "accessibility" : "disk";
      granted.value = false;
      void checkPermission();
    });
  } catch {}

  pollTimer = setInterval(() => {
    void checkPermission();
  }, 2000);
});

onBeforeUnmount(() => {
  document.body.style.backgroundColor = "";
  window.removeEventListener("keydown", onKeydown);
  window.removeEventListener("focus", onWindowFocus);
  unlistenMode?.();
  if (pollTimer) clearInterval(pollTimer);
  cleanupTheme?.();
});
</script>

<template>
  <div class="h-screen bg-transparent p-2.5 select-none">
    <div class="surface-overlay flex h-full flex-col overflow-hidden rounded-2xl bg-popover/96 text-foreground backdrop-blur-xl">
      <!-- Draggable Titlebar -->
      <div
        data-tauri-drag-region
        class="flex shrink-0 items-center gap-2.5 border-b border-border px-4 py-3"
      >
        <span
          class="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
          :class="granted ? 'bg-success/15 text-success' : 'bg-accent text-primary'"
        >
          <ShieldCheck v-if="granted" class="h-4 w-4" />
          <ShieldAlert v-else class="h-4 w-4" />
        </span>
        <div class="min-w-0 flex-1">
          <h1 class="truncate text-xs font-semibold text-foreground">{{ title }}</h1>
          <p class="truncate text-[10px] text-muted-foreground">{{ subtitle }}</p>
        </div>
        <button
          type="button"
          data-tauri-drag-region="false"
          class="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          :title="t('clipboardExt.close')"
          @click="closeWindow"
        >
          <X class="h-3.5 w-3.5" />
        </button>
      </div>

      <!-- Body -->
      <div class="flex flex-1 flex-col justify-between gap-2.5 overflow-y-auto p-3.5">
        <!-- Success Banner -->
        <div
          v-if="granted"
          class="flex shrink-0 items-start gap-2 rounded-xl border border-success/35 bg-success/10 px-3 py-2 text-xs text-success"
        >
          <CheckCircle2 class="mt-0.5 h-4 w-4 shrink-0" />
          <span class="font-medium leading-snug">{{ grantedText }}</span>
        </div>

        <!-- Hero Native Drag Source Well -->
        <div
          class="group relative flex shrink-0 cursor-grab flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-4 text-center transition-all active:cursor-grabbing"
          :class="
            dragging
              ? 'scale-[0.98] border-primary bg-primary/10'
              : 'border-primary/40 bg-accent/45 hover:border-primary hover:bg-accent/70'
          "
          @mousedown="startNativeDrag"
        >
          <div class="flex items-center gap-3">
            <div class="relative flex h-13 w-13 items-center justify-center rounded-2xl bg-brand-gradient text-xl font-bold text-white shadow-md shadow-primary/30 transition-transform group-hover:scale-105">
              N
              <span class="absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full border border-border bg-card text-muted-foreground shadow-xs">
                <GripVertical class="h-3 w-3" />
              </span>
            </div>
            <MoveRight class="h-5 w-5 animate-pulse text-primary/75" />
            <div class="flex h-11 w-11 flex-col items-center justify-center rounded-xl border border-dashed border-muted-foreground/40 bg-card/80 text-[10px] font-medium text-muted-foreground">
              <span>设置</span>
              <span>列表</span>
            </div>
          </div>

          <div class="mt-2.5 flex items-center gap-1.5">
            <span class="rounded-md border border-border bg-card px-2 py-0.5 font-mono text-[11px] font-semibold text-foreground shadow-xs">
              {{ bundleInfo.name }}
            </span>
          </div>
          <p class="mt-1 text-xs font-medium text-primary">
            {{ dragging ? t("clipboard.guideDragging") : t("clipboard.guideDragHint") }}
          </p>
          <p v-if="!bundleInfo.is_bundle" class="mt-1 text-[10px] leading-tight text-muted-foreground">
            {{ t("clipboard.guideDevHint") }}
          </p>
          <p v-if="dragError" class="mt-1 text-[10px] text-destructive">{{ dragError }}</p>
        </div>

        <!-- 3-Step Checklist -->
        <ol class="shrink-0 space-y-1.5 rounded-xl border border-border-subtle bg-background/60 p-3 text-[11px] leading-relaxed text-muted-foreground">
          <li class="flex items-start gap-2">
            <span class="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-secondary font-mono text-[10px] font-semibold text-foreground">1</span>
            <span>{{ step1 }}</span>
          </li>
          <li class="flex items-start gap-2">
            <span class="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-secondary font-mono text-[10px] font-semibold text-foreground">2</span>
            <span class="font-medium text-foreground">{{ t("clipboard.guideStep2") }}</span>
          </li>
          <li class="flex items-start gap-2">
            <span class="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-secondary font-mono text-[10px] font-semibold text-foreground">3</span>
            <span>{{ step3 }}</span>
          </li>
        </ol>

        <!-- Secondary Utility Actions -->
        <div class="grid shrink-0 grid-cols-2 gap-2">
          <button
            type="button"
            class="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-border bg-card px-2.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            @click="revealInFinder"
          >
            <FolderOpen class="h-3.5 w-3.5" />
            {{ t("clipboard.guideRevealFinder") }}
          </button>
          <button
            type="button"
            class="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-border bg-card px-2.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            @click="reopenSettings"
          >
            <ExternalLink class="h-3.5 w-3.5" />
            {{ t("clipboard.guideOpenSettings") }}
          </button>
        </div>
      </div>

      <!-- Footer -->
      <div class="flex shrink-0 items-center gap-2 border-t border-border bg-muted/35 px-4 py-3">
        <button
          type="button"
          class="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium text-foreground transition-colors hover:bg-secondary"
          :disabled="checking"
          @click="checkPermission"
        >
          <RefreshCw class="h-3.5 w-3.5" :class="{ 'animate-spin': checking }" />
          {{ t("clipboard.recheckDiskAccess") }}
        </button>

        <button
          v-if="mode === 'accessibility' && granted"
          type="button"
          class="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg bg-success px-3 text-xs font-medium text-white transition-opacity hover:opacity-90"
          @click="closeWindow"
        >
          <CheckCircle2 class="h-3.5 w-3.5" />
          {{ t("clipboard.guideDone") }}
        </button>
        <button
          v-else
          type="button"
          class="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground shadow-xs transition-colors hover:bg-primary/90"
          @click="relaunch"
        >
          <RotateCw class="h-3.5 w-3.5" />
          {{ t("clipboard.relaunchApp") }}
        </button>
      </div>
    </div>
  </div>
</template>
