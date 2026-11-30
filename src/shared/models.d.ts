export type TaskStatus = 'todo' | 'doing' | 'done';
export type Priority = 'low' | 'normal' | 'high';
export type EventColor = 'blue' | 'green' | 'purple' | 'orange' | 'red';
export type RepeatRule = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly';
export type Flag = 0 | 1;

interface RecordDates {
  id: string;
  title: string;
  kiosk: Flag;
  created_at: string;
  updated_at: string;
  project_id: string | null;
}

export interface ChecklistItem {
  title: string;
  completed: Flag;
}

export interface TaskRecord extends RecordDates {
  description: string;
  status: TaskStatus;
  priority: Priority;
  due_date: string | null;
  estimate_minutes: number;
  category: string;
  parent_id: string | null;
  series_id: string | null;
  occurrence_date: string | null;
  completed_at: string | null;
}

export interface Task extends TaskRecord {
  checklist: ChecklistItem[];
  predecessor_ids: string[];
  subtask_count: number;
  progress: number;
}

export interface Project {
  id: string;
  name: string;
  description: string;
  created_at: string;
  updated_at: string;
}

export type TaskRepeatRule = 'daily' | 'weekly' | 'monthly';

export interface TaskSeries {
  id: string;
  title: string;
  description: string;
  priority: Priority;
  estimate_minutes: number;
  category: string;
  project_id: string | null;
  repeat_rule: TaskRepeatRule;
  first_due_date: string;
  repeat_until: string | null;
  next_index: number;
  enabled: Flag;
  created_at: string;
}

export interface EffortRow {
  project_id: string | null;
  project_name: string | null;
  planned_minutes: number;
  actual_seconds: number;
  completed_tasks: number;
}

export interface EffortReport {
  start_date: string;
  end_date: string;
  rows: EffortRow[];
}

export interface Event extends RecordDates {
  start_at: string;
  end_at: string;
  all_day: Flag;
  color: EventColor;
  description: string;
  category: string;
  task_id: string | null;
  repeat_rule: RepeatRule;
  repeat_until: string | null;
}

interface NoteFields {
  title: string;
  content: string;
  folder: string;
  tags: string;
  task_id: string | null;
  pinned: Flag;
  kiosk: Flag;
  version: number;
  updated_at: string;
}

export interface Note extends RecordDates, NoteFields {
  deleted_at: string | null;
}

export interface TrashedNote extends Note {
  deleted_at: string;
}

export interface NoteRevision extends NoteFields {
  note_id: string;
}

export interface Attachment {
  id: string;
  note_id: string;
  filename: string;
  mime: string;
  size_bytes: number;
  created_at: string;
}

export type UploadedAttachment = Pick<Attachment, 'id' | 'filename' | 'mime' | 'size_bytes'> & {url:string};

export interface Device {
  id: string;
  name: string;
  created_at: string;
  paired_at: string | null;
  last_seen_at: string | null;
  revoked_at: string | null;
  code_expires_at: string | null;
}

export interface TimerSession {
  id: string;
  task_id: string | null;
  task_title: string;
  kind: 'focus' | 'break';
  status: 'running' | 'paused' | 'completed' | 'stopped';
  duration_seconds: number;
  elapsed_seconds: number;
  started_at: string;
  segment_started_at: string | null;
  ended_at: string | null;
  active_slot: 1 | null;
  project_id: string | null;
}

export type ActiveTimer = TimerSession & {remaining_seconds:number};
export type DisplayEvent = Pick<Event, 'id' | 'title' | 'start_at' | 'end_at' | 'all_day' | 'color' | 'repeat_rule' | 'repeat_until' | 'category'>;
export type DisplayTask = Pick<Task, 'id' | 'title' | 'status' | 'priority' | 'due_date' | 'category'>;

export interface WorkspaceState {
  projects: Project[];
  task_series: TaskSeries[];
  tasks: Task[];
  events: Event[];
  notes: Note[];
  timer: ActiveTimer | null;
  history: TimerSession[];
  server_now: string;
}

export interface KioskState {
  device: Pick<Device, 'id' | 'name'>;
  tasks: DisplayTask[];
  events: DisplayEvent[];
  notes: Pick<Note, 'id' | 'title' | 'content' | 'folder'>[];
  server_now: string;
}
