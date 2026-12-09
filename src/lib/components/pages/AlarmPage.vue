<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import {
  AlarmClock,
  Clock,
  FolderOpen,
  Play,
  Plus,
  SkipForward,
  Trash2,
  Volume2,
} from "lucide-vue-next";
import type { Alarm } from "$lib/types";
import { useI18n } from "$lib/i18n";
import { Input } from "$lib/components/ui/input";
import PageHeader from "$lib/components/ui/PageHeader.vue";
import Badge from "$lib/components/ui/Badge.vue";
import Switch from "$lib/components/ui/Switch.vue";
import EmptyState from "$lib/components/ui/EmptyState.vue";
import { useAiRefresh } from "$lib/composables/useAiRefresh";
import { useSettingsStore, type SoundChoice } from "$lib/stores/settingsStore";
import { PRESET_ALERT_SOUNDS, playAlertChime } from "$lib/utils/alertSound";

const { t } = useI18n();
const settings = useSettingsStore();
const alarms = ref<Alarm[]>([]);
const newTime = ref("08:00");
const newLabel = ref("");
const newRepeat = ref("none");
const newSoundChoice = ref<SoundChoice | null>(null);
const quickTimes = ["07:30", "08:00", "09:00", "22:30"];

interface CopiedSound {
  path: string;
  name: string;
}

const activeAlarms = computed(() => alarms.value.filter((alarm) => alarm.active));
const skippedAlarms = computed(() => alarms.value.filter((alarm) => alarm.active && alarm.skip_next));
const nextAlarm = computed(() => {
  return alarms.value
    .filter((alarm) => alarm.active && !alarm.skip_next)
    .map((alarm) => ({ alarm, date: nextAlarmDate(alarm) }))
    .filter((item): item is { alarm: Alarm; date: Date } => !!item.date)
    .sort((a, b) => a.date.getTime() - b.date.getTime())[0];
});

async function loadAlarms() {
  try {
    alarms.value = await invoke("get_alarms");
  } catch (error) {
    console.error(error);
  }
}

async function addAlarm() {
  if (!newTime.value) return;
  await invoke("add_alarm", {
    time: newTime.value,
    label: newLabel.value.trim(),
    repeat: newRepeat.value,
    sound: encodeSound(newSoundChoice.value),
  });
  newLabel.value = "";
  newRepeat.value = "none";
  newSoundChoice.value = null;
  await loadAlarms();
}

async function skipNextAlarm(id: string) {
  await invoke("skip_next_alarm", { id });
  await loadAlarms();
}

async function toggleAlarm(id: string) {
  await invoke("toggle_alarm", { id });
  await loadAlarms();
}

async function deleteAlarm(id: string) {
  await invoke("delete_alarm", { id });
  await loadAlarms();
}

async function updateAlarmSound(id: string, choice: SoundChoice | null) {
  await invoke("update_alarm_sound", { id, sound: encodeSound(choice) });
  await loadAlarms();
}

function encodeSound(choice: SoundChoice | null) {
  return choice ? JSON.stringify(choice) : null;
}

function decodeSound(sound?: string | null): SoundChoice | null {
  if (!sound) return null;
  try {
    const parsed = JSON.parse(sound) as SoundChoice;
    if (parsed.type === "synth") return parsed;
    if (parsed.type === "preset" && parsed.id) return parsed;
    if (parsed.type === "custom" && parsed.path) return parsed;
  } catch (error) {
    console.warn("[AlarmPage] invalid alarm sound:", error);
  }
  return null;
}

function soundValue(choice: SoundChoice | null) {
  if (!choice) return "default";
  if (choice.type === "preset") return choice.id;
  return choice.type;
}

function soundName(choice: SoundChoice | null) {
  if (!choice) return t("sound.defaultAlarm");
  if (choice.type === "custom") return choice.name;
  if (choice.type === "synth") return t("sound.synth");
  const preset = PRESET_ALERT_SOUNDS.find((item) => item.id === choice.id);
  return preset ? t(preset.labelKey) : t("sound.defaultAlarm");
}

function alarmSoundChoice(alarm: Alarm) {
  return decodeSound(alarm.sound);
}

function choiceFromValue(value: string): SoundChoice | null {
  if (value === "default") return null;
  if (value === "synth") return { type: "synth" };
  return { type: "preset", id: value };
}

function onNewSoundSelect(event: Event) {
  const value = event.target instanceof HTMLSelectElement ? event.target.value : "default";
  newSoundChoice.value = choiceFromValue(value);
}

async function onAlarmSoundSelect(alarm: Alarm, event: Event) {
  const value = event.target instanceof HTMLSelectElement ? event.target.value : "default";
  await updateAlarmSound(alarm.id, choiceFromValue(value));
}

async function pickCustomSound() {
  const selected = await open({
    multiple: false,
    filters: [{ name: "Audio", extensions: ["mp3", "wav", "ogg", "m4a", "aac", "flac"] }],
  });
  if (typeof selected !== "string") return null;
  return invoke<CopiedSound>("copy_custom_sound", { path: selected });
}

async function chooseCustomSoundForNew() {
  const copied = await pickCustomSound();
  if (!copied) return;
  newSoundChoice.value = { type: "custom", path: copied.path, name: copied.name };
}

async function chooseCustomSoundForAlarm(id: string) {
  const copied = await pickCustomSound();
  if (!copied) return;
  await updateAlarmSound(id, { type: "custom", path: copied.path, name: copied.name });
}

function previewNewSound() {
  playAlertChime(newSoundChoice.value ?? settings.soundSettings.alarm, settings.soundSettings.volume);
}

function previewAlarmSound(alarm: Alarm) {
  playAlertChime(alarmSoundChoice(alarm) ?? settings.soundSettings.alarm, settings.soundSettings.volume);
}

function setQuickTime(time: string) {
  newTime.value = time;
}

function parseAlarmTime(time: string) {
  const [hours, minutes] = time.split(":").map(Number);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return null;
  return { hours, minutes };
}

function repeatMatchesDate(repeat: string, date: Date) {
  const day = date.getDay();
  if (repeat === "weekdays") return day >= 1 && day <= 5;
  if (repeat === "weekends") return day === 0 || day === 6;
  return true;
}

function nextAlarmDate(alarm: Alarm) {
  const parsed = parseAlarmTime(alarm.time);
  if (!parsed) return null;
  const now = new Date();
  for (let offset = 0; offset <= 7; offset += 1) {
    const candidate = new Date(now);
    candidate.setDate(now.getDate() + offset);
    candidate.setHours(parsed.hours, parsed.minutes, 0, 0);
    if (!repeatMatchesDate(alarm.repeat, candidate)) continue;
    if (candidate.getTime() > now.getTime()) return candidate;
  }
  return null;
}

function dayLabel(date: Date) {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const target = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diff = Math.round((target - today) / 86400000);
  if (diff === 0) return t("alarm.today");
  if (diff === 1) return t("alarm.tomorrow");
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

function nextLabel(alarm: Alarm) {
  if (!alarm.active) return t("alarm.disabled");
  if (alarm.skip_next) return t("alarm.skippedOnce");
  const date = nextAlarmDate(alarm);
  if (!date) return t("alarm.noNext");
  return `${dayLabel(date)} ${alarm.time}`;
}

onMounted(loadAlarms);
useAiRefresh(loadAlarms);
</script>

<template>
  <div class="mx-auto max-w-6xl px-4 py-6 sm:px-6">
    <PageHeader :title="t('alarm.title')" :subtitle="t('alarm.subtitle')">
      <template #icon>
        <span class="flex h-8 w-8 items-center justify-center rounded-lg bg-accent text-primary">
          <AlarmClock class="h-4 w-4" />
        </span>
      </template>
      <template #actions>
        <Badge variant="accent">{{ activeAlarms.length }} {{ t("alarm.activeCount") }}</Badge>
        <Badge v-if="skippedAlarms.length" variant="warning">{{ skippedAlarms.length }} {{ t("alarm.skippedCount") }}</Badge>
      </template>
    </PageHeader>

    <div class="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
      <!-- Left Column: Next Ring Hero + Alarm List -->
      <div class="space-y-4">
        <div class="surface-card flex flex-wrap items-center justify-between gap-4 rounded-xl p-5">
          <div>
            <div class="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              <Clock class="h-3.5 w-3.5 text-primary" />
              {{ t("alarm.nextRing") }}
            </div>
            <div class="mt-2 font-mono text-4xl font-bold tracking-tight tabular-nums text-foreground">
              {{ nextAlarm ? nextAlarm.alarm.time : "--:--" }}
            </div>
            <p class="mt-1 text-xs text-muted-foreground">
              {{ nextAlarm ? `${dayLabel(nextAlarm.date)} · ${nextAlarm.alarm.label || t("alarm.untitled")}` : t("alarm.noNext") }}
            </p>
          </div>
          <Badge v-if="nextAlarm" variant="accent">
            {{ t(`alarm.repeatOptions.${nextAlarm.alarm.repeat}`) }}
          </Badge>
        </div>

        <section>
          <div class="mb-2.5 flex items-center justify-between px-0.5">
            <h2 class="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              {{ t("alarm.allAlarms") }}
            </h2>
            <span class="font-mono text-[11px] tabular-nums text-muted-foreground">
              {{ alarms.length }} {{ t("alarm.totalCount") }}
            </span>
          </div>

          <div v-if="alarms.length === 0">
            <EmptyState :title="t('alarm.noAlarms')">
              <template #icon>
                <AlarmClock class="h-5 w-5" />
              </template>
            </EmptyState>
          </div>

          <div v-else class="space-y-2.5">
            <div
              v-for="alarm in alarms"
              :key="alarm.id"
              class="surface-card flex flex-col gap-3 rounded-xl p-4 transition-opacity sm:flex-row sm:items-center"
              :class="{ 'opacity-55': !alarm.active }"
            >
              <div class="font-mono text-3xl font-bold leading-none tabular-nums text-foreground sm:w-24">
                {{ alarm.time }}
              </div>

              <div class="min-w-0 flex-1">
                <div class="truncate text-sm font-semibold text-foreground">
                  {{ alarm.label || t("alarm.untitled") }}
                </div>
                <div class="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <Badge variant="secondary">{{ t(`alarm.repeatOptions.${alarm.repeat}`) }}</Badge>
                  <Badge :variant="alarm.active ? 'accent' : 'outline'">{{ nextLabel(alarm) }}</Badge>
                  <Badge variant="outline">
                    <Volume2 class="h-3 w-3" />
                    {{ soundName(alarmSoundChoice(alarm)) }}
                  </Badge>
                </div>
              </div>

              <div class="flex flex-wrap items-center gap-1.5 sm:justify-end">
                <select
                  class="h-8 max-w-[144px] rounded-lg border border-input bg-background px-2 text-xs outline-none focus:border-ring"
                  :value="soundValue(alarmSoundChoice(alarm))"
                  :title="t('alarm.sound')"
                  @change="onAlarmSoundSelect(alarm, $event)"
                >
                  <option value="default">{{ t("sound.defaultAlarm") }}</option>
                  <option v-if="alarmSoundChoice(alarm)?.type === 'custom'" value="custom" disabled>
                    {{ soundName(alarmSoundChoice(alarm)) }}
                  </option>
                  <option v-for="sound in PRESET_ALERT_SOUNDS" :key="sound.id" :value="sound.id">
                    {{ t(sound.labelKey) }}
                  </option>
                </select>

                <button
                  type="button"
                  class="flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                  :title="t('sound.chooseCustom')"
                  @click="chooseCustomSoundForAlarm(alarm.id)"
                >
                  <FolderOpen class="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  class="flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                  :title="t('sound.preview')"
                  @click="previewAlarmSound(alarm)"
                >
                  <Play class="h-3.5 w-3.5" />
                </button>
                <button
                  v-if="alarm.active"
                  type="button"
                  class="flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-secondary"
                  :title="alarm.skip_next ? t('alarm.cancelSkip') : t('alarm.skipNext')"
                  @click="skipNextAlarm(alarm.id)"
                >
                  <SkipForward class="h-3.5 w-3.5" :class="alarm.skip_next ? 'text-warning' : 'text-muted-foreground'" />
                </button>

                <Switch
                  :model-value="alarm.active"
                  size="sm"
                  :aria-label="alarm.active ? t('alarm.disable') : t('alarm.enable')"
                  @update:model-value="toggleAlarm(alarm.id)"
                />

                <button
                  type="button"
                  class="flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                  :title="t('common.delete')"
                  @click="deleteAlarm(alarm.id)"
                >
                  <Trash2 class="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        </section>
      </div>

      <!-- Right Column: Sticky Set Alarm Card -->
      <form class="surface-card sticky top-5 rounded-xl p-5" @submit.prevent="addAlarm">
        <div class="mb-4 flex items-center justify-between gap-2">
          <h2 class="text-sm font-semibold text-foreground">{{ t("alarm.setAlarm") }}</h2>
          <div class="flex flex-wrap justify-end gap-1">
            <button
              v-for="time in quickTimes"
              :key="time"
              type="button"
              class="rounded-md border px-2 py-0.5 font-mono text-[11px] tabular-nums transition-colors"
              :class="newTime === time ? 'border-primary/40 bg-accent text-accent-foreground' : 'border-border bg-background text-muted-foreground hover:bg-secondary hover:text-foreground'"
              @click="setQuickTime(time)"
            >
              {{ time }}
            </button>
          </div>
        </div>

        <div class="space-y-3.5">
          <div class="grid gap-3 sm:grid-cols-[124px_minmax(0,1fr)]">
            <label class="block">
              <span class="mb-1 block text-xs font-medium text-muted-foreground">{{ t("alarm.time") }}</span>
              <Input v-model="newTime" type="time" class="h-9 w-full font-mono text-sm" />
            </label>
            <label class="block">
              <span class="mb-1 block text-xs font-medium text-muted-foreground">{{ t("alarm.label") }}</span>
              <Input v-model="newLabel" type="text" class="h-9 w-full text-sm" :placeholder="t('alarm.labelPlaceholder')" />
            </label>
          </div>

          <label class="block">
            <span class="mb-1 block text-xs font-medium text-muted-foreground">{{ t("alarm.repeat") }}</span>
            <select v-model="newRepeat" class="h-9 w-full rounded-lg border border-input bg-background px-3 text-xs outline-none focus:border-ring">
              <option value="none">{{ t("alarm.repeatOptions.none") }}</option>
              <option value="daily">{{ t("alarm.repeatOptions.daily") }}</option>
              <option value="weekdays">{{ t("alarm.repeatOptions.weekdays") }}</option>
              <option value="weekends">{{ t("alarm.repeatOptions.weekends") }}</option>
            </select>
          </label>

          <div>
            <span class="mb-1 block text-xs font-medium text-muted-foreground">{{ t("alarm.sound") }}</span>
            <div class="flex items-center gap-1.5">
              <select
                class="h-9 min-w-0 flex-1 rounded-lg border border-input bg-background px-2.5 text-xs outline-none focus:border-ring"
                :value="soundValue(newSoundChoice)"
                @change="onNewSoundSelect"
              >
                <option value="default">{{ t("sound.defaultAlarm") }}</option>
                <option v-if="newSoundChoice?.type === 'custom'" value="custom" disabled>{{ newSoundChoice.name }}</option>
                <option v-for="sound in PRESET_ALERT_SOUNDS" :key="sound.id" :value="sound.id">{{ t(sound.labelKey) }}</option>
              </select>
              <button
                type="button"
                class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                :title="t('sound.chooseCustom')"
                @click="chooseCustomSoundForNew"
              >
                <FolderOpen class="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                :title="t('sound.preview')"
                @click="previewNewSound"
              >
                <Play class="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <button
            type="submit"
            class="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground shadow-xs transition-colors hover:bg-primary/90"
          >
            <Plus class="h-4 w-4" />
            {{ t("common.add") }}
          </button>
        </div>
      </form>
    </div>
  </div>
</template>
