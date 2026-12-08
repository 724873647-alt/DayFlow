import { describe, expect, it } from "vitest";
import { projectJourney, type JourneyTask } from "./project-journey";

describe("project journey", () => {
  it("skips unavailable prerequisites and future plans, then respects waiting and undo", () => {
    const first: JourneyTask = { id: "first", title: "准备", completed: false, waitDays: 2 };
    const follow: JourneyTask = { id: "follow", title: "交付", completed: false, dependsOn: [first.id] };
    const tasks: JourneyTask[] = [
      follow,
      { id: "missing", title: "缺失前置", completed: false, dependsOn: ["deleted"] },
      { id: "future", title: "未来计划", completed: false, plannedDate: "2026-12-12" },
      first,
    ];
    expect(projectJourney(tasks, "2026-12-08").next?.id).toBe(first.id);
    first.completed = true;
    first.completedAt = "2026-12-08T12:00:00Z";
    expect(projectJourney(tasks, "2026-12-09").next).toBeUndefined();
    expect(projectJourney(tasks, "2026-12-10").next?.id).toBe(follow.id);
    first.completed = false;
    expect(projectJourney(tasks, "2026-12-10")).toMatchObject({ completed: 0, next: { id: first.id } });
  });

  it("prefers an already started action among available steps", () => {
    const result = projectJourney([
      { id: "one", title: "未开始", completed: false },
      { id: "two", title: "正在做", completed: false, inProgress: true },
    ], "2026-12-08");
    expect(result.next?.id).toBe("two");
  });
});
