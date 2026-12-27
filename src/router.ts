import { createRouter, createWebHashHistory } from "vue-router";
import AppLayout from "$lib/components/AppLayout.vue";
import { loadRuntimePlatform, useMobile } from "$lib/composables/useMobile";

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

const { isRouteEnabled } = useMobile();

// Route guard: redirect disabled features on mobile or Windows (clipboard disabled on Windows).
router.beforeEach(async (to) => {
  if (
    to.name === "clipboard-popup" ||
    to.name === "disk-access-guide" ||
    to.name === "pomodoro-overlay"
  ) return;

  await loadRuntimePlatform();
  if (typeof to.name === "string" && !isRouteEnabled(to.name)) {
    return { name: "dashboard" };
  }
});

export default router;
