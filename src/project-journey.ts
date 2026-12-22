import type { Task } from "./App";
import { calendarDate, displayDate, offsetDay } from "./calendar-data";

type JourneyFields = Pick<Task, "id" | "title" | "completed" | "completedAt" | "plannedDate" | "inProgress">;
export type JourneyTask = JourneyFields & { dependsOn?: string[]; waitDays?: number };

export function projectJourney<T extends JourneyTask>(tasks: T[], today: string) {
  const byId = new Map(tasks.map(task => [task.id, task]));
  const steps = tasks.map(task => {
    const dependencies = (task.dependsOn ?? []).map(id => byId.get(id));
    const waiting = dependencies.some(prior => {
      if (!prior?.completed || !prior.waitDays) return false;
      const date = calendarDate(prior, "actual");
      return !date || offsetDay(date, prior.waitDays) > today;
    });
    const reason = dependencies.some(prior => !prior?.completed) ? "等待前置任务"
      : waiting ? "等待期未结束"
      : task.plannedDate && task.plannedDate > today ? "计划于 " + displayDate(task.plannedDate)
      : null;
    return { task, dependencies, reason };
  });
  const available = steps.filter(step => !step.task.completed && !step.reason);
  return {
    steps,
    completed: tasks.filter(task => task.completed).length,
    next: available.find(step => step.task.inProgress)?.task ?? available[0]?.task,
  };
}
