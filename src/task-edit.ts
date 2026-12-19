import type { Task } from "./App";

type Draft = Pick<Task, "title" | "priority" | "plannedDate" | "dueDate" | "estimatedMinutes" | "actualMinutes" | "categoryId" | "tagIds"> & {
  status: string;
};

// An editor can stay open while another device changes the same task.
export function changedTaskFields(original: Task, draft: Draft) {
  const before: Draft = {
    title: original.title,
    priority: original.priority,
    status: original.completed ? "done" : original.inProgress ? "active" : "pending",
    plannedDate: original.plannedDate ?? null,
    dueDate: original.dueDate?.slice(0, 10) ?? null,
    estimatedMinutes: original.estimatedMinutes ?? null,
    actualMinutes: original.actualMinutes ?? null,
    categoryId: original.categoryId,
    tagIds: original.tagIds,
  };
  return Object.fromEntries(Object.entries(draft).filter(([field, value]) => {
    if (field === "tagIds") {
      const tags = draft.tagIds ?? [];
      return tags.length !== (before.tagIds?.length ?? 0) || tags.some(id => !before.tagIds?.includes(id));
    }
    return value !== before[field as keyof Draft];
  }));
}
