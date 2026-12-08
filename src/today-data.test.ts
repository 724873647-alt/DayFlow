import { describe, expect, it } from "vitest";
import type { Task } from "./App";
import { todayData } from "./today-data";

const date = "2026-12-08";
const todayAtNoon = date + "T12:00:00";
function task(id: string, fields: Partial<Task> = {}): Task {
  return { id, title: id, priority: "medium", completed: false, category: "学习",
    createdAt: "2026-12-01T00:00:00Z", dueDate: null, ...fields };
}

describe("today workspace", () => {
  it("counts by planned date and lists actual completion by local timestamp", () => {
    const planned = task("plan", { plannedDate: date });
    const doneEarlier = task("early", { plannedDate: date, completed: true, completedAt: "2026-12-07T12:00:00" });
    const historical = task("historical", { plannedDate: date, completed: true });
    const doneLate = task("late", { plannedDate: "2026-12-07", completed: true, completedAt: todayAtNoon });
    const doneUnscheduled = task("unscheduled", { completed: true, completedAt: todayAtNoon });
    const dueOnly = task("due", { dueDate: date });
    const result = todayData([planned, doneEarlier, historical, doneLate, doneUnscheduled, dueOnly], date);
    expect(result.plan).toHaveLength(3);
    expect(result.done).toBe(2);
    expect(result.next).toEqual(planned);
    expect(result.actual).toEqual([doneLate, doneUnscheduled]);
    expect(result.unscheduled).toEqual([dueOnly]);
  });

  it("keeps plan rows stable and picks the next task using existing overdue and priority rules", () => {
    const high = task("high", { plannedDate: date, priority: "high" });
    const overdue = task("overdue", { plannedDate: date, dueDate: "2026-12-07", priority: "low" });
    const unscheduled = task("out-of-plan", { priority: "high", dueDate: "2026-12-01" });
    expect(todayData([high, overdue, unscheduled], date).next).toEqual(overdue);
    const completion = { ...overdue, completed: true, completedAt: todayAtNoon };
    const completed = todayData([high, completion, unscheduled], date);
    expect(completed.plan).toEqual([completion, high]);
    expect(completed.next).toEqual(high);
    expect(completed.actual).toEqual([completion]);
    const undone = todayData([high, overdue, unscheduled], date);
    expect(undone.done).toBe(0);
    expect(undone.actual).toEqual([]);
    expect(undone.next).toEqual(overdue);
  });
});
