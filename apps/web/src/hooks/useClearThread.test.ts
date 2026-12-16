import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { beforeEach, expect, it, vi } from "vite-plus/test";

import { threadEnvironment } from "../state/threads";
import { useClearingChats } from "../clearingChats";
import { planReplacementPin, useClearThread } from "./useClearThread";

const mocks = vi.hoisted(() => ({
  steps: [] as string[],
  groups: [] as Array<{ id: string; threadKeys: string[] }>,
  create: vi.fn(),
  appears: true,
  confirmed: true,
  hiddenAtDelete: [] as string[],
  deleted: { _tag: "Success" } as { _tag: string; cause?: unknown },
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
vi.mock("./useSettings", () => ({
  useClientSettings: () => true,
  getClientSettings: () => ({ sidebarChatGroups: mocks.groups }),
  updateClientSettings: (patch: { sidebarChatGroups: typeof mocks.groups }) => {
    mocks.groups = patch.sidebarChatGroups;
  },
}));
vi.mock("../localApi", () => ({
  readLocalApi: () => ({ dialogs: { confirm: async () => mocks.confirmed } }),
}));
vi.mock("../state/entities", async (original) => ({
  ...(await original<typeof import("../state/entities")>()),
  readThreadShell: () => thread,
  readThreadShells: () => [],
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
      mocks.hiddenAtDelete = [...useClearingChats.getState().hiddenKeys];
      return mocks.deleted;
    },
  }),
}));

const target = {
  environmentId: EnvironmentId.make("local"),
  threadId: ThreadId.make("old"),
};

beforeEach(() => {
  vi.stubGlobal("document", { querySelector: () => null });
  mocks.steps = [];
  mocks.appears = true;
  mocks.confirmed = true;
  mocks.groups = [];
  mocks.deleted = { _tag: "Success" };
  useClearingChats.setState({ hiddenKeys: new Set() });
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

it("puts the new chat in the old one's group and shows one of the two at a time", async () => {
  mocks.groups = [{ id: "topic", threadKeys: ["local:first", "local:old", "local:last"] }];
  await useClearThread()(target);
  const created = mocks.create.mock.calls[0]![0].input.threadId;
  expect(mocks.groups[0]!.threadKeys).toEqual(["local:first", `local:${created}`, "local:last"]);
  expect(mocks.hiddenAtDelete).toEqual(["local:old"]);
  expect([...useClearingChats.getState().hiddenKeys]).toEqual(["local:old"]);
});

it("shows the old chat again when it could not be deleted", async () => {
  mocks.deleted = { _tag: "Failure", cause: Cause.fail(new Error("offline")) };
  await useClearThread()(target);
  expect(useClearingChats.getState().hiddenKeys.size).toBe(0);
});

it("keeps a pinned chat's place when some pins have no order key", () => {
  const pin = (id: string, createdAt: string, pinOrderKey: string | null) =>
    ({ id, environmentId: "local", createdAt, pinnedAt: createdAt, pinOrderKey }) as never;
  const pins = [
    pin("keyed", "2026-12-01T00:00:00.000Z", "n"),
    pin("newer", "2026-12-04T00:00:00.000Z", null),
    pin("old", "2026-12-03T00:00:00.000Z", null),
    pin("older", "2026-12-02T00:00:00.000Z", null),
  ];
  const plan = planReplacementPin(pins, target);
  expect(plan.above.map(({ ref }) => ref.threadId)).toEqual(["newer"]);
  expect("n" < plan.above[0]!.orderKey && plan.above[0]!.orderKey < plan.orderKey!).toBe(true);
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
