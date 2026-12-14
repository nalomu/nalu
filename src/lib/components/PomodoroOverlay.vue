<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from "vue";
import { storeToRefs } from "pinia";
import { invoke } from "@tauri-apps/api/core";
import { Coffee, EyeOff, Pause, Play, Plus, SkipForward, Sparkles, Timer, X } from "lucide-vue-next";
import { useI18n } from "$lib/i18n";
import { usePomodoroStore } from "$lib/stores/pomodoroStore";
import { stopAllAlertAudio } from "$lib/utils/alertSound";

const { t } = useI18n();
const pomodoroStore = usePomodoroStore();
const {
  state: timerState,
  flowConfig,
  formattedTime,
  progress,
  formattedWaitingTime,
} = storeToRefs(pomodoroStore);

const mode = computed<"work-end" | "break-running" | "break-end" | "preview">(() => {
  if (timerState.value.pending_transition === "work-end") return "work-end";
  if (timerState.value.pending_transition === "break-end") return "break-end";
  if (timerState.value.is_break && (timerState.value.is_running || timerState.value.remaining_seconds > 0)) {
    return "break-running";
  }
  return "preview";
});

const isRelaxTone = computed(() => mode.value === "work-end" || mode.value === "break-running");

const breakMinutesDisplay = computed(() => Math.max(1, Math.round(timerState.value.remaining_seconds / 60)));

const activeCycleDots = computed(() => {
  const count = timerState.value.completed_count;
  if (count <= 0) return 0;
  return count % 4 || 4;
});

const autoStartPercent = computed(() => {
  const remaining = timerState.value.auto_start_countdown;
  const total = flowConfig.value.auto_start_work_delay || 10;
  if (remaining == null || total <= 0) return 0;
  return Math.min(100, Math.max(0, (remaining / total) * 100));
});

const ringRadius = 52;
const ringCircumference = 2 * Math.PI * ringRadius;

async function closeOverlay() {
  stopAllAlertAudio("pomodoro-overlay-close");
  try {
    await invoke("pomodoro_hide_overlay");
  } catch {
    window.close();
  }
}

async function handleStartBreak() {
  stopAllAlertAudio("pomodoro-start-break");
  await pomodoroStore.start();
}

async function handleStartFocusNow() {
  stopAllAlertAudio("pomodoro-start-focus");
  await pomodoroStore.start({ playCue: false });
}

async function handleSnooze(minutes: number) {
  stopAllAlertAudio("pomodoro-snooze");
  await pomodoroStore.snooze(minutes);
}

async function handleSkipBreak() {
  stopAllAlertAudio("pomodoro-skip-break");
  await pomodoroStore.skip();
  await closeOverlay();
}

async function handleSkipBreakAndStartFocus() {
  stopAllAlertAudio("pomodoro-skip-break-start");
  await pomodoroStore.skip();
  await pomodoroStore.start({ playCue: true });
}

async function handleDismissAutoStart() {
  stopAllAlertAudio("pomodoro-dismiss");
  await pomodoroStore.dismissTransition();
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key === "Escape") {
    event.preventDefault();
    void closeOverlay();
    return;
  }
  if (event.key === "Enter" || event.code === "Space") {
    const target = event.target as HTMLElement | null;
    if (target && (target.tagName === "BUTTON" || target.tagName === "INPUT")) return;
    event.preventDefault();
    if (mode.value === "work-end") {
      void handleStartBreak();
    } else if (mode.value === "break-end") {
      void handleStartFocusNow();
    } else if (mode.value === "break-running") {
      void pomodoroStore.toggle();
    }
  }
}

onMounted(async () => {
  await pomodoroStore.init();
  await pomodoroStore.refresh();
  window.addEventListener("keydown", handleKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", handleKeydown);
});
</script>

<template>
  <div
    class="fixed inset-0 flex flex-col justify-between overflow-hidden bg-slate-950/86 text-slate-50 backdrop-blur-2xl select-none"
  >
    <!-- Ambient breathing background glow -->
    <div
      aria-hidden="true"
      class="pointer-events-none absolute left-1/2 top-1/2 h-[540px] w-[540px] -translate-x-1/2 -translate-y-1/2 rounded-full blur-[120px] transition-colors duration-1000 overlay-breathe"
      :class="isRelaxTone ? 'bg-emerald-500/24' : 'bg-violet-500/26'"
    />
    <div
      aria-hidden="true"
      class="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top,rgba(255,255,255,0.06),transparent_55%)]"
    />

    <!-- Top bar: status badge + always-available manual close button -->
    <header class="relative z-10 flex items-center justify-between px-8 py-6">
      <div class="flex items-center gap-3">
        <span
          class="inline-flex items-center gap-2 rounded-full border border-white/12 bg-white/6 px-3.5 py-1.5 text-xs font-medium text-slate-200 backdrop-blur-md"
        >
          <Coffee v-if="isRelaxTone" class="h-3.5 w-3.5 text-emerald-300" />
          <Sparkles v-else class="h-3.5 w-3.5 text-violet-300" />
          <span>{{ t("pomodoro.title") }}</span>
          <span class="text-white/30">·</span>
          <span class="font-mono text-slate-300">{{ timerState.completed_count }} {{ t("pomodoro.completed") }}</span>
        </span>

        <div class="hidden items-center gap-1.5 sm:flex" :title="t('pomodoro.completedRounds')">
          <span
            v-for="dot in 4"
            :key="dot"
            class="h-1.5 w-4 rounded-full transition-colors"
            :class="
              dot <= activeCycleDots
                ? isRelaxTone
                  ? 'bg-emerald-400'
                  : 'bg-violet-400'
                : 'bg-white/15'
            "
          />
        </div>
      </div>

      <button
        type="button"
        class="inline-flex items-center gap-2 rounded-full border border-white/14 bg-white/8 px-4 py-2 text-xs font-medium text-slate-200 transition-all hover:border-white/28 hover:bg-white/14 hover:text-white active:scale-[0.98]"
        @click="closeOverlay"
      >
        <X class="h-3.5 w-3.5" />
        <span>{{ t("pomodoro.closeOverlay") }}</span>
        <kbd class="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">Esc</kbd>
      </button>
    </header>

    <!-- Center Stage -->
    <main class="relative z-10 mx-auto flex w-full max-w-xl flex-col items-center px-6 text-center">
      <!-- MODE 1: Work Ended -> Time to Relax -->
      <template v-if="mode === 'work-end'">
        <div class="mb-4 flex flex-wrap items-center justify-center gap-2">
          <span
            class="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-400/12 px-3 py-1 text-xs font-medium text-emerald-200"
          >
            <span class="h-1.5 w-1.5 rounded-full bg-emerald-300 animate-pulse" />
            {{ timerState.is_long_break ? t("pomodoro.longBreakReady") : t("pomodoro.workEndBadge") }}
          </span>
          <span
            v-if="(timerState.waiting_seconds ?? 0) >= 5"
            class="inline-flex items-center rounded-full border border-white/10 bg-white/6 px-2.5 py-1 font-mono text-[11px] tabular-nums text-slate-300"
          >
            {{ t("pomodoro.waitingElapsed") }} {{ formattedWaitingTime }}
          </span>
        </div>

        <h1 class="text-3xl font-bold tracking-tight text-white sm:text-4xl">
          {{ timerState.is_long_break ? t("pomodoro.longBreakHeadline") : t("pomodoro.workEndHeadline") }}
        </h1>
        <p class="mt-3 max-w-md text-sm leading-relaxed text-slate-300">
          {{ t("pomodoro.workEndGuide") }}
        </p>

        <div class="my-8 flex flex-col items-center">
          <div class="font-mono text-6xl font-bold tracking-tight tabular-nums text-emerald-200 sm:text-7xl">
            {{ formattedTime }}
          </div>
          <span class="mt-2 text-xs text-slate-400">
            {{ timerState.is_long_break ? t("pomodoro.longBreak") : t("pomodoro.break") }} · {{ breakMinutesDisplay }} {{ t("pomodoro.min") }}
          </span>
        </div>

        <div class="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            class="inline-flex h-12 items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-500 px-7 text-sm font-semibold text-slate-950 shadow-lg shadow-emerald-500/25 transition-all hover:brightness-105 active:scale-[0.98]"
            @click="handleStartBreak"
          >
            <Coffee class="h-4 w-4" />
            <span>{{ t("pomodoro.startBreak") }}</span>
            <kbd class="ml-1 rounded bg-slate-950/15 px-1.5 py-0.5 font-mono text-[10px]">↵</kbd>
          </button>

          <button
            type="button"
            class="inline-flex h-12 items-center justify-center gap-2 rounded-2xl border border-white/16 bg-white/8 px-5 text-sm font-medium text-slate-100 transition-all hover:border-white/28 hover:bg-white/14 active:scale-[0.98]"
            @click="handleSnooze(5)"
          >
            <Plus class="h-4 w-4" />
            <span>{{ t("pomodoro.snoozeFocus5") }}</span>
          </button>

          <button
            type="button"
            class="inline-flex h-12 items-center justify-center gap-1.5 rounded-2xl px-4 text-sm font-medium text-slate-400 transition-colors hover:bg-white/6 hover:text-slate-100"
            @click="handleSkipBreak"
          >
            <SkipForward class="h-4 w-4" />
            <span>{{ t("pomodoro.skipBreak") }}</span>
          </button>
        </div>
      </template>

      <!-- MODE 2: Break Running -> Calm Fullscreen Breathing Screen (Manually Closable) -->
      <template v-else-if="mode === 'break-running'">
        <div class="mb-3 inline-flex items-center gap-2 rounded-full border border-emerald-400/25 bg-emerald-400/10 px-3.5 py-1 text-xs font-medium text-emerald-200">
          <span
            class="h-1.5 w-1.5 rounded-full bg-emerald-300"
            :class="timerState.is_running ? 'animate-pulse' : ''"
          />
          <span>{{ timerState.is_long_break ? t("pomodoro.longBreak") : t("pomodoro.breakInProgress") }}</span>
        </div>

        <h1 class="text-2xl font-semibold tracking-tight text-white sm:text-3xl">
          {{ t("pomodoro.breakBreatheHeadline") }}
        </h1>
        <p class="mt-2 max-w-md text-xs leading-relaxed text-slate-400">
          {{ t("pomodoro.breakNonLockHint") }}
        </p>

        <!-- Chronograph ring -->
        <div class="relative my-8 aspect-square w-[240px]">
          <svg class="h-full w-full" viewBox="0 0 120 120">
            <defs>
              <linearGradient id="overlay-break-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stop-color="#34d399" />
                <stop offset="100%" stop-color="#2dd4bf" />
              </linearGradient>
            </defs>
            <circle
              cx="60"
              cy="60"
              :r="ringRadius"
              fill="none"
              stroke="rgba(255,255,255,0.10)"
              stroke-width="3.5"
            />
            <circle
              cx="60"
              cy="60"
              :r="ringRadius"
              fill="none"
              stroke="url(#overlay-break-grad)"
              stroke-width="4"
              stroke-linecap="round"
              transform="rotate(-90 60 60)"
              class="transition-[stroke-dashoffset] duration-300"
              :stroke-dasharray="ringCircumference"
              :stroke-dashoffset="ringCircumference * (1 - progress)"
            />
          </svg>
          <div class="absolute inset-0 flex flex-col items-center justify-center">
            <span class="font-mono text-5xl font-bold tracking-tight tabular-nums text-white">
              {{ formattedTime }}
            </span>
            <span class="mt-2 text-xs text-emerald-200/80">
              {{ timerState.is_running ? t("pomodoro.breatheCue") : t("pomodoro.paused") }}
            </span>
          </div>
        </div>

        <div class="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            class="inline-flex h-11 items-center justify-center gap-2 rounded-2xl border border-white/18 bg-white/10 px-5 text-sm font-medium text-white transition-all hover:bg-white/16 active:scale-[0.98]"
            @click="closeOverlay"
          >
            <EyeOff class="h-4 w-4" />
            <span>{{ t("pomodoro.minimizeOverlay") }}</span>
          </button>

          <button
            type="button"
            class="inline-flex h-11 items-center justify-center gap-2 rounded-2xl border border-white/12 bg-white/6 px-4 text-sm font-medium text-slate-200 transition-all hover:bg-white/12 active:scale-[0.98]"
            @click="pomodoroStore.toggle()"
          >
            <Pause v-if="timerState.is_running" class="h-4 w-4" />
            <Play v-else class="h-4 w-4" />
            <span>{{ timerState.is_running ? t("pomodoro.pause") : t("pomodoro.start") }}</span>
          </button>

          <button
            type="button"
            class="inline-flex h-11 items-center justify-center gap-1.5 rounded-2xl px-4 text-sm font-medium text-slate-400 transition-colors hover:bg-white/6 hover:text-slate-100"
            @click="handleSkipBreakAndStartFocus"
          >
            <SkipForward class="h-4 w-4" />
            <span>{{ t("pomodoro.endBreakStartFocus") }}</span>
          </button>
        </div>
      </template>

      <!-- MODE 3: Break Ended -> Auto-Start Focus Countdown -->
      <template v-else-if="mode === 'break-end'">
        <div class="mb-4 inline-flex items-center gap-2 rounded-full border border-violet-400/30 bg-violet-400/14 px-3.5 py-1 text-xs font-medium text-violet-200">
          <span class="h-1.5 w-1.5 rounded-full bg-violet-300 animate-pulse" />
          <span>{{ t("pomodoro.breakEndBadge") }}</span>
        </div>

        <h1 class="text-3xl font-bold tracking-tight text-white sm:text-4xl">
          {{ t("pomodoro.breakEndHeadline") }}
        </h1>
        <p class="mt-3 max-w-md text-sm leading-relaxed text-slate-300">
          {{ t("pomodoro.breakEndGuide") }}
        </p>

        <!-- Auto-start work countdown indicator -->
        <div
          v-if="timerState.auto_start_countdown != null"
          class="my-8 w-full max-w-sm rounded-2xl border border-violet-400/25 bg-violet-500/10 px-5 py-4 backdrop-blur-md"
        >
          <div class="flex items-center justify-between text-xs text-violet-200">
            <span>{{ t("pomodoro.autoStartFocusIn") }}</span>
            <span class="font-mono text-lg font-bold tabular-nums text-white">
              {{ timerState.auto_start_countdown }}s
            </span>
          </div>
          <div class="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
            <div
              class="h-full rounded-full bg-gradient-to-r from-violet-400 to-indigo-400 transition-[width] duration-700 ease-linear"
              :style="{ width: `${autoStartPercent}%` }"
            />
          </div>
        </div>
        <div v-else class="my-8 font-mono text-5xl font-bold tabular-nums text-violet-200">
          {{ formattedTime }}
        </div>

        <div class="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            class="inline-flex h-12 items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-violet-500 to-indigo-500 px-7 text-sm font-semibold text-white shadow-lg shadow-violet-500/30 transition-all hover:brightness-110 active:scale-[0.98]"
            @click="handleStartFocusNow"
          >
            <Play class="h-4 w-4 fill-current" />
            <span>{{ t("pomodoro.startFocusNow") }}</span>
            <kbd class="ml-1 rounded bg-white/15 px-1.5 py-0.5 font-mono text-[10px]">↵</kbd>
          </button>

          <button
            type="button"
            class="inline-flex h-12 items-center justify-center gap-2 rounded-2xl border border-white/16 bg-white/8 px-5 text-sm font-medium text-slate-100 transition-all hover:border-white/28 hover:bg-white/14 active:scale-[0.98]"
            @click="handleSnooze(5)"
          >
            <Plus class="h-4 w-4" />
            <span>{{ t("pomodoro.snoozeBreak5") }}</span>
          </button>

          <button
            type="button"
            class="inline-flex h-12 items-center justify-center gap-1.5 rounded-2xl px-4 text-sm font-medium text-slate-400 transition-colors hover:bg-white/6 hover:text-slate-100"
            @click="handleDismissAutoStart"
          >
            <span>{{ t("pomodoro.pauseForNow") }}</span>
          </button>
        </div>
      </template>

      <!-- MODE 4: Preview / Active Focus quick peek -->
      <template v-else>
        <div class="mb-4 inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/8 px-3.5 py-1 text-xs font-medium text-slate-200">
          <Timer class="h-3.5 w-3.5 text-violet-300" />
          <span>{{ t("pomodoro.overlayPreviewTitle") }}</span>
        </div>
        <h1 class="text-3xl font-bold tracking-tight text-white">
          {{ formattedTime }}
        </h1>
        <p class="mt-3 max-w-md text-sm leading-relaxed text-slate-300">
          {{ t("pomodoro.overlayPreviewDesc") }}
        </p>
        <div class="mt-8 flex items-center justify-center gap-3">
          <button
            type="button"
            class="inline-flex h-11 items-center justify-center gap-2 rounded-2xl bg-white/12 px-6 text-sm font-medium text-white transition-all hover:bg-white/18"
            @click="closeOverlay"
          >
            <X class="h-4 w-4" />
            <span>{{ t("pomodoro.closeOverlay") }}</span>
          </button>
        </div>
      </template>
    </main>

    <!-- Footer hint -->
    <footer class="relative z-10 px-8 py-5 text-center text-[11px] text-slate-400">
      {{ t("pomodoro.overlayFooterHint") }}
    </footer>
  </div>
</template>

<style scoped>
.overlay-breathe {
  animation: overlay-breathe 7s ease-in-out infinite;
}

@keyframes overlay-breathe {
  0%,
  100% {
    transform: translate(-50%, -50%) scale(0.94);
    opacity: 0.72;
  }
  50% {
    transform: translate(-50%, -50%) scale(1.08);
    opacity: 1;
  }
}
</style>
