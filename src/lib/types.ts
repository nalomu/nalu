export type RepeatType = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly';

export interface Task {
  id: string;
  project: string;
  title: string;
  done: boolean;
  progress: number;
  column_id: string;
  position: number;
  created_at: string;
  updated_at: string;
  scheduled_start_at: string | null;
  scheduled_end_at: string | null;
  reminder_minutes: number;
  completed_at: string | null;
  repeat_type: RepeatType;
  recurrence_series_id: string | null;
  recurrence_sequence: number | null;
  recurrence_origin_at: string | null;
  recurrence_detached: boolean;
}

export interface TaskColumn {
  id: string;
  project: string;
  name: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface ColumnWithTasks {
  column: TaskColumn;
  tasks: Task[];
}

export interface GroupData {
  project: string;
  sort_order: number;
  columns: ColumnWithTasks[];
}

export interface TaskSnapshot {
  task: Task;
}

export interface ColumnSnapshot {
  column: TaskColumn;
}

export interface Note {
  id: string;
  title: string;
  content: string;
  tags: string;
  note_type: string;
  created_at: string;
  updated_at: string;
}

export interface ClipboardEntry {
  id: string;
  content: string;
  content_type: string;
  created_at: string;
}

export interface Schedule {
  id: string;
  title: string;
  scheduled_at: string;
  reminder_minutes: number;
  done: boolean;
  created_at: string;
}

export interface Alarm {
  id: string;
  time: string;
  label: string;
  repeat: string;
  active: boolean;
  skip_next: boolean;
  sound?: string | null;
  created_at: string;
}

export type PomodoroOverlayMode = 'fullscreen' | 'mini' | 'off';

export interface PomodoroFlowConfig {
  daily_enabled: boolean;
  daily_times: [number, number, number, number]; // Two local start/end pairs in minutes
  fullscreen_overlay: boolean;
  overlay_mode: PomodoroOverlayMode;
  muted: boolean;
  keep_overlay_during_break: boolean;
  auto_start_work: boolean;
  auto_start_work_delay: number;
  periodic_reminder_enabled: boolean;
  periodic_reminder_interval: number;
  tray_countdown: boolean;
  long_break_enabled: boolean;
  long_break_duration: number;
}

export interface PomodoroState {
  is_running: boolean;
  is_break: boolean;
  is_long_break?: boolean;
  remaining_seconds: number;
  work_duration: number;
  break_duration: number;
  completed_count: number;
  pending_transition?: "work-end" | "break-end" | null;
  auto_start_countdown?: number | null;
  waiting_seconds?: number;
}

export interface CommandItem {
  id: string;
  name: string;
  description: string;
  category?: string;
  keywords?: string[];
  shortcut?: string;
  icon?: string;
  action: () => void | Promise<void>;
}

export interface MysqlUser {
  id: string;
  username: string;
  password: string;
  databases: string;
  created_at: string;
}
