import type { Task } from "./App";

export type CalendarView = "plan" | "actual";
export type CalendarPeriod = "day" | "week" | "month";

export function localDay(date: Date): string {
  return [
    String(date.getFullYear()).padStart(4, "0"),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

export function offsetDay(day: string, offset: number): string {
  const date = new Date(day + "T12:00:00");
  date.setDate(date.getDate() + offset);
  return localDay(date);
}

export function calendarRange(anchor: string, mode: CalendarPeriod) {
  const base = new Date(anchor + "T12:00:00");
  if (mode === "week") base.setDate(base.getDate() - (base.getDay() + 6) % 7);
  if (mode === "month") base.setDate(1);
  const count = mode === "week" ? 7 : mode === "month"
    ? new Date(base.getFullYear(), base.getMonth() + 1, 0).getDate() : 1;
  const start = localDay(base);
  return {
    leadingDays: mode === "month" ? (base.getDay() + 6) % 7 : 0,
    dates: Array.from({ length: count }, (_, index) => offsetDay(start, index)),
  };
}

export function navigateCalendar(anchor: string, mode: CalendarPeriod, direction: number): string {
  if (mode !== "month") return offsetDay(anchor, direction * (mode === "week" ? 7 : 1));
  const date = new Date(anchor + "T12:00:00");
  const selectedDay = date.getDate();
  date.setDate(1);
  date.setMonth(date.getMonth() + direction + 1, 0);
  date.setDate(Math.min(selectedDay, date.getDate()));
  return localDay(date);
}

export function calendarDate<T extends Pick<Task, "plannedDate" | "completed" | "completedAt">>(task: T, view: CalendarView): string | null {
  if (view === "plan") return task.plannedDate ?? null;
  if (!task.completed || !task.completedAt) return null;
  const date = new Date(task.completedAt);
  return Number.isFinite(date.getTime()) ? localDay(date) : null;
}

export function calendarTasks(tasks: Task[], dates: string[], view: CalendarView): Task[] {
  const days = new Set(dates);
  return tasks.filter(task => {
    const day = calendarDate(task, view);
    return day !== null && days.has(day);
  });
}

export function footprintLevel(count: number): number {
  return Math.min(count, 3);
}
export function compactCalendarCaption(mode: CalendarPeriod, start: string, end: string) {
  const [year, month, day] = start.split("-").map(Number);
  const yearMonth = `${year}年${month}月`;
  if (mode === "month") return yearMonth;
  const first = `${yearMonth}${day}日`;
  if (mode === "day") return first;
  const [endYear, endMonth, endDay] = end.split("-").map(Number);
  const lastYear = year === endYear ? "" : `${endYear}年`;
  const lastMonth = year === endYear && month === endMonth ? "" : `${endMonth}月`;
  return `${first} – ${lastYear}${lastMonth}${endDay}日`;
}

export function displayDate(value: string) {
  const day = value.slice(0, 10);
  return compactCalendarCaption("day", day, day);
}

const priority = { high: 0, medium: 1, low: 2 };

export function compareCalendarTasks(a: Task, b: Task, view: CalendarView) {
  if (view === "plan") return priority[a.priority] - priority[b.priority];
  // calendarDate excludes missing and invalid completion timestamps before grouping.
  return Date.parse(b.completedAt!) - Date.parse(a.completedAt!);
}
