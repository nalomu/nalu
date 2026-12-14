<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { storeToRefs } from "pinia";
import { useRouter } from "vue-router";
import { invoke } from "@tauri-apps/api/core";
import { enable, disable, isEnabled } from "@tauri-apps/plugin-autostart";
import { open } from "@tauri-apps/plugin-dialog";
import { mkdir, readFile, writeFile } from "@tauri-apps/plugin-fs";
import { appDataDir, basename, extname, join } from "@tauri-apps/api/path";
import {
  Save,
  Globe,
  Power,
  Sun,
  Moon,
  Monitor,
  Scissors,
  Volume2,
  FolderOpen,
  Play,
  Bot,
  ChevronRight,
  SlidersHorizontal,
  Sparkles,
  Cloud,
  Info,
} from "lucide-vue-next";
import { getVersion } from "@tauri-apps/api/app";
import { useSettingsStore } from "$lib/stores/settingsStore";
import { useClipboardStore } from "$lib/stores/clipboardStore";
import { useSyncStore } from "$lib/stores/syncStore";
import { useToastStore } from "$lib/stores/toastStore";
import { useI18n, type Locale } from "$lib/i18n";
import { Input } from "$lib/components/ui/input";
import Switch from "$lib/components/ui/Switch.vue";
import Badge from "$lib/components/ui/Badge.vue";
import type { ThemeMode } from "$lib/utils/theme";
import { PRESET_ALERT_SOUNDS, playAlertChime } from "$lib/utils/alertSound";
import { useMobile } from "$lib/composables/useMobile";

type SettingsSection = "general" | "sound" | "clipboard" | "ai" | "sync" | "about";
type SoundTarget = "pomodoroStart" | "pomodoroEnd" | "alarm";

const settings = useSettingsStore();
const router = useRouter();
const clipboardStore = useClipboardStore();
const syncStore = useSyncStore();
const toastStore = useToastStore();
const { locale, theme, aiConfig, clipboardRetention, soundSettings } = storeToRefs(settings);
const { t } = useI18n();
const { isDesktopPlatform, isMobilePlatform, isClipboardSupported } = useMobile();

const activeSection = ref<SettingsSection>("general");
const autostartEnabled = ref(false);
const aiTestResult = ref("");
const aiTesting = ref(false);
const customDays = ref(clipboardRetention.value.days);
const customCount = ref(clipboardRetention.value.count);
const recordingShortcut = ref(false);
const DEFAULT_SHORTCUT = "CmdOrCtrl+Shift+V";

const desktopCategories = computed<Array<{ id: SettingsSection; label: string; icon: typeof SlidersHorizontal }>>(() => {
  const items: Array<{ id: SettingsSection; label: string; icon: typeof SlidersHorizontal }> = [
    { id: "general", label: t("shell.settingsGeneral"), icon: SlidersHorizontal },
    { id: "sound", label: t("shell.settingsSound"), icon: Volume2 },
  ];
  if (isClipboardSupported.value) {
    items.push({ id: "clipboard", label: t("shell.settingsClipboard"), icon: Scissors });
  }
  items.push(
    { id: "ai", label: t("shell.settingsAi"), icon: Sparkles },
    { id: "sync", label: t("shell.settingsSync"), icon: Cloud },
    { id: "about", label: t("shell.settingsAbout"), icon: Info },
  );
  return items;
});

interface CopiedSound {
  path: string;
  name: string;
}

function safeSoundFilename(value: string) {
  const fallback = `sound-${Date.now()}`;
  const decoded = decodeURIComponent(value.split(/[/?#]/).filter(Boolean).pop() || fallback);
  const cleaned = decoded.replace(/[^\w.\-\u4e00-\u9fa5]+/g, "-").replace(/^-+|-+$/g, "");
  return cleaned || fallback;
}

async function copySelectedSoundToAppData(selected: string): Promise<CopiedSound> {
  const data = await readFile(selected);
  const appDir = await appDataDir();
  const soundsDir = await join(appDir, "sounds");
  await mkdir(soundsDir, { recursive: true });
  const rawName = safeSoundFilename(selected);
  const ext = await extname(rawName);
  const base = ext ? rawName.slice(0, -(ext.length + 1)) : rawName;
  const filename = `${base || "sound"}-${Date.now()}${ext ? `.${ext}` : ""}`;
  const target = await join(soundsDir, filename);
  await writeFile(target, data);
  return { path: target, name: await basename(target) };
}

function startRecording() {
  recordingShortcut.value = true;
}

function resetShortcut() {
  settings.setClipboardShortcut(DEFAULT_SHORTCUT);
  if (clipboardStore.monitoring) {
    invoke("register_clipboard_shortcut", { shortcut: DEFAULT_SHORTCUT }).catch(() => {});
  }
  toastStore.success(t("shell.saved"));
}

function recordKey(e: KeyboardEvent) {
  if (!recordingShortcut.value) return;
  e.preventDefault();
  e.stopPropagation();
  if (["Meta", "Control", "Shift", "Alt"].includes(e.key)) return;

  if (e.key === "Escape" || e.key === "Backspace") {
    recordingShortcut.value = false;
    return;
  }

  const hasModifier = e.metaKey || e.ctrlKey || e.altKey;
  if (!hasModifier) return;

  const parts: string[] = [];
  if (e.metaKey) parts.push("CmdOrCtrl");
  else if (e.ctrlKey) parts.push("Ctrl");
  if (e.shiftKey) parts.push("Shift");
  if (e.altKey) parts.push("Alt");

  const code = e.code;
  let key: string;
  if (code.startsWith("Key")) key = code.slice(3);
  else if (code.startsWith("Digit")) key = code.slice(5);
  else if (code === "Space") key = "Space";
  else if (code === "Enter") key = "Enter";
  else if (code.startsWith("Arrow")) key = code.slice(5);
  else if (code.startsWith("F") && /^F\d+$/.test(code)) key = code;
  else key = code;

  parts.push(key);

  const shortcut = parts.join("+");
  settings.setClipboardShortcut(shortcut);
  recordingShortcut.value = false;

  if (clipboardStore.monitoring) {
    invoke("register_clipboard_shortcut", { shortcut }).catch(() => {});
  }
  toastStore.success(t("shell.saved"));
}

function switchLocale(value: Locale) {
  settings.setLocale(value);
}

function soundValue(target: SoundTarget) {
  const choice = soundSettings.value[target];
  return choice.type === "preset" ? choice.id : choice.type;
}

function customSoundName(target: SoundTarget) {
  const choice = soundSettings.value[target];
  return choice.type === "custom" ? choice.name : "";
}

const soundTargets = computed<SoundTarget[]>(() =>
  isMobilePlatform.value ? ["pomodoroStart", "pomodoroEnd"] : ["pomodoroStart", "pomodoroEnd", "alarm"],
);

const soundVolumePercent = computed(() => Math.round(soundSettings.value.volume * 100));

function setSound(target: SoundTarget, value: string) {
  soundSettings.value[target] = value === "synth" ? { type: "synth" } : { type: "preset", id: value };
  settings.saveSoundSettings();
}

function onSoundSelect(target: SoundTarget, event: Event) {
  const value = event.target instanceof HTMLSelectElement ? event.target.value : "synth";
  setSound(target, value);
}

function setSoundVolume(event: Event) {
  const value = event.target instanceof HTMLInputElement ? Number(event.target.value) : soundVolumePercent.value;
  soundSettings.value.volume = Math.min(1, Math.max(0, value / 100));
  settings.saveSoundSettings();
}

async function chooseCustomSound(target: SoundTarget) {
  const selected = await open({
    multiple: false,
    filters: [{ name: "Audio", extensions: ["mp3", "wav", "ogg", "m4a", "aac", "flac"] }],
  });
  if (typeof selected !== "string") return;
  try {
    const copied = selected.startsWith("content://")
      ? await copySelectedSoundToAppData(selected)
      : await invoke<CopiedSound>("copy_custom_sound", { path: selected });
    soundSettings.value[target] = { type: "custom", path: copied.path, name: copied.name };
  } catch (error) {
    console.error("Failed to copy custom sound:", error);
    const name = safeSoundFilename(selected);
    soundSettings.value[target] = { type: "custom", path: selected, name };
  }
  settings.saveSoundSettings();
  previewSound(target);
}

function previewSound(target: SoundTarget) {
  playAlertChime(soundSettings.value[target], soundSettings.value.volume);
}

const themeOptions: Array<{ id: ThemeMode; icon: typeof Sun; label: string }> = [
  { id: "light", icon: Sun, label: "settings.themeLight" },
  { id: "dark", icon: Moon, label: "settings.themeDark" },
  { id: "system", icon: Monitor, label: "settings.themeSystem" },
];

function setRetentionMode(mode: "none" | "time" | "count") {
  clipboardRetention.value.mode = mode;
  settings.saveClipboardRetention();
  runCleanup();
}

function setRetentionDays(days: number) {
  clipboardRetention.value.days = days;
  customDays.value = days;
  settings.saveClipboardRetention();
  runCleanup();
}

function setRetentionCount(count: number) {
  clipboardRetention.value.count = count;
  customCount.value = count;
  settings.saveClipboardRetention();
  runCleanup();
}

function onCustomDays() {
  const v = Math.max(1, customDays.value);
  setRetentionDays(v);
}

function onCustomCount() {
  const v = Math.max(10, customCount.value);
  setRetentionCount(v);
}

function runCleanup() {
  const r = clipboardRetention.value;
  if (r.mode === "none") return;
  invoke("cleanup_clipboard", { mode: r.mode, days: r.days, count: r.count }).catch(() => {});
}

async function toggleAutostart() {
  if (autostartEnabled.value) {
    await disable();
  } else {
    await enable();
  }
  autostartEnabled.value = !autostartEnabled.value;
}

async function testAi() {
  settings.saveAiConfig();
  aiTesting.value = true;
  aiTestResult.value = "";
  try {
    const response = await invoke<{ content: string }>("ai_chat", {
      config: aiConfig.value,
      messages: [{ role: "user", content: "Say hello in one sentence." }],
      context: "{}",
    });
    aiTestResult.value = `Success: ${response.content}`;
    toastStore.success(t("common.success"));
  } catch (error) {
    aiTestResult.value = `Error: ${error}`;
  }
  aiTesting.value = false;
}

// Sync state
const syncServerUrl = ref("");
const syncPairingCode = ref("");
const syncDeviceName = ref("");
const syncErrorText = computed(() =>
  syncStore.error === "Error: INVALID_SERVER_URL" || syncStore.error === "INVALID_SERVER_URL"
    ? t("settings.syncInvalidServerUrl")
    : syncStore.error,
);

async function syncPair() {
  try {
    await syncStore.pair(
      syncServerUrl.value,
      syncPairingCode.value,
      syncDeviceName.value || (isDesktopPlatform.value ? "Desktop" : "Mobile"),
    );
    toastStore.success(t("common.success"));
  } catch {
    // error handled by store
  }
}

const appVersion = ref("0.0.0");

onMounted(async () => {
  if (isDesktopPlatform.value) {
    try {
      autostartEnabled.value = await isEnabled();
    } catch {}
  }
  try {
    appVersion.value = await getVersion();
  } catch {}
  void syncStore.loadConfig();
  if (isClipboardSupported.value) runCleanup();
});
</script>

<template>
  <!-- Mobile settings layout (preserved for Android/iOS E2E & touch ergonomics) -->
  <div v-if="isMobilePlatform" class="mx-auto max-w-2xl px-4 py-6 sm:px-6 sm:py-8">
    <h1 class="mb-6 text-2xl font-bold">{{ t("settings.title") }}</h1>
    <section class="mb-6 rounded-xl border bg-card p-4">
      <h2 class="mb-3 text-sm font-semibold">{{ t("settings.mobileEntries") }}</h2>
      <button
        class="flex w-full items-center justify-between gap-3 rounded-lg bg-secondary/70 px-3 py-3 text-left transition-colors hover:bg-secondary"
        @click="router.push('/ai')"
      >
        <span class="flex min-w-0 items-center gap-2">
          <Bot class="h-4 w-4 text-violet-500" />
          <span class="text-sm font-medium">{{ t("nav.ai") }}</span>
        </span>
        <ChevronRight class="h-4 w-4 text-muted-foreground" />
      </button>
    </section>

    <section class="mb-6 rounded-xl border bg-card p-4">
      <h2 class="mb-1 flex items-center gap-2 text-sm font-semibold">
        <Globe class="h-4 w-4" />
        {{ t("settings.language") }}
      </h2>
      <p class="mb-3 text-xs text-muted-foreground">{{ t("settings.languageDesc") }}</p>
      <div class="flex gap-2">
        <button
          v-for="item in [{ id: 'zh', text: '中文' }, { id: 'en', text: 'English' }]"
          :key="item.id"
          class="rounded-lg px-4 py-2 text-sm font-medium transition-colors"
          :class="locale === item.id ? 'bg-primary text-primary-foreground' : 'bg-secondary hover:bg-secondary/70'"
          @click="switchLocale(item.id as Locale)"
        >
          {{ item.text }}
        </button>
      </div>
    </section>

    <section class="mb-6 rounded-xl border bg-card p-4">
      <h2 class="mb-1 flex items-center gap-2 text-sm font-semibold">
        <Sun class="h-4 w-4" />
        {{ t("settings.theme") }}
      </h2>
      <p class="mb-3 text-xs text-muted-foreground">{{ t("settings.themeDesc") }}</p>
      <div class="flex gap-2">
        <button
          v-for="opt in themeOptions"
          :key="opt.id"
          class="flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-medium transition-colors"
          :class="theme === opt.id ? 'bg-primary text-primary-foreground' : 'bg-secondary hover:bg-secondary/70'"
          @click="settings.setThemeMode(opt.id)"
        >
          <component :is="opt.icon" class="h-3.5 w-3.5" />
          {{ t(opt.label) }}
        </button>
      </div>
    </section>

    <section class="mb-6 rounded-xl border bg-card p-4">
      <h2 class="mb-1 flex items-center gap-2 text-sm font-semibold">
        <Volume2 class="h-4 w-4" />
        {{ t("sound.title") }}
      </h2>
      <p class="mb-3 text-xs text-muted-foreground">{{ t("sound.mobileDesc") }}</p>
      <div class="space-y-3">
        <div class="rounded-lg bg-secondary/50 p-3">
          <div class="mb-2 flex items-center justify-between gap-3">
            <span class="text-xs font-medium text-muted-foreground">{{ t("sound.volume") }}</span>
            <span class="font-mono text-sm font-semibold tabular-nums">{{ soundVolumePercent }}%</span>
          </div>
          <input
            type="range"
            min="0"
            max="100"
            step="5"
            class="h-2 w-full accent-primary"
            :value="soundVolumePercent"
            :aria-label="t('sound.volume')"
            @input="setSoundVolume"
          />
          <p class="mt-2 text-xs text-muted-foreground">{{ t("sound.volumeDesc") }}</p>
        </div>
        <div v-for="target in soundTargets" :key="target" class="grid gap-2 sm:grid-cols-[7rem_minmax(0,1fr)] sm:items-center">
          <span class="text-xs text-muted-foreground sm:w-28">{{ t(`sound.${target}`) }}</span>
          <div class="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
            <select
              class="mobile-field col-span-2 min-w-0 rounded-lg border bg-background px-3 text-sm sm:col-span-1 sm:min-w-40"
              :value="soundValue(target)"
              @change="onSoundSelect(target, $event)"
            >
              <option v-if="customSoundName(target)" value="custom" disabled>{{ customSoundName(target) }}</option>
              <option v-for="sound in PRESET_ALERT_SOUNDS" :key="sound.id" :value="sound.id">{{ t(sound.labelKey) }}</option>
            </select>
            <button
              class="mobile-field inline-flex items-center justify-center gap-1.5 rounded-lg bg-secondary px-3 text-sm transition-colors hover:bg-secondary/70"
              @click="chooseCustomSound(target)"
            >
              <FolderOpen class="h-3.5 w-3.5" />
              {{ t("sound.chooseCustom") }}
            </button>
            <button
              class="mobile-field inline-flex items-center justify-center gap-1.5 rounded-lg bg-secondary px-3 text-sm transition-colors hover:bg-secondary/70"
              @click="previewSound(target)"
            >
              <Play class="h-3.5 w-3.5" />
              {{ t("sound.preview") }}
            </button>
          </div>
        </div>
      </div>
    </section>

    <section class="mb-6 rounded-xl border bg-card p-4">
      <h2 class="mb-3 text-sm font-semibold">{{ t("settings.aiConfig") }}</h2>
      <div class="space-y-3">
        <label class="block">
          <span class="mb-1 block text-xs text-muted-foreground">{{ t("settings.provider") }}</span>
          <select v-model="aiConfig.provider" class="mobile-field w-full rounded-lg border bg-background px-3 text-base" @change="settings.saveAiConfig">
            <option value="deepseek">DeepSeek</option>
            <option value="openai">OpenAI</option>
            <option value="custom">Custom</option>
          </select>
        </label>
        <label class="block">
          <span class="mb-1 block text-xs text-muted-foreground">{{ t("settings.apiUrl") }}</span>
          <Input v-model="aiConfig.api_url" class="mobile-field w-full" @blur="settings.saveAiConfig" />
        </label>
        <label class="block">
          <span class="mb-1 block text-xs text-muted-foreground">{{ t("settings.apiKey") }}</span>
          <Input v-model="aiConfig.api_key" type="password" class="mobile-field w-full" placeholder="sk-..." @blur="settings.saveAiConfig" />
        </label>
        <label class="block">
          <span class="mb-1 block text-xs text-muted-foreground">{{ t("settings.model") }}</span>
          <Input v-model="aiConfig.model" class="mobile-field w-full" @blur="settings.saveAiConfig" />
        </label>
        <div class="flex items-center gap-3">
          <button
            class="mobile-field inline-flex items-center justify-center gap-1.5 rounded-lg bg-primary px-4 text-sm text-primary-foreground transition-colors hover:bg-primary/90"
            :disabled="aiTesting || !aiConfig.api_key"
            @click="testAi"
          >
            <Save class="h-3.5 w-3.5" />
            {{ aiTesting ? t("settings.testing") : t("settings.testConnection") }}
          </button>
          <span v-if="aiTestResult" class="text-xs" :class="aiTestResult.startsWith('Success') ? 'text-green-500' : 'text-red-500'">
            {{ aiTestResult }}
          </span>
        </div>
      </div>
    </section>

    <section class="mb-6 rounded-xl border bg-card p-4">
      <h2 class="mb-3 flex items-center gap-2 text-sm font-semibold">
        <Globe class="h-4 w-4" />
        {{ t("settings.sync") }}
      </h2>
      <div v-if="syncStore.isConfigured" class="space-y-3">
        <div class="flex items-center gap-2 text-sm">
          <span class="h-2 w-2 rounded-full" :class="syncStore.statusText === 'connected' ? 'bg-green-500' : syncStore.statusText === 'syncing' ? 'bg-yellow-500 animate-pulse' : 'bg-red-500'" />
          <span class="text-muted-foreground">{{ syncStore.config?.server_url }}</span>
        </div>
        <div class="flex items-center gap-2">
          <button class="mobile-field rounded-lg bg-primary px-4 text-sm text-primary-foreground" :disabled="syncStore.isSyncing" @click="syncStore.syncNow()">
            {{ syncStore.isSyncing ? t("settings.syncing") : t("settings.syncNow") }}
          </button>
          <button class="mobile-field rounded-lg bg-destructive/10 px-4 text-sm text-destructive" @click="syncStore.disconnect()">
            {{ t("settings.syncDisconnect") }}
          </button>
        </div>
      </div>
      <div v-else class="space-y-3">
        <p class="text-sm text-muted-foreground">{{ t("settings.syncDesc") }}</p>
        <input v-model="syncServerUrl" type="text" :placeholder="t('settings.syncServerUrlPlaceholder')" class="mobile-field w-full border bg-background px-3 text-sm" />
        <input v-model="syncPairingCode" type="text" placeholder="000000" maxlength="6" class="mobile-field w-full border bg-background px-3 font-mono text-sm tracking-widest" />
        <input v-model="syncDeviceName" type="text" :placeholder="t('settings.syncDeviceNamePlaceholder')" class="mobile-field w-full border bg-background px-3 text-sm" />
        <button class="mobile-field rounded-lg bg-primary px-4 text-sm text-primary-foreground" :disabled="!syncServerUrl || !syncPairingCode" @click="syncPair()">
          {{ t("settings.syncConnect") }}
        </button>
        <p v-if="syncErrorText" class="text-xs text-destructive">{{ syncErrorText }}</p>
      </div>
    </section>

    <section class="rounded-xl border bg-card p-4">
      <h2 class="mb-3 text-sm font-semibold">{{ t("settings.about") }}</h2>
      <div class="flex items-center gap-4">
        <img src="/nalu-logo.png" alt="Nalu" class="w-32" />
        <div class="text-xs text-muted-foreground">
          <p class="font-medium text-foreground">Nalu v{{ appVersion }}</p>
          <p>{{ t("settings.aboutText1") }}</p>
        </div>
      </div>
    </section>
  </div>

  <!-- Desktop Linear-style Split Settings Layout -->
  <div v-else class="mx-auto flex h-full max-w-5xl gap-6 px-6 py-6">
    <!-- Left category rail -->
    <aside class="w-48 shrink-0">
      <h1 class="mb-4 px-2.5 text-lg font-semibold tracking-tight text-foreground">{{ t("settings.title") }}</h1>
      <div class="space-y-0.5">
        <button
          v-for="cat in desktopCategories"
          :key="cat.id"
          type="button"
          class="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors"
          :class="
            activeSection === cat.id
              ? 'bg-accent font-medium text-accent-foreground'
              : 'text-muted-foreground hover:bg-secondary/80 hover:text-foreground'
          "
          @click="activeSection = cat.id"
        >
          <component :is="cat.icon" class="h-4 w-4 shrink-0" :class="activeSection === cat.id ? 'text-primary' : ''" />
          <span class="truncate">{{ cat.label }}</span>
        </button>
      </div>
    </aside>

    <!-- Right configuration content -->
    <div class="min-w-0 max-w-2xl flex-1 pb-10">
      <!-- 1. General & Appearance -->
      <div v-if="activeSection === 'general'" class="space-y-4">
        <section class="surface-card rounded-xl p-5">
          <div class="mb-3 flex items-center gap-2">
            <Globe class="h-4 w-4 text-primary" />
            <h2 class="text-sm font-semibold text-foreground">{{ t("settings.language") }}</h2>
          </div>
          <p class="mb-3.5 text-xs text-muted-foreground">{{ t("settings.languageDesc") }}</p>
          <div class="inline-flex gap-1 rounded-lg border border-border bg-background p-1">
            <button
              v-for="item in [{ id: 'zh', text: '中文' }, { id: 'en', text: 'English' }]"
              :key="item.id"
              type="button"
              class="rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors"
              :class="locale === item.id ? 'bg-primary text-primary-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'"
              @click="switchLocale(item.id as Locale)"
            >
              {{ item.text }}
            </button>
          </div>
        </section>

        <section class="surface-card rounded-xl p-5">
          <div class="mb-3 flex items-center gap-2">
            <Sun class="h-4 w-4 text-primary" />
            <h2 class="text-sm font-semibold text-foreground">{{ t("settings.theme") }}</h2>
          </div>
          <p class="mb-3.5 text-xs text-muted-foreground">{{ t("settings.themeDesc") }}</p>
          <div class="grid grid-cols-3 gap-2">
            <button
              v-for="opt in themeOptions"
              :key="opt.id"
              type="button"
              class="flex items-center justify-center gap-2 rounded-lg border px-3 py-2.5 text-xs font-medium transition-colors"
              :class="
                theme === opt.id
                  ? 'border-primary/45 bg-accent text-accent-foreground'
                  : 'border-border bg-background text-muted-foreground hover:bg-secondary hover:text-foreground'
              "
              @click="settings.setThemeMode(opt.id)"
            >
              <component :is="opt.icon" class="h-3.5 w-3.5" />
              {{ t(opt.label) }}
            </button>
          </div>
        </section>

        <section class="surface-card flex items-center justify-between gap-4 rounded-xl p-5">
          <div>
            <h2 class="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Power class="h-4 w-4 text-primary" />
              {{ t("settings.autostart") }}
            </h2>
            <p class="mt-1 text-xs text-muted-foreground">{{ t("settings.autostartDesc") }}</p>
          </div>
          <Switch :model-value="autostartEnabled" :aria-label="t('settings.autostart')" @update:model-value="toggleAutostart" />
        </section>
      </div>

      <!-- 2. Sounds -->
      <div v-else-if="activeSection === 'sound'" class="space-y-4">
        <section class="surface-card rounded-xl p-5">
          <h2 class="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Volume2 class="h-4 w-4 text-primary" />
            {{ t("sound.title") }}
          </h2>
          <p class="mt-1 text-xs text-muted-foreground">{{ t("sound.desc") }}</p>

          <div class="mt-4 rounded-lg border border-border-subtle bg-background/70 p-3.5">
            <div class="mb-2 flex items-center justify-between gap-3">
              <span class="text-xs font-medium text-foreground">{{ t("sound.volume") }}</span>
              <span class="font-mono text-xs font-semibold tabular-nums text-foreground">{{ soundVolumePercent }}%</span>
            </div>
            <input
              type="range"
              min="0"
              max="100"
              step="5"
              class="h-2 w-full accent-primary"
              :value="soundVolumePercent"
              :aria-label="t('sound.volume')"
              @input="setSoundVolume"
            />
            <p class="mt-1.5 text-[11px] text-muted-foreground">{{ t("sound.volumeDesc") }}</p>
          </div>

          <div class="mt-4 divide-y divide-border/70">
            <div
              v-for="target in soundTargets"
              :key="target"
              class="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-1 last:pb-0"
            >
              <span class="w-28 text-xs font-medium text-muted-foreground">{{ t(`sound.${target}`) }}</span>
              <div class="flex flex-1 flex-wrap items-center gap-2">
                <select
                  class="h-8 min-w-40 flex-1 rounded-lg border border-input bg-background px-2.5 text-xs outline-none focus:border-ring"
                  :value="soundValue(target)"
                  @change="onSoundSelect(target, $event)"
                >
                  <option v-if="customSoundName(target)" value="custom" disabled>{{ customSoundName(target) }}</option>
                  <option v-for="sound in PRESET_ALERT_SOUNDS" :key="sound.id" :value="sound.id">{{ t(sound.labelKey) }}</option>
                </select>
                <button
                  type="button"
                  class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-xs text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                  @click="chooseCustomSound(target)"
                >
                  <FolderOpen class="h-3.5 w-3.5" />
                  {{ t("sound.chooseCustom") }}
                </button>
                <button
                  type="button"
                  class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-xs text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                  @click="previewSound(target)"
                >
                  <Play class="h-3.5 w-3.5" />
                  {{ t("sound.preview") }}
                </button>
              </div>
            </div>
          </div>
        </section>
      </div>

      <!-- 3. Clipboard -->
      <div v-else-if="activeSection === 'clipboard'" class="space-y-4">
        <section class="surface-card rounded-xl p-5">
          <div class="flex items-center justify-between gap-4">
            <div>
              <h2 class="flex items-center gap-2 text-sm font-semibold text-foreground">
                <Scissors class="h-4 w-4 text-primary" />
                {{ t("clipboardSettings.title") }}
              </h2>
              <p class="mt-1 text-xs text-muted-foreground">{{ t("clipboardSettings.desc") }}</p>
            </div>
            <Switch
              :model-value="clipboardStore.monitoring"
              :aria-label="t('clipboardSettings.title')"
              @update:model-value="clipboardStore.toggleMonitoring()"
            />
          </div>

          <div
            v-if="clipboardStore.monitoring && clipboardStore.diskAccess !== 'unsupported'"
            class="mt-3 flex flex-wrap items-center gap-2"
          >
            <button
              type="button"
              class="inline-flex h-7 items-center gap-1.5 rounded-lg border border-primary/35 bg-accent px-2.5 text-xs font-medium text-accent-foreground transition-colors hover:bg-primary hover:text-primary-foreground"
              @click="clipboardStore.openDiskAccessSettings().catch(console.error)"
            >
              {{ t("clipboard.openDiskAccess") }}
            </button>
            <button
              type="button"
              class="inline-flex h-7 items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-xs text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
              @click="clipboardStore.refreshDiskAccess().catch(console.error)"
            >
              {{ t("clipboard.recheckDiskAccess") }}
            </button>
          </div>

          <div class="mt-5 space-y-4 border-t border-border pt-4">
            <div class="flex items-center justify-between gap-3">
              <span class="text-xs font-medium text-muted-foreground">{{ t("clipboardSettings.shortcut") }}</span>
              <div class="flex items-center gap-2">
                <div
                  class="min-w-[160px] cursor-pointer rounded-lg border px-3 py-1.5 text-center font-mono text-xs transition-colors"
                  :class="recordingShortcut ? 'border-primary bg-accent text-accent-foreground ring-2 ring-primary/20' : 'border-border bg-background text-foreground hover:bg-secondary'"
                  tabindex="0"
                  @click="startRecording"
                  @keydown="recordKey"
                >
                  {{ recordingShortcut ? t("clipboardSettings.pressKeys") : settings.clipboardShortcut }}
                </div>
                <button
                  v-if="settings.clipboardShortcut !== DEFAULT_SHORTCUT"
                  type="button"
                  class="text-xs text-muted-foreground transition-colors hover:text-primary"
                  @click="resetShortcut"
                >
                  {{ t("clipboardSettings.reset") }}
                </button>
              </div>
            </div>

            <div>
              <div class="mb-2 inline-flex gap-1 rounded-lg border border-border bg-background p-1">
                <button
                  v-for="m in (['none', 'time', 'count'] as const)"
                  :key="m"
                  type="button"
                  class="rounded-md px-3 py-1 text-xs font-medium transition-colors"
                  :class="clipboardRetention.mode === m ? 'bg-primary text-primary-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'"
                  @click="setRetentionMode(m)"
                >
                  {{ t(`clipboardSettings.mode${m[0].toUpperCase() + m.slice(1)}`) }}
                </button>
              </div>

              <div v-if="clipboardRetention.mode === 'time'" class="mt-2 flex flex-wrap items-center gap-2">
                <button
                  v-for="d in [1, 3, 7, 30]"
                  :key="d"
                  type="button"
                  class="rounded-md border px-2.5 py-1 text-xs transition-colors"
                  :class="clipboardRetention.days === d ? 'border-primary/40 bg-accent text-accent-foreground' : 'border-border bg-background text-muted-foreground hover:bg-secondary'"
                  @click="setRetentionDays(d)"
                >
                  {{ t(`clipboardSettings.day${d}`) }}
                </button>
                <div class="flex items-center gap-1.5">
                  <Input v-model.number="customDays" type="number" min="1" class="h-8 w-16 text-xs" @change="onCustomDays" />
                  <span class="text-xs text-muted-foreground">{{ t("clipboardSettings.days") }}</span>
                </div>
              </div>

              <div v-if="clipboardRetention.mode === 'count'" class="mt-2 flex flex-wrap items-center gap-2">
                <button
                  v-for="c in [100, 200, 300, 500]"
                  :key="c"
                  type="button"
                  class="rounded-md border px-2.5 py-1 text-xs transition-colors"
                  :class="clipboardRetention.count === c ? 'border-primary/40 bg-accent text-accent-foreground' : 'border-border bg-background text-muted-foreground hover:bg-secondary'"
                  @click="setRetentionCount(c)"
                >
                  {{ t(`clipboardSettings.count${c}`) }}
                </button>
                <div class="flex items-center gap-1.5">
                  <Input v-model.number="customCount" type="number" min="10" class="h-8 w-20 text-xs" @change="onCustomCount" />
                  <span class="text-xs text-muted-foreground">{{ t("clipboardSettings.items") }}</span>
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>

      <!-- 4. AI Service -->
      <div v-else-if="activeSection === 'ai'" class="space-y-4">
        <section class="surface-card rounded-xl p-5">
          <h2 class="mb-4 flex items-center gap-2 text-sm font-semibold text-foreground">
            <Sparkles class="h-4 w-4 text-primary" />
            {{ t("settings.aiConfig") }}
          </h2>
          <div class="space-y-3.5">
            <label class="block">
              <span class="mb-1 block text-xs font-medium text-muted-foreground">{{ t("settings.provider") }}</span>
              <select
                v-model="aiConfig.provider"
                class="h-9 w-full rounded-lg border border-input bg-background px-3 text-xs outline-none focus:border-ring"
                @change="settings.saveAiConfig"
              >
                <option value="deepseek">DeepSeek</option>
                <option value="openai">OpenAI</option>
                <option value="custom">Custom</option>
              </select>
            </label>
            <label class="block">
              <span class="mb-1 block text-xs font-medium text-muted-foreground">{{ t("settings.apiUrl") }}</span>
              <Input v-model="aiConfig.api_url" class="h-9 text-xs" @blur="settings.saveAiConfig" />
            </label>
            <label class="block">
              <span class="mb-1 block text-xs font-medium text-muted-foreground">{{ t("settings.apiKey") }}</span>
              <Input v-model="aiConfig.api_key" type="password" class="h-9 text-xs" placeholder="sk-..." @blur="settings.saveAiConfig" />
            </label>
            <label class="block">
              <span class="mb-1 block text-xs font-medium text-muted-foreground">{{ t("settings.model") }}</span>
              <Input v-model="aiConfig.model" class="h-9 text-xs" @blur="settings.saveAiConfig" />
            </label>

            <div class="flex items-center justify-between gap-4 border-t border-border/70 pt-3">
              <div>
                <span class="block text-xs font-medium text-foreground">{{ t("settings.reasoningEnabled") }}</span>
                <span class="mt-0.5 block text-[11px] text-muted-foreground">{{ t("settings.reasoningEnabledDesc") }}</span>
              </div>
              <Switch
                :model-value="aiConfig.reasoning_enabled"
                size="sm"
                @update:model-value="aiConfig.reasoning_enabled = $event; settings.saveAiConfig()"
              />
            </div>

            <div v-if="aiConfig.reasoning_enabled">
              <span class="mb-1.5 block text-xs font-medium text-muted-foreground">{{ t("settings.reasoningEffort") }}</span>
              <div class="inline-flex gap-1 rounded-lg border border-border bg-background p-1">
                <button
                  v-for="level in ['low', 'medium', 'high']"
                  :key="level"
                  type="button"
                  class="rounded-md px-3 py-1 text-xs font-medium transition-colors"
                  :class="aiConfig.reasoning_effort === level ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'"
                  @click="aiConfig.reasoning_effort = level; settings.saveAiConfig()"
                >
                  {{ t("settings.effort." + level) }}
                </button>
              </div>
            </div>

            <div class="pt-1">
              <div class="mb-1 flex items-center justify-between">
                <span class="text-xs font-medium text-muted-foreground">{{ t("settings.temperature") }}</span>
                <span class="font-mono text-xs tabular-nums text-foreground">{{ aiConfig.temperature.toFixed(1) }}</span>
              </div>
              <input
                v-model.number="aiConfig.temperature"
                type="range"
                min="0"
                max="2"
                step="0.1"
                class="w-full accent-primary"
                @change="settings.saveAiConfig"
              />
              <div class="mt-0.5 flex justify-between text-[10px] text-subtle-foreground">
                <span>{{ t("settings.temperatureLow") }}</span>
                <span>{{ t("settings.temperatureHigh") }}</span>
              </div>
            </div>

            <div class="flex items-center gap-3 pt-2">
              <button
                type="button"
                class="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-xs font-medium text-primary-foreground shadow-xs transition-colors hover:bg-primary/90 disabled:opacity-45"
                :disabled="aiTesting || !aiConfig.api_key"
                @click="testAi"
              >
                <Save class="h-3.5 w-3.5" />
                {{ aiTesting ? t("settings.testing") : t("settings.testConnection") }}
              </button>
              <span
                v-if="aiTestResult"
                class="truncate text-xs"
                :class="aiTestResult.startsWith('Success') ? 'text-success' : 'text-destructive'"
              >
                {{ aiTestResult }}
              </span>
            </div>
          </div>
        </section>
      </div>

      <!-- 5. Multi-device Sync -->
      <div v-else-if="activeSection === 'sync'" class="space-y-4">
        <section class="surface-card rounded-xl p-5">
          <div class="mb-4 flex items-center justify-between">
            <h2 class="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Cloud class="h-4 w-4 text-primary" />
              {{ t("settings.sync") }}
            </h2>
            <Badge
              :variant="
                !syncStore.isConfigured
                  ? 'secondary'
                  : syncStore.statusText === 'connected'
                    ? 'success'
                    : syncStore.statusText === 'syncing'
                      ? 'warning'
                      : 'destructive'
              "
            >
              {{ syncStore.statusText }}
            </Badge>
          </div>

          <div v-if="syncStore.isConfigured" class="space-y-3.5">
            <div class="rounded-lg border border-border-subtle bg-background/70 px-3.5 py-2.5 text-xs">
              <div class="font-mono text-foreground">{{ syncStore.config?.server_url }}</div>
              <div class="mt-0.5 text-muted-foreground">{{ syncStore.config?.device_name }}</div>
            </div>
            <div class="flex items-center gap-2">
              <button
                type="button"
                class="inline-flex h-8 items-center rounded-lg bg-primary px-3.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-45"
                :disabled="syncStore.isSyncing"
                @click="syncStore.syncNow()"
              >
                {{ syncStore.isSyncing ? t("settings.syncing") : t("settings.syncNow") }}
              </button>
              <button
                type="button"
                class="inline-flex h-8 items-center rounded-lg border border-destructive/30 px-3 text-xs text-destructive transition-colors hover:bg-destructive/10"
                @click="syncStore.disconnect()"
              >
                {{ t("settings.syncDisconnect") }}
              </button>
            </div>
            <p v-if="syncStore.lastSyncAt" class="text-xs text-muted-foreground">
              {{ t("settings.syncLastSync") }}: {{ new Date(syncStore.lastSyncAt).toLocaleString() }}
              <span v-if="syncStore.lastSyncResult">
                ({{ syncStore.lastSyncResult.pushed_count > 0 ? `↑${syncStore.lastSyncResult.pushed_count}` : ""
                }}{{ syncStore.lastSyncResult.pulled_count > 0 ? ` ↓${syncStore.lastSyncResult.pulled_count}` : ""
                }}{{ syncStore.lastSyncResult.conflict_count > 0 ? ` ⚠${syncStore.lastSyncResult.conflict_count}` : "" }})
              </span>
            </p>
          </div>

          <div v-else class="space-y-3">
            <p class="text-xs text-muted-foreground">{{ t("settings.syncDesc") }}</p>
            <label class="block">
              <span class="mb-1 block text-xs font-medium text-muted-foreground">{{ t("settings.syncServerUrl") }}</span>
              <Input v-model="syncServerUrl" type="text" :placeholder="t('settings.syncServerUrlPlaceholder')" class="h-9 text-xs" />
            </label>
            <label class="block">
              <span class="mb-1 block text-xs font-medium text-muted-foreground">{{ t("settings.syncPairingCode") }}</span>
              <Input v-model="syncPairingCode" type="text" placeholder="000000" maxlength="6" class="h-9 font-mono text-xs tracking-widest" />
            </label>
            <label class="block">
              <span class="mb-1 block text-xs font-medium text-muted-foreground">{{ t("settings.syncDeviceName") }}</span>
              <Input v-model="syncDeviceName" type="text" :placeholder="t('settings.syncDeviceNamePlaceholder')" class="h-9 text-xs" />
            </label>
            <button
              type="button"
              class="inline-flex h-8 items-center rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground shadow-xs transition-colors hover:bg-primary/90 disabled:opacity-45"
              :disabled="!syncServerUrl || !syncPairingCode"
              @click="syncPair()"
            >
              {{ t("settings.syncConnect") }}
            </button>
            <p v-if="syncErrorText" class="text-xs text-destructive">{{ syncErrorText }}</p>
          </div>
        </section>
      </div>

      <!-- 6. About -->
      <div v-else class="space-y-4">
        <section class="surface-card rounded-xl p-6">
          <h2 class="mb-4 text-sm font-semibold text-foreground">{{ t("settings.about") }}</h2>
          <div class="flex flex-col gap-5 sm:flex-row sm:items-center">
            <img src="/nalu-logo.png" alt="Nalu" class="w-40 shrink-0 rounded-xl" />
            <div class="space-y-1.5 text-xs leading-relaxed text-muted-foreground">
              <p class="text-sm font-semibold text-foreground">Nalu v{{ appVersion }}</p>
              <p>{{ t("settings.aboutText1") }}</p>
              <p>{{ t("settings.aboutText2") }}</p>
              <p>{{ t("settings.aboutText3") }}</p>
            </div>
          </div>
        </section>
      </div>
    </div>
  </div>
</template>
