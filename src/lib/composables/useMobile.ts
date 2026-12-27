import { computed, readonly, ref } from "vue";
import { invoke } from "@tauri-apps/api/core";

export const COMPACT_WIDTH_BREAKPOINT = 768;

export type RuntimePlatform = "desktop" | "android" | "ios";
export type RuntimeOs = "macos" | "windows" | "linux" | "ios" | "android";

export const DESKTOP_ROUTES = [
  "dashboard",
  "tasks",
  "notes",
  "clipboard",
  "pomodoro",
  "schedule",
  "mysql",
  "alarm",
  "ai",
  "settings",
];

export const MOBILE_ROUTES = [
  "dashboard",
  "tasks",
  "notes",
  "pomodoro",
  "ai",
  "settings",
];

const windowWidth = ref(typeof window !== "undefined" ? window.innerWidth : 1200);
const runtimePlatform = ref<RuntimePlatform>(detectFallbackPlatform());
const runtimeOs = ref<RuntimeOs>(detectFallbackOs());
let platformReady: Promise<void> | undefined;

declare global {
  interface Window {
    __NALU_RUNTIME_PLATFORM__?: RuntimePlatform;
    __NALU_RUNTIME_OS__?: RuntimeOs;
  }
}

function normalizePlatform(value: unknown): RuntimePlatform | null {
  return value === "android" || value === "ios" || value === "desktop" ? value : null;
}

function normalizeOs(value: unknown): RuntimeOs | null {
  return value === "macos" || value === "windows" || value === "linux" || value === "ios" || value === "android"
    ? value
    : null;
}

function detectFallbackPlatform(): RuntimePlatform {
  if (typeof window !== "undefined") {
    const mocked = normalizePlatform(window.__NALU_RUNTIME_PLATFORM__);
    if (mocked) return mocked;
    if (/Android/i.test(window.navigator.userAgent)) return "android";
    if (/iPhone|iPad|iPod/i.test(window.navigator.userAgent)) return "ios";
  }
  return "desktop";
}

function detectFallbackOs(): RuntimeOs {
  if (typeof window !== "undefined") {
    const mocked = normalizeOs(window.__NALU_RUNTIME_OS__);
    if (mocked) return mocked;
    const ua = window.navigator.userAgent || "";
    const plat = window.navigator.platform || "";
    if (/Android/i.test(ua)) return "android";
    if (/iPhone|iPad|iPod/i.test(ua)) return "ios";
    if (/Win/i.test(plat) || /Windows/i.test(ua)) return "windows";
    if (/Mac/i.test(plat) || /Macintosh/i.test(ua)) return "macos";
    if (/Linux/i.test(plat) || /Linux/i.test(ua)) return "linux";
  }
  return "macos";
}

export function loadRuntimePlatform() {
  return platformReady ??= detectRuntime();
}

async function detectRuntime() {
  try {
    const platform = normalizePlatform(await invoke("runtime_platform"));
    if (platform) runtimePlatform.value = platform;
  } catch {
    runtimePlatform.value = detectFallbackPlatform();
  }
  try {
    const os = normalizeOs(await invoke("runtime_os"));
    if (os) runtimeOs.value = os;
  } catch {
    runtimeOs.value = detectFallbackOs();
  }
}

export function useMobile() {
  void loadRuntimePlatform();

  const isCompactWidth = computed(() => windowWidth.value < COMPACT_WIDTH_BREAKPOINT);
  const isMobilePlatform = computed(() => runtimePlatform.value === "android" || runtimePlatform.value === "ios");
  const isDesktopPlatform = computed(() => runtimePlatform.value === "desktop");
  const isMobile = isMobilePlatform;
  const isMacOS = computed(() => runtimeOs.value === "macos");
  const isWindows = computed(() => runtimeOs.value === "windows");
  const isClipboardSupported = computed(() => isDesktopPlatform.value && !isWindows.value);
  const modKeySymbol = computed(() => (isMacOS.value ? "⌘" : "Ctrl+"));

  const enabledRoutes = computed(() => {
    if (isMobilePlatform.value) return MOBILE_ROUTES;
    if (!isClipboardSupported.value) {
      return DESKTOP_ROUTES.filter((route) => route !== "clipboard");
    }
    return DESKTOP_ROUTES;
  });

  function isRouteEnabled(name: string) {
    return enabledRoutes.value.includes(name);
  }

  return {
    isMobile: readonly(isMobile),
    isMobilePlatform: readonly(isMobilePlatform),
    isDesktopPlatform: readonly(isDesktopPlatform),
    isMacOS: readonly(isMacOS),
    isWindows: readonly(isWindows),
    isClipboardSupported: readonly(isClipboardSupported),
    modKeySymbol: readonly(modKeySymbol),
    isCompactWidth: readonly(isCompactWidth),
    runtimePlatform: readonly(runtimePlatform),
    runtimeOs: readonly(runtimeOs),
    enabledRoutes: readonly(enabledRoutes),
    isRouteEnabled,
    MOBILE_ROUTES,
    DESKTOP_ROUTES,
    COMPACT_WIDTH_BREAKPOINT,
  };
}

if (typeof window !== "undefined") {
  window.addEventListener("resize", () => {
    windowWidth.value = window.innerWidth;
  });
}
