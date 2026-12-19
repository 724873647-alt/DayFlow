import { expect, it } from "vitest";
import type { Task } from "./App";
import { changedTaskFields } from "./task-edit";

const task: Task = {
  id: "a", title: "原任务", priority: "low", completed: false, category: "收件箱",
  dueDate: "2026-12-20T00:00:00Z", createdAt: "2026-12-19T10:00:00Z", tagIds: ["a", "b"],
};
const draft = {
  title: "原任务", priority: "low" as const, status: "pending", dueDate: "2026-12-20",
  plannedDate: null, actualMinutes: null, estimatedMinutes: null, tagIds: ["b", "a"],
};

it("renaming leaves another device's completion, date and tags intact", () => {
  expect(changedTaskFields(task, { ...draft, title: "新任务" })).toEqual({ title: "新任务" });
});

it("preserves explicit clears, zero minutes and status changes", () => {
  expect(changedTaskFields({ ...task, inProgress: true, plannedDate: "2026-12-19" },
    { ...draft, tagIds: [], actualMinutes: 0, dueDate: null }))
    .toEqual({ status: "pending", tagIds: [], plannedDate: null, actualMinutes: 0, dueDate: null });
});

it("does not overwrite a completed task when editing a different field", () => {
  expect(changedTaskFields({ ...task, completed: true }, { ...draft, status: "done", priority: "high" }))
    .toEqual({ priority: "high" });
});
