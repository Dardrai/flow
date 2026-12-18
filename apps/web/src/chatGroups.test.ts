import { expect, it } from "vite-plus/test";

import {
  assignChatsToGroup,
  chatGroupRowId,
  dropChatGroup,
  dropChatInGroups,
  resolveChatGroups,
} from "./chatGroups";

const groups = [
  { id: "one", name: "One", collapsed: false, threadKeys: ["a", "offline", "b"] },
  { id: "two", name: "Two", collapsed: false, threadKeys: ["c"] },
];
const visible = [chatGroupRowId("one"), "a", "b", chatGroupRowId("two"), "c"];
const keysOf = (next: typeof groups | readonly { readonly threadKeys: readonly string[] }[]) =>
  next.map((group) => group.threadKeys);

it("keeps a chat in one group at a time", () => {
  expect(keysOf(assignChatsToGroup(groups, ["a", "x"], "two", "c"))).toEqual([
    ["offline", "b"],
    ["a", "x", "c"],
  ]);
  expect(keysOf(assignChatsToGroup(groups, ["c"], null))).toEqual([["a", "offline", "b"], []]);
});

it.each([
  ["down within a group", "a", "b", [["offline", "b", "a"], ["c"]]],
  ["up within a group", "b", "a", [["b", "a", "offline"], ["c"]]],
  [
    "down past a chat of another group",
    "a",
    "c",
    [
      ["offline", "b"],
      ["c", "a"],
    ],
  ],
  [
    "down onto the next header",
    "b",
    chatGroupRowId("two"),
    [
      ["a", "offline"],
      ["b", "c"],
    ],
  ],
  ["up onto its own header", "c", chatGroupRowId("two"), [["a", "offline", "b", "c"], []]],
  ["up onto the first header", "b", chatGroupRowId("one"), [["b", "a", "offline"], ["c"]]],
])("drops a chat %s and keeps chats that are not on screen", (_case, active, over, expected) => {
  expect(keysOf(dropChatInGroups(groups, visible, active, over))).toEqual(expected);
});

it("shows a write until the host echoes it, and local groups only without a host", () => {
  const host = groups.slice(0, 1);
  const next = groups.slice(1);
  expect(resolveChatGroups(null, groups, null)).toBe(groups);
  expect(resolveChatGroups(host, groups, null)).toBe(host);
  expect(resolveChatGroups(host, groups, { base: host, next })).toBe(next);
  const echoed = [...next];
  expect(resolveChatGroups(echoed, groups, { base: host, next })).toBe(echoed);
});

it.each([
  ["down onto the next group", "one", "two", ["two", "one", "three"]],
  ["down onto the last group", "one", "three", ["two", "three", "one"]],
  ["up onto the first group", "three", "one", ["three", "one", "two"]],
  ["onto itself", "two", "two", ["one", "two", "three"]],
])("drops a group %s", (_case, active, over, expected) => {
  const three = [...groups, { id: "three", name: "Three", collapsed: false, threadKeys: [] }];
  expect(dropChatGroup(three, active, over).map((group) => group.id)).toEqual(expected);
});
