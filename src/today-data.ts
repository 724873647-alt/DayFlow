import type { Task } from "./App";
import { calendarDate } from "./calendar-data";
import { comparePendingTasks, selectTasks } from "./task-list";

export function todayData(tasks: Task[], date: string) {
  const sorted = selectTasks(tasks, "", "", "", date, "all");
  const plan = sorted.filter(task => calendarDate(task, "plan") === date)
    .sort((a, b) => comparePendingTasks(a, b, date));
  const done = plan.filter(task => task.completed).length;
  return {
    plan,
    done,
    next: plan.find(task => !task.completed),
    actual: sorted.filter(task => calendarDate(task, "actual") === date),
    unscheduled: sorted.filter(task => !task.completed && !task.plannedDate),
  };
}
