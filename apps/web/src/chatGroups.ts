import type { ContextMenuItem } from "@t3tools/contracts";
import type { SidebarChatGroup } from "@t3tools/contracts/settings";
import { create } from "zustand";

import { getClientSettings, updateClientSettings } from "./hooks/useSettings";
import { randomUUID } from "./lib/utils";

type Groups = readonly SidebarChatGroup[];

/** Fork: the group whose name is being edited, so a menu anywhere can create one to name. */
export const useChatGroupRename = create<{ readonly groupId: string | null }>(() => ({
  groupId: null,
}));

/** Moves chats into a group before `beforeKey` (default: the end), or out of all with null. */
export function assignChatsToGroup(
  groups: Groups,
  threadKeys: readonly string[],
  groupId: string | null,
  beforeKey: string | null = null,
): Groups {
  const moved = new Set(threadKeys);
  return groups.map((group) => {
    const kept = group.threadKeys.filter((key) => !moved.has(key));
    if (group.id !== groupId) {
      return kept.length === group.threadKeys.length ? group : { ...group, threadKeys: kept };
    }
    const index = beforeKey === null ? -1 : kept.indexOf(beforeKey);
    kept.splice(index < 0 ? kept.length : index, 0, ...moved);
    return { ...group, threadKeys: kept };
  });
}

export const chatGroupRowId = (groupId: string) => `chat-group:${groupId}`;

/**
 * Applies a drop from the groups' flat list of headers and visible chats. A chat dropped on a
 * header while moving up lands at the end of the group above, as the preview shows.
 */
export function dropChatInGroups(
  groups: Groups,
  visibleIds: readonly string[],
  activeKey: string,
  overId: string,
): Groups {
  const from = visibleIds.indexOf(activeKey);
  const to = visibleIds.indexOf(overId);
  if (from < 0 || to < 0 || from === to) {
    return groups;
  }
  const headerIndex = groups.findIndex((group) => chatGroupRowId(group.id) === overId);
  const header = groups[headerIndex];
  if (header) {
    const above = groups[headerIndex - 1];
    if (to < from && above && !header.collapsed) {
      return assignChatsToGroup(groups, [activeKey], above.id);
    }
    const first = header.threadKeys.find((key) => key !== activeKey) ?? null;
    return assignChatsToGroup(groups, [activeKey], header.id, first);
  }
  const target = groups.find((group) => group.threadKeys.includes(overId));
  if (!target) {
    return groups;
  }
  if (to < from) {
    return assignChatsToGroup(groups, [activeKey], target.id, overId);
  }
  const next = target.threadKeys[target.threadKeys.indexOf(overId) + 1] ?? null;
  return assignChatsToGroup(groups, [activeKey], target.id, next === activeKey ? null : next);
}

export function moveChatGroup(groups: Groups, groupId: string, offset: -1 | 1): Groups {
  const index = groups.findIndex((group) => group.id === groupId);
  const other = groups[index + offset];
  if (index < 0 || !other) {
    return groups;
  }
  const next = [...groups];
  next[index + offset] = groups[index]!;
  next[index] = other;
  return next;
}

export function replaceGroupedChat(groups: Groups, from: string, to: string): Groups {
  return groups.map((group) =>
    group.threadKeys.includes(from)
      ? { ...group, threadKeys: group.threadKeys.map((key) => (key === from ? to : key)) }
      : group,
  );
}

export function updateChatGroups(update: (groups: Groups) => Groups): void {
  const current = getClientSettings().sidebarChatGroups;
  const next = update(current);
  if (next !== current) {
    void updateClientSettings({ sidebarChatGroups: next });
  }
}

export function patchChatGroup(
  groupId: string,
  patch: Partial<Pick<SidebarChatGroup, "name" | "collapsed">>,
): void {
  updateChatGroups((groups) =>
    groups.map((group) => (group.id === groupId ? { ...group, ...patch } : group)),
  );
}

/** The "Group" submenu of one or several chats. */
export function chatGroupMenuItem(
  threadKeys: readonly string[],
  label = "Group",
): ContextMenuItem<`group:${string}`> {
  const groups = getClientSettings().sidebarChatGroups;
  const isIn = (group: SidebarChatGroup) =>
    threadKeys.length > 0 && threadKeys.every((key) => group.threadKeys.includes(key));
  const isGrouped = groups.some((group) =>
    threadKeys.some((key) => group.threadKeys.includes(key)),
  );
  return {
    id: "group:menu",
    label,
    icon: "folder",
    children: [
      ...groups.map((group) => ({
        id: `group:in:${group.id}` as const,
        label: group.name,
        checked: isIn(group),
      })),
      { id: "group:new", label: "New group…", separatorBefore: groups.length > 0 },
      ...(isGrouped ? [{ id: "group:none" as const, label: "Remove from group" }] : []),
    ],
  };
}

/** Runs a "Group" menu choice. Returns whether the chats now belong to a group. */
export function applyChatGroupAction(action: string, threadKeys: readonly string[]): boolean {
  if (action === "group:new") {
    const id = randomUUID();
    updateChatGroups((groups) =>
      assignChatsToGroup(
        [...groups, { id, name: "New group", collapsed: false, threadKeys: [] }],
        threadKeys,
        id,
      ),
    );
    useChatGroupRename.setState({ groupId: id });
    return true;
  }
  if (action === "group:none") {
    updateChatGroups((groups) => assignChatsToGroup(groups, threadKeys, null));
    return false;
  }
  if (action.startsWith("group:in:")) {
    const id = action.slice("group:in:".length);
    updateChatGroups((groups) => assignChatsToGroup(groups, threadKeys, id));
    return true;
  }
  return false;
}
