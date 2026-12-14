import { createRouter, createWebHashHistory } from "vue-router";
import { invoke } from "@tauri-apps/api/core";
import AppLayout from "$lib/components/AppLayout.vue";
import { MOBILE_ROUTES, type RuntimePlatform } from "$lib/composables/useMobile";

const routes = [
  {
    path: "/",
    component: AppLayout,
    children: [
      { path: "", name: "dashboard", component: () => import("$lib/components/pages/DashboardPage.vue") },
      { path: "tasks", name: "tasks", component: () => import("$lib/components/pages/TasksPage.vue") },
      { path: "notes", name: "notes", component: () => import("$lib/components/pages/NotesPage.vue") },
      { path: "clipboard", name: "clipboard", component: () => import("$lib/components/pages/ClipboardPage.vue") },
      { path: "pomodoro", name: "pomodoro", component: () => import("$lib/components/pages/PomodoroPage.vue") },
      { path: "schedule", name: "schedule", component: () => import("$lib/components/pages/SchedulePage.vue") },
      { path: "mysql", name: "mysql", component: () => import("$lib/components/pages/MysqlPage.vue") },
      { path: "alarm", name: "alarm", component: () => import("$lib/components/pages/AlarmPage.vue") },
      { path: "ai", name: "ai", component: () => import("$lib/components/pages/AiPage.vue") },
      { path: "settings", name: "settings", component: () => import("$lib/components/pages/SettingsPage.vue") },
    ],
  },
  {
    path: "/clipboard-popup",
    name: "clipboard-popup",
    component: () => import("$lib/components/ClipboardPopup.vue"),
  },
  {
    path: "/disk-access-guide",
    name: "disk-access-guide",
    component: () => import("$lib/components/DiskAccessGuidePopup.vue"),
  },
  {
    path: "/pomodoro-overlay",
    name: "pomodoro-overlay",
    component: () => import("$lib/components/PomodoroOverlay.vue"),
  },
];

const router = createRouter({
  history: createWebHashHistory(),
  routes,
});

function normalizePlatform(value: unknown): RuntimePlatform | null {
  return value === "android" || value === "ios" || value === "desktop" ? value : null;
}

async function getRuntimePlatform(): Promise<RuntimePlatform> {
  try {
    const platform = normalizePlatform(await invoke("runtime_platform"));
    if (platform) return platform;
  } catch {
    if (typeof window !== "undefined") {
      const mocked = normalizePlatform(window.__NALU_RUNTIME_PLATFORM__);
      if (mocked) return mocked;
    }
  }
  return "desktop";
}

async function getRuntimeOs(): Promise<string> {
  try {
    const os = await invoke<string>("runtime_os");
    if (typeof os === "string" && os) return os;
  } catch {
    if (typeof window !== "undefined") {
      if (window.__NALU_RUNTIME_OS__) return window.__NALU_RUNTIME_OS__;
      if (/Win/i.test(window.navigator.platform || "") || /Windows/i.test(window.navigator.userAgent || "")) {
        return "windows";
      }
    }
  }
  return "macos";
}

// Route guard: redirect disabled features on mobile or Windows (clipboard disabled on Windows).
router.beforeEach(async (to) => {
  if (
    to.name === "clipboard-popup" ||
    to.name === "disk-access-guide" ||
    to.name === "pomodoro-overlay"
  ) return;

  const platform = await getRuntimePlatform();
  const name = to.name as string;
  if (platform === "android" || platform === "ios") {
    if (name && !MOBILE_ROUTES.includes(name)) {
      return { name: "dashboard" };
    }
    return;
  }

  if (name === "clipboard") {
    const os = await getRuntimeOs();
    if (os === "windows") {
      return { name: "dashboard" };
    }
  }
});

export default router;
