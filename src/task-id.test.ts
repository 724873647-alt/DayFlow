import { afterEach, expect, it, vi } from "vitest";
import { webcrypto } from "node:crypto";
import { taskId } from "./task-id";

afterEach(() => vi.unstubAllGlobals());

it("creates distinct UUID v4 task IDs over LAN HTTP without randomUUID", () => {
  vi.stubGlobal("crypto", { getRandomValues: webcrypto.getRandomValues.bind(webcrypto) });
  const first = taskId();
  expect(first).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  expect(taskId()).not.toBe(first);
});
