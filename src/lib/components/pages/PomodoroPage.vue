<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { storeToRefs } from "pinia";
import {
  Coffee,
  Eraser,
  Maximize2,
  Minimize2,
  Minus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  SkipForward,
  Timer,
  Volume2,
  VolumeX,
} from "lucide-vue-next";
import { useI18n } from "$lib/i18n";
import PageHeader from "$lib/components/ui/PageHeader.vue";
import Badge from "$lib/components/ui/Badge.vue";
import Switch from "$lib/components/ui/Switch.vue";
import { useMobile } from "$lib/composables/useMobile";
import { usePomodoroStore } from "$lib/stores/pomodoroStore";
import type { PomodoroFlowConfig, PomodoroOverlayMode } from "$lib/types";

const { t, locale } = useI18n();
const { isMobilePlatform, isDesktopPlatform } = useMobile();
const pomodoroStore = usePomodoroStore();
const {
  state: timerState,
  flowConfig,
  workMinutes,
  breakMinutes,
  formattedTime,
  formattedWaitingTime,
  progress,
  progressPercent,
} = storeToRefs(pomodoroStore);

const savedTimes = computed(() =>
  flowConfig.value.daily_times.map((minutes) =>
    [Math.floor(minutes / 60), minutes % 60].map((n) => String(n).padStart(2, "0")).join(":"),
  ),
);
const timeDraft = ref<string[] | null>(null);
const displayedTimes = computed(() => timeDraft.value ?? savedTimes.value);
const validTimes = computed(() => {
  const [a, b, c, d] = displayedTimes.value;
  return Boolean(a && b && c && d && a < b && b <= c && c < d);
});

function editTime(index: number, event: Event) {
  const times = [...displayedTimes.value];
  times[index] = (event.target as HTMLInputElement).value;
  timeDraft.value = times.every((time, i) => time === savedTimes.value[i]) ? null : times;
}

function saveTimes() {
  if (!validTimes.value) return;
  const [a, b, c, d] = displayedTimes.value.map((time) => {
    const [hours, minutes] = time.split(":").map(Number);
    return hours * 60 + minutes;
  });
  patchFlowConfig("daily_times", [a, b, c, d]);
  timeDraft.value = null;
}

const durationPulse = ref(false);
const presets = computed(() => [
  { work: 25, break: 5, tag: locale.value === "zh" ? "经典" : "Classic" },
  { work: 50, break: 10, tag: locale.value === "zh" ? "深度" : "Deep" },
  { work: 90, break: 15, tag: locale.value === "zh" ? "心流" : "Flow" },
]);

const autoStartDelayOptions = [5, 10, 15, 30];
const reminderIntervalOptions = [30, 60, 120];
const longBreakOptions = [10, 15, 20];
const overlayModeOptions = computed<Array<{ value: PomodoroOverlayMode; label: string }>>(() => [
  { value: "fullscreen", label: t("pomodoro.overlayModeFullscreen") },
  { value: "mini", label: t("pomodoro.overlayModeMini") },
  { value: "off", label: t("pomodoro.overlayModeOff") },
]);

const tickMarks = Array.from({ length: 60 }, (_, index) => {
  const angle = (index * 6 - 90) * (Math.PI / 180);
  const major = index % 5 === 0;
  const rOuter = 57;
  const rInner = major ? 53.5 : 55.2;
  return {
    index,
    major,
    x1: 60 + rInner * Math.cos(angle),
    y1: 60 + rInner * Math.sin(angle),
    x2: 60 + rOuter * Math.cos(angle),
    y2: 60 + rOuter * Math.sin(angle),
  };
});

const ringRadius = 47;
const ringCircumference = 2 * Math.PI * ringRadius;

const phaseLabel = computed(() => {
  if (timerState.value.is_break) {
    return timerState.value.is_long_break ? t("pomodoro.longBreak") : t("pomodoro.break");
  }
  return t("pomodoro.focus");
});
const phaseDescription = computed(() =>
  timerState.value.is_break ? t("pomodoro.breakDesc") : t("pomodoro.focusDesc"),
);
const statusLabel = computed(() => {
  if (timerState.value.pending_transition === "work-end") return t("pomodoro.waitingForBreak");
  if (timerState.value.pending_transition === "break-end") return t("pomodoro.waitingForFocus");
  return timerState.value.is_running ? t("pomodoro.running") : t("pomodoro.paused");
});
const totalMinutes = computed(() => {
  const sec = timerState.value.is_break
    ? timerState.value.is_long_break
      ? flowConfig.value.long_break_duration
      : timerState.value.break_duration
    : timerState.value.work_duration;
  return Math.round(sec / 60);
});
const activeCycleDots = computed(() => {
  const count = timerState.value.completed_count;
  if (count <= 0) return 0;
  return count % 4 || 4;
});

let durationPulseTimer: ReturnType<typeof setTimeout> | null = null;

function vibrate(pattern: number | number[]) {
  if (!isMobilePlatform.value || typeof navigator === "undefined" || !navigator.vibrate) return;
  try {
    navigator.vibrate(pattern);
  } catch {}
}

function pulseDuration() {
  durationPulse.value = false;
  if (durationPulseTimer) clearTimeout(durationPulseTimer);
  requestAnimationFrame(() => {
    durationPulse.value = true;
    durationPulseTimer = setTimeout(() => {
      durationPulse.value = false;
      durationPulseTimer = null;
    }, 260);
  });
}

async function applyDuration() {
  await pomodoroStore.setDuration(workMinutes.value, breakMinutes.value);
  pulseDuration();
  vibrate(8);
}

async function stepWork(delta: number) {
  workMinutes.value = Math.min(120, Math.max(1, (Number(workMinutes.value) || 25) + delta));
  await applyDuration();
}

async function stepBreak(delta: number) {
  breakMinutes.value = Math.min(60, Math.max(1, (Number(breakMinutes.value) || 5) + delta));
  await applyDuration();
}

async function applyPreset(work: number, breakValue: number) {
  workMinutes.value = work;
  breakMinutes.value = breakValue;
  await applyDuration();
}

function patchFlowConfig<K extends keyof PomodoroFlowConfig>(key: K, value: PomodoroFlowConfig[K]) {
  void pomodoroStore.updateFlowConfig({ [key]: value });
}

async function openMiniWindow() {
  await pomodoroStore.showOverlay("mini");
}

async function openFullscreenWindow() {
  await pomodoroStore.showOverlay("fullscreen");
}

function handleKeydown(event: KeyboardEvent) {
  if (event.code !== "Space") return;
  const target = event.target as HTMLElement | null;
  if (target && (target.matches("input, textarea, button") || target.isContentEditable)) {
    return;
  }
  event.preventDefault();
  void pomodoroStore.toggle();
}

onMounted(async () => {
  await pomodoroStore.init();
  await pomodoroStore.refresh();
  window.addEventListener("keydown", handleKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", handleKeydown);
  if (durationPulseTimer) clearTimeout(durationPulseTimer);
});
</script>

<template>
  <div class="mx-auto max-w-5xl px-4 py-6 sm:px-6">
    <PageHeader :title="t('pomodoro.title')" :subtitle="t('pomodoro.subtitle')">
      <template #icon>
        <span class="flex h-8 w-8 items-center justify-center rounded-lg bg-accent text-primary">
          <Timer class="h-4 w-4" />
        </span>
      </template>
      <template #actions>
        <button
          type="button"
          class="inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors"
          :class="
            flowConfig.muted
              ? 'border-warning/40 bg-warning/12 text-warning hover:bg-warning/20'
              : 'border-border bg-card text-muted-foreground hover:border-primary/35 hover:bg-secondary hover:text-foreground'
          "
          :title="flowConfig.muted ? t('pomodoro.unmute') : t('pomodoro.mute')"
          @click="pomodoroStore.toggleMute()"
        >
          <VolumeX v-if="flowConfig.muted" class="h-3.5 w-3.5" />
          <Volume2 v-else class="h-3.5 w-3.5" />
          <span>{{ flowConfig.muted ? t("pomodoro.muted") : t("pomodoro.mute") }}</span>
        </button>
        <button
          v-if="isDesktopPlatform"
          type="button"
          class="inline-flex h-7 items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/35 hover:bg-secondary hover:text-foreground"
          @click="openMiniWindow"
        >
          <Minimize2 class="h-3.5 w-3.5" />
          <span>{{ t("pomodoro.openMiniWindow") }}</span>
        </button>
        <button
          v-if="isDesktopPlatform"
          type="button"
          class="inline-flex h-7 items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/35 hover:bg-secondary hover:text-foreground"
          @click="openFullscreenWindow"
        >
          <Maximize2 class="h-3.5 w-3.5" />
          <span>{{ timerState.is_break || timerState.pending_transition ? t("pomodoro.openOverlay") : t("pomodoro.previewOverlay") }}</span>
        </button>
        <Badge :variant="timerState.is_break ? 'success' : 'accent'">
          <span
            class="h-1.5 w-1.5 rounded-full"
            :class="[
              timerState.is_break ? 'bg-success' : 'bg-primary',
              timerState.is_running ? 'animate-pulse' : '',
            ]"
          />
          {{ phaseLabel }}
        </Badge>
        <Badge variant="secondary">{{ statusLabel }}</Badge>
      </template>
    </PageHeader>

    <section class="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
      <!-- Main Focus Studio Card -->
      <div class="surface-card relative overflow-hidden rounded-2xl p-6 sm:p-8">
        <!-- Subtle ambient radial glow -->
        <div
          aria-hidden="true"
          class="pointer-events-none absolute left-1/2 top-28 h-64 w-64 -translate-x-1/2 rounded-full blur-3xl transition-all duration-700"
          :class="[
            timerState.is_break ? 'bg-success/12 dark:bg-success/16' : 'bg-primary/12 dark:bg-primary/18',
            timerState.is_running ? 'scale-110 opacity-100' : 'scale-95 opacity-60',
          ]"
        />

        <!-- Inline Pending Transition Banner (mirrors fullscreen overlay for quick control) -->
        <div
          v-if="timerState.pending_transition === 'work-end'"
          class="relative mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-success/35 bg-success/10 px-4 py-3"
        >
          <div class="min-w-0">
            <div class="flex items-center gap-2 text-xs font-semibold text-success">
              <Coffee class="h-3.5 w-3.5" />
              <span>{{ t("pomodoro.workEndBadge") }}</span>
              <span v-if="(timerState.waiting_seconds ?? 0) >= 5" class="font-mono text-[11px] opacity-80">
                · {{ t("pomodoro.waitingElapsed") }} {{ formattedWaitingTime }}
              </span>
            </div>
            <p class="mt-0.5 text-xs text-muted-foreground">{{ t("pomodoro.workDone") }}</p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <button
              type="button"
              class="rounded-lg bg-success px-3 py-1.5 text-xs font-medium text-white shadow-xs transition-opacity hover:opacity-90"
              @click="pomodoroStore.start()"
            >
              {{ t("pomodoro.startBreak") }}
            </button>
            <button
              type="button"
              class="rounded-lg border border-border bg-background/80 px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-secondary"
              @click="pomodoroStore.snooze(5)"
            >
              {{ t("pomodoro.snoozeFocus5") }}
            </button>
            <button
              type="button"
              class="rounded-lg px-2 py-1.5 text-xs text-muted-foreground hover:text-foreground"
              @click="pomodoroStore.skip()"
            >
              {{ t("pomodoro.skipBreak") }}
            </button>
          </div>
        </div>

        <div
          v-else-if="timerState.pending_transition === 'break-end'"
          class="relative mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/35 bg-accent/80 px-4 py-3"
        >
          <div class="min-w-0">
            <div class="text-xs font-semibold text-primary">
              {{ t("pomodoro.breakEndBadge") }}
              <span v-if="timerState.auto_start_countdown != null" class="ml-1 font-mono">
                · {{ t("pomodoro.autoStartFocusShort").replace("{seconds}", String(timerState.auto_start_countdown)) }}
              </span>
            </div>
            <p class="mt-0.5 text-xs text-muted-foreground">{{ t("pomodoro.breakDone") }}</p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <button
              type="button"
              class="rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground shadow-xs hover:bg-primary/90"
              @click="pomodoroStore.start({ playCue: false })"
            >
              {{ t("pomodoro.startFocusNow") }}
            </button>
            <button
              type="button"
              class="rounded-lg border border-border bg-background/80 px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-secondary"
              @click="pomodoroStore.snooze(5)"
            >
              {{ t("pomodoro.snoozeBreak5") }}
            </button>
            <button
              type="button"
              class="rounded-lg px-2 py-1.5 text-xs text-muted-foreground hover:text-foreground"
              @click="pomodoroStore.dismissTransition()"
            >
              {{ t("pomodoro.pauseForNow") }}
            </button>
          </div>
        </div>

        <!-- Centered Phase Heading -->
        <div class="relative text-center">
          <div class="inline-flex items-center gap-1.5 rounded-full border border-border/80 bg-background/70 px-3 py-1 text-[11px] font-medium text-muted-foreground backdrop-blur-xs">
            <span>{{ t("pomodoro.currentPhase") }}</span>
          </div>
          <h2 class="mt-2.5 text-2xl font-bold tracking-tight text-foreground">{{ phaseLabel }}</h2>
          <p class="mx-auto mt-1 max-w-md text-xs leading-relaxed text-muted-foreground">{{ phaseDescription }}</p>
        </div>

        <!-- Precision Chronograph Timer Ring -->
        <div class="relative mx-auto my-7 aspect-square w-[248px] max-w-full">
          <svg class="h-full w-full" viewBox="0 0 120 120">
            <defs>
              <linearGradient id="pomodoro-focus-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stop-color="#6d3cf0" />
                <stop offset="55%" stop-color="#8b62f8" />
                <stop offset="100%" stop-color="#7082f8" />
              </linearGradient>
              <linearGradient id="pomodoro-break-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stop-color="#16945d" />
                <stop offset="100%" stop-color="#34c27e" />
              </linearGradient>
            </defs>

            <!-- Outer subtle dial ticks -->
            <g class="text-muted-foreground">
              <line
                v-for="tick in tickMarks"
                :key="tick.index"
                :x1="tick.x1"
                :y1="tick.y1"
                :x2="tick.x2"
                :y2="tick.y2"
                stroke="currentColor"
                :stroke-width="tick.major ? 0.9 : 0.55"
                stroke-linecap="round"
                :stroke-opacity="tick.major ? 0.34 : 0.14"
              />
            </g>

            <!-- Track ring -->
            <circle
              cx="60"
              cy="60"
              :r="ringRadius"
              fill="none"
              stroke="currentColor"
              stroke-width="4.25"
              class="text-secondary"
            />

            <!-- Progress arc -->
            <circle
              cx="60"
              cy="60"
              :r="ringRadius"
              fill="none"
              :stroke="timerState.is_break ? 'url(#pomodoro-break-grad)' : 'url(#pomodoro-focus-grad)'"
              stroke-width="4.5"
              stroke-linecap="round"
              transform="rotate(-90 60 60)"
              class="transition-[stroke-dashoffset] duration-300"
              :stroke-dasharray="ringCircumference"
              :stroke-dashoffset="ringCircumference * (1 - progress)"
            />
          </svg>

          <!-- Center digital readout -->
          <div class="absolute inset-0 flex flex-col items-center justify-center text-center">
            <span class="font-mono text-[3.15rem] font-bold leading-none tracking-tight tabular-nums text-foreground">
              {{ formattedTime }}
            </span>
            <span class="mt-3 rounded-full bg-secondary/80 px-2.5 py-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
              {{ progressPercent }}% · {{ totalMinutes }} {{ t("pomodoro.min") }}
            </span>
          </div>
        </div>

        <!-- Primary Controls -->
        <div class="relative flex flex-col items-center gap-3">
          <div class="flex items-center justify-center gap-3">
            <button
              type="button"
              class="flex h-10 w-10 items-center justify-center rounded-xl border border-border bg-background/80 text-muted-foreground transition-all hover:border-primary/35 hover:bg-secondary hover:text-foreground"
              :title="t('pomodoro.reset')"
              @click="pomodoroStore.reset()"
            >
              <RotateCcw class="h-4 w-4" />
            </button>

            <button
              v-if="timerState.is_running"
              type="button"
              class="flex h-11 min-w-[144px] items-center justify-center gap-2 rounded-xl bg-primary px-6 text-sm font-medium text-primary-foreground shadow-md shadow-primary/25 transition-all hover:bg-primary/90 active:scale-[0.98]"
              :title="t('pomodoro.pause')"
              @click="pomodoroStore.pause()"
            >
              <Pause class="h-4 w-4" />
              {{ t("pomodoro.pause") }}
            </button>
            <button
              v-else
              type="button"
              class="flex h-11 min-w-[144px] items-center justify-center gap-2 rounded-xl bg-brand-gradient px-6 text-sm font-medium text-white shadow-md shadow-primary/25 transition-all hover:opacity-95 active:scale-[0.98]"
              :title="t('pomodoro.start')"
              @click="pomodoroStore.start()"
            >
              <Play class="h-4 w-4 fill-current" />
              {{ t("pomodoro.start") }}
            </button>

            <button
              type="button"
              class="flex h-10 w-10 items-center justify-center rounded-xl border border-border bg-background/80 text-muted-foreground transition-all hover:border-primary/35 hover:bg-secondary hover:text-foreground"
              :title="t('pomodoro.skip')"
              @click="pomodoroStore.skip()"
            >
              <SkipForward class="h-4 w-4" />
            </button>
          </div>

          <p v-if="!isMobilePlatform" class="flex items-center gap-1.5 text-[11px] text-subtle-foreground">
            <span>{{ t("shell.spaceHint") }}</span>
          </p>
        </div>

        <!-- Spacious Bottom Metric Strip -->
        <div class="relative mt-7 grid grid-cols-1 gap-3 border-t border-border/70 pt-5 sm:grid-cols-2">
          <div class="flex items-center justify-between gap-3 rounded-xl border border-border-subtle bg-background/65 px-4 py-3">
            <div class="min-w-0">
              <div class="text-[11px] font-medium text-muted-foreground">{{ t("pomodoro.completedRounds") }}</div>
              <div class="mt-0.5 font-mono text-xl font-bold tabular-nums text-foreground">
                {{ timerState.completed_count }}
              </div>
            </div>
            <div class="flex shrink-0 items-center gap-1.5">
              <span
                v-for="dot in 4"
                :key="dot"
                class="h-2 w-4 rounded-full transition-colors"
                :class="dot <= activeCycleDots ? 'bg-primary' : 'bg-secondary'"
              />
            </div>
          </div>

          <div
            class="flex items-center justify-between gap-3 rounded-xl border border-border-subtle bg-background/65 px-4 py-3 transition-transform duration-200"
            :class="{ 'duration-pulse': durationPulse }"
          >
            <div class="min-w-0">
              <div class="text-[11px] font-medium text-muted-foreground">{{ t("pomodoro.cycle") }}</div>
              <div class="mt-0.5 whitespace-nowrap font-mono text-xl font-bold tabular-nums text-foreground">
                {{ workMinutes }}<span class="mx-1 text-muted-foreground/60">/</span>{{ breakMinutes }}
              </div>
            </div>
            <span class="shrink-0 rounded-md bg-secondary px-2 py-1 text-[11px] font-medium text-muted-foreground">
              {{ t("pomodoro.min") }}
            </span>
          </div>
        </div>
      </div>

      <!-- Right Settings Panel -->
      <aside class="space-y-3">
        <!-- Duration Settings -->
        <div class="surface-card rounded-2xl p-4">
          <h2 class="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {{ t("pomodoro.durationSettings") }}
          </h2>

          <!-- Preset Cards -->
          <div class="mt-3 grid grid-cols-3 gap-2">
            <button
              v-for="preset in presets"
              :key="`${preset.work}-${preset.break}`"
              type="button"
              class="flex flex-col items-center gap-0.5 rounded-xl border px-2 py-2.5 transition-all"
              :class="
                workMinutes === preset.work && breakMinutes === preset.break
                  ? 'border-primary/50 bg-accent text-accent-foreground shadow-xs'
                  : 'border-border bg-background/70 text-muted-foreground hover:border-primary/25 hover:bg-secondary/70 hover:text-foreground'
              "
              @click="applyPreset(preset.work, preset.break)"
            >
              <span class="font-mono text-xs font-semibold tabular-nums">{{ preset.work }}/{{ preset.break }}</span>
              <span class="text-[10px] opacity-80">{{ preset.tag }}</span>
            </button>
          </div>

          <!-- Custom Stepper Inputs (keeps input[type="number"] for E2E) -->
          <div class="mt-4 space-y-3 border-t border-border/70 pt-4">
            <div class="flex items-center justify-between gap-2">
              <label for="pomodoro-work-input" class="text-xs font-medium text-muted-foreground">
                {{ t("pomodoro.work") }} ({{ t("pomodoro.min") }})
              </label>
              <div class="flex h-8 items-center overflow-hidden rounded-lg border border-input bg-background">
                <button
                  type="button"
                  class="flex h-full w-7 items-center justify-center text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                  :aria-label="`${t('pomodoro.work')} -5`"
                  @click="stepWork(-5)"
                >
                  <Minus class="h-3 w-3" />
                </button>
                <input
                  id="pomodoro-work-input"
                  v-model.number="workMinutes"
                  type="number"
                  min="1"
                  max="120"
                  class="pomodoro-number-input h-full w-11 bg-transparent text-center font-mono text-xs font-semibold tabular-nums text-foreground outline-none"
                  @change="applyDuration"
                />
                <button
                  type="button"
                  class="flex h-full w-7 items-center justify-center text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                  :aria-label="`${t('pomodoro.work')} +5`"
                  @click="stepWork(5)"
                >
                  <Plus class="h-3 w-3" />
                </button>
              </div>
            </div>

            <div class="flex items-center justify-between gap-2">
              <label for="pomodoro-break-input" class="text-xs font-medium text-muted-foreground">
                {{ t("pomodoro.break") }} ({{ t("pomodoro.min") }})
              </label>
              <div class="flex h-8 items-center overflow-hidden rounded-lg border border-input bg-background">
                <button
                  type="button"
                  class="flex h-full w-7 items-center justify-center text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                  :aria-label="`${t('pomodoro.break')} -1`"
                  @click="stepBreak(-1)"
                >
                  <Minus class="h-3 w-3" />
                </button>
                <input
                  id="pomodoro-break-input"
                  v-model.number="breakMinutes"
                  type="number"
                  min="1"
                  max="60"
                  class="pomodoro-number-input h-full w-11 bg-transparent text-center font-mono text-xs font-semibold tabular-nums text-foreground outline-none"
                  @change="applyDuration"
                />
                <button
                  type="button"
                  class="flex h-full w-7 items-center justify-center text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                  :aria-label="`${t('pomodoro.break')} +1`"
                  @click="stepBreak(1)"
                >
                  <Plus class="h-3 w-3" />
                </button>
              </div>
            </div>
          </div>
        </div>

        <div class="surface-card space-y-3 rounded-2xl p-4">
          <div class="flex items-center justify-between gap-2">
            <h2 class="text-xs font-semibold text-foreground">{{ t("pomodoro.daily") }}</h2>
            <Switch
              size="sm"
              :model-value="flowConfig.daily_enabled"
              :disabled="!!timeDraft && !flowConfig.daily_enabled"
              :aria-label="t('pomodoro.daily')"
              @update:model-value="(val) => patchFlowConfig('daily_enabled', val)"
            />
          </div>
          <p class="text-[11px] text-muted-foreground">{{ t("pomodoro.dailyDesc") }}</p>
          <div v-for="offset in [0, 2]" :key="offset" class="flex items-center gap-2">
            <span class="text-xs text-muted-foreground">{{ t("pomodoro.period") }} {{ offset / 2 + 1 }}</span>
            <template v-for="index in [offset, offset + 1]" :key="index">
              <span v-if="index !== offset" class="text-muted-foreground">–</span>
              <input
                type="time"
                class="h-8 min-w-0 flex-1 rounded-md border border-border bg-secondary/50 px-1 text-xs tabular-nums text-foreground"
                :aria-label="t('pomodoro.period') + ' ' + (offset / 2 + 1) + ' ' + t(index === offset ? 'pomodoro.fromTime' : 'pomodoro.toTime')"
                :value="displayedTimes[index]"
                @input="editTime(index, $event)"
              />
            </template>
          </div>
          <p v-if="!validTimes" role="alert" class="text-xs text-destructive">{{ t("pomodoro.invalidTimes") }}</p>
          <div v-if="timeDraft" class="flex justify-end gap-3 text-xs">
            <button type="button" class="text-muted-foreground" @click="timeDraft = null">{{ t("common.cancel") }}</button>
            <button type="button" class="rounded-md bg-primary px-3 py-1.5 text-primary-foreground disabled:opacity-50" :disabled="!validTimes" @click="saveTimes">
              {{ t("common.save") }}
            </button>
          </div>
        </div>

        <!-- Workflow & Interception Settings -->
        <div class="surface-card rounded-2xl p-4 space-y-3.5">
          <h2 class="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {{ t("pomodoro.flowSettings") }}
          </h2>

          <div v-if="isDesktopPlatform" class="space-y-2">
            <div class="min-w-0">
              <div class="text-xs font-medium text-foreground">{{ t("pomodoro.overlayMode") }}</div>
              <div class="text-[11px] text-muted-foreground">{{ t("pomodoro.overlayModeDesc") }}</div>
            </div>
            <div class="grid grid-cols-3 gap-1 rounded-lg bg-secondary/80 p-1">
              <button
                v-for="opt in overlayModeOptions"
                :key="opt.value"
                type="button"
                class="rounded-md px-2 py-1 text-[11px] font-medium transition-colors"
                :class="
                  flowConfig.overlay_mode === opt.value
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                "
                @click="pomodoroStore.setOverlayMode(opt.value)"
              >
                {{ opt.label }}
              </button>
            </div>
          </div>

          <div
            v-if="isDesktopPlatform && flowConfig.overlay_mode !== 'off'"
            class="flex items-center justify-between gap-3"
          >
            <div class="min-w-0">
              <div class="text-xs font-medium text-foreground">{{ t("pomodoro.keepBreakOverlay") }}</div>
              <div class="text-[11px] text-muted-foreground">{{ t("pomodoro.keepBreakOverlayDesc") }}</div>
            </div>
            <Switch
              size="sm"
              :model-value="flowConfig.keep_overlay_during_break"
              :aria-label="t('pomodoro.keepBreakOverlay')"
              @update:model-value="(val) => patchFlowConfig('keep_overlay_during_break', val)"
            />
          </div>

          <div class="flex items-center justify-between gap-3 border-t border-border/70 pt-3">
            <div class="min-w-0">
              <div class="text-xs font-medium text-foreground">{{ t("pomodoro.muteToggle") }}</div>
              <div class="text-[11px] text-muted-foreground">{{ t("pomodoro.muteToggleDesc") }}</div>
            </div>
            <Switch
              size="sm"
              :model-value="flowConfig.muted"
              :aria-label="t('pomodoro.muteToggle')"
              @update:model-value="(val) => patchFlowConfig('muted', val)"
            />
          </div>

          <div class="space-y-2 border-t border-border/70 pt-3">
            <div class="flex items-center justify-between gap-3">
              <div class="min-w-0">
                <div class="text-xs font-medium text-foreground">{{ t("pomodoro.autoStartWork") }}</div>
                <div class="text-[11px] text-muted-foreground">{{ t("pomodoro.autoStartWorkDesc") }}</div>
              </div>
              <Switch
                size="sm"
                :model-value="flowConfig.auto_start_work"
                :aria-label="t('pomodoro.autoStartWork')"
                @update:model-value="(val) => patchFlowConfig('auto_start_work', val)"
              />
            </div>
            <div v-if="flowConfig.auto_start_work" class="flex items-center justify-between gap-2">
              <span class="text-[11px] text-muted-foreground">{{ t("pomodoro.autoStartDelay") }}</span>
              <div class="flex items-center gap-1">
                <button
                  v-for="sec in autoStartDelayOptions"
                  :key="sec"
                  type="button"
                  class="rounded-md px-2 py-0.5 font-mono text-[11px] transition-colors"
                  :class="
                    flowConfig.auto_start_work_delay === sec
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-secondary text-muted-foreground hover:text-foreground'
                  "
                  @click="patchFlowConfig('auto_start_work_delay', sec)"
                >
                  {{ sec }}s
                </button>
              </div>
            </div>
          </div>

          <div class="space-y-2 border-t border-border/70 pt-3">
            <div class="flex items-center justify-between gap-3">
              <div class="min-w-0">
                <div class="text-xs font-medium text-foreground">{{ t("pomodoro.periodicReminder") }}</div>
                <div class="text-[11px] text-muted-foreground">{{ t("pomodoro.periodicReminderDesc") }}</div>
              </div>
              <Switch
                size="sm"
                :model-value="flowConfig.periodic_reminder_enabled"
                :aria-label="t('pomodoro.periodicReminder')"
                @update:model-value="(val) => patchFlowConfig('periodic_reminder_enabled', val)"
              />
            </div>
            <div v-if="flowConfig.periodic_reminder_enabled" class="flex items-center justify-between gap-2">
              <span class="text-[11px] text-muted-foreground">{{ t("pomodoro.reminderInterval") }}</span>
              <div class="flex items-center gap-1">
                <button
                  v-for="sec in reminderIntervalOptions"
                  :key="sec"
                  type="button"
                  class="rounded-md px-2 py-0.5 font-mono text-[11px] transition-colors"
                  :class="
                    flowConfig.periodic_reminder_interval === sec
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-secondary text-muted-foreground hover:text-foreground'
                  "
                  @click="patchFlowConfig('periodic_reminder_interval', sec)"
                >
                  {{ sec }}s
                </button>
              </div>
            </div>
          </div>

          <div v-if="isDesktopPlatform" class="flex items-center justify-between gap-3 border-t border-border/70 pt-3">
            <div class="min-w-0">
              <div class="text-xs font-medium text-foreground">{{ t("pomodoro.trayCountdown") }}</div>
              <div class="text-[11px] text-muted-foreground">{{ t("pomodoro.trayCountdownDesc") }}</div>
            </div>
            <Switch
              size="sm"
              :model-value="flowConfig.tray_countdown"
              :aria-label="t('pomodoro.trayCountdown')"
              @update:model-value="(val) => patchFlowConfig('tray_countdown', val)"
            />
          </div>

          <div class="space-y-2 border-t border-border/70 pt-3">
            <div class="flex items-center justify-between gap-3">
              <div class="min-w-0">
                <div class="text-xs font-medium text-foreground">{{ t("pomodoro.longBreakToggle") }}</div>
                <div class="text-[11px] text-muted-foreground">{{ t("pomodoro.longBreakToggleDesc") }}</div>
              </div>
              <Switch
                size="sm"
                :model-value="flowConfig.long_break_enabled"
                :aria-label="t('pomodoro.longBreakToggle')"
                @update:model-value="(val) => patchFlowConfig('long_break_enabled', val)"
              />
            </div>
            <div v-if="flowConfig.long_break_enabled" class="flex items-center justify-between gap-2">
              <span class="text-[11px] text-muted-foreground">{{ t("pomodoro.longBreakDuration") }}</span>
              <div class="flex items-center gap-1">
                <button
                  v-for="min in longBreakOptions"
                  :key="min"
                  type="button"
                  class="rounded-md px-2 py-0.5 font-mono text-[11px] transition-colors"
                  :class="
                    flowConfig.long_break_duration === min * 60
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-secondary text-muted-foreground hover:text-foreground'
                  "
                  @click="patchFlowConfig('long_break_duration', min * 60)"
                >
                  {{ min }}m
                </button>
              </div>
            </div>
          </div>
        </div>

        <button
          type="button"
          class="surface-card inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/30 hover:bg-secondary hover:text-foreground"
          @click="pomodoroStore.resetRounds()"
        >
          <Eraser class="h-3.5 w-3.5" />
          {{ t("pomodoro.resetRounds") }}
        </button>
      </aside>
    </section>
  </div>
</template>

<style scoped>
.pomodoro-number-input::-webkit-inner-spin-button,
.pomodoro-number-input::-webkit-outer-spin-button {
  -webkit-appearance: none;
  margin: 0;
}
.pomodoro-number-input {
  -moz-appearance: textfield;
  appearance: textfield;
}

.duration-pulse {
  animation: duration-pulse 260ms ease;
}

@keyframes duration-pulse {
  0%,
  100% {
    transform: scale(1);
  }
  50% {
    transform: scale(1.02);
  }
}
</style>
