import type { Task } from "./App";

export function TaskPriority({ priority }: { priority: Task["priority"] }) {
  const labels = { low: "低", medium: "中", high: "高" };
  return <small data-priority={priority}>{labels[priority]}优先级</small>;
}

export function dateConflict(planned: string, due?: string | null) {
  return Boolean(planned && due && planned > due.slice(0, 10));
}

export const conflictMessage = "计划执行日期晚于截止日期，请调整日期。";
