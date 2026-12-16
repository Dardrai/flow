import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { beforeEach, expect, it, vi } from "vite-plus/test";

import { threadEnvironment } from "../state/threads";
import { useClearThread } from "./useClearThread";

const mocks = vi.hoisted(() => ({
  steps: [] as string[],
  create: vi.fn(),
  appears: true,
  confirmed: true,
}));
const thread = vi.hoisted(() => ({
  title: "Server cleanup",
  projectId: "project",
  modelSelection: { instanceId: "claude", model: "opus" },
  runtimeMode: "full-access",
  interactionMode: "default",
  branch: "feat/x",
  worktreePath: "/worktrees/x",
  pinnedAt: "2026-12-16T00:00:00.000Z",
  pinOrderKey: "a0",
}));
vi.mock("@tanstack/react-router", () => ({
  useRouter: () => ({ navigate: async () => void mocks.steps.push("navigate") }),
}));
vi.mock("./useSettings", () => ({ useClientSettings: () => true }));
vi.mock("../localApi", () => ({
  readLocalApi: () => ({ dialogs: { confirm: async () => mocks.confirmed } }),
}));
vi.mock("../state/entities", async (original) => ({
  ...(await original<typeof import("../state/entities")>()),
  readThreadShell: () => thread,
  readProject: () => null,
}));
vi.mock("../state/waitForAtomValue", () => ({ waitForAtomValue: async () => mocks.appears }));
vi.mock("../state/use-atom-command", () => ({ useAtomCommand: () => vi.fn() }));
vi.mock("../state/use-orchestration-command", () => ({
  useOrchestrationCommand: (command: unknown) =>
    command === threadEnvironment.create ? mocks.create : vi.fn(),
}));
vi.mock("./useThreadActions", () => ({
  useThreadActions: () => ({
    pinThread: async () => void mocks.steps.push("pin"),
    deleteThread: async (target: { threadId: string }) => {
      mocks.steps.push(`delete ${target.threadId}`);
      return { _tag: "Success" };
    },
  }),
}));

const target = {
  environmentId: EnvironmentId.make("local"),
  threadId: ThreadId.make("old"),
};

beforeEach(() => {
  mocks.steps = [];
  mocks.appears = true;
  mocks.confirmed = true;
  mocks.create.mockReset().mockImplementation(async () => {
    mocks.steps.push("create");
    return { _tag: "Success" };
  });
});

it("opens an empty chat with the same name, settings and folder before deleting the old one", async () => {
  await useClearThread()(target);
  expect(mocks.steps).toEqual(["create", "pin", "navigate", "delete old"]);
  const { pinnedAt: _pinnedAt, pinOrderKey: _pinOrderKey, ...kept } = thread;
  expect(mocks.create.mock.calls[0]![0].input).toMatchObject(kept);
  expect(mocks.create.mock.calls[0]![0].input.threadId).not.toBe("old");
});

it.each([
  ["the confirmation is declined", () => (mocks.confirmed = false)],
  [
    "the new chat cannot be created",
    () => mocks.create.mockResolvedValue({ _tag: "Failure", cause: Cause.fail(new Error("no")) }),
  ],
  ["the new chat never appears", () => (mocks.appears = false)],
])("deletes nothing when %s", async (_reason, arrange) => {
  arrange();
  await useClearThread()(target);
  expect(mocks.steps.filter((step) => step.startsWith("delete"))).toEqual([]);
});
