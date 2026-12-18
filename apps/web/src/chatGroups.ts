import { useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { ContextMenuItem } from "@t3tools/contracts";
import type { SidebarChatGroup } from "@t3tools/contracts/settings";
import { Atom } from "effect/reactivity";
import { create } from "zustand";

import { toastManager } from "./components/ui/toast";
import {
  getClientSettings,
  isClientSettingsHydrated,
  subscribeClientSettings,
  subscribeClientSettingsHydration,
  updateClientSettings,
  useClientSettings,
} from "./hooks/useSettings";
import { randomUUID } from "./lib/utils";
import { appAtomRegistry } from "./rpc/atomRegistry";
import { primaryEnvironmentIdAtom } from "./state/primaryEnvironment";
import { primaryServerConfigAtom, serverEnvironment } from "./state/server";

type Groups = readonly SidebarChatGroup[];

/**
 * Fork: groups live in the primary host's settings, so every browser of that host shows them.
 * Null until its config loads, and always without a primary (the hosted app keeps them locally).
 */
const hostChatGroupsAtom = Atom.make((get): Groups | null => {
  if (get(primaryEnvironmentIdAtom) === null) {
    return null;
  }
  return get(primaryServerConfigAtom)?.settings.chatGroups ?? null;
}).pipe(Atom.withLabel("web-chat-groups"));

// A write shows at once; the host's echo replaces it, as `base` is then no longer current.
const usePendingChatGroups = create<{
  readonly pending: { readonly base: Groups; readonly next: Groups } | null;
}>(() => ({ pending: null }));

export function resolveChatGroups(
  host: Groups | null,
  local: Groups,
  pending: { readonly base: Groups; readonly next: Groups } | null,
): Groups {
  if (host === null) {
    return local;
  }
  return pending !== null && pending.base === host ? pending.next : host;
}

export function useChatGroups(): Groups {
  const host = useAtomValue(hostChatGroupsAtom);
  const local = useClientSettings((settings) => settings.sidebarChatGroups);
  const pending = usePendingChatGroups((state) => state.pending);
  return resolveChatGroups(host, local, pending);
}

function getChatGroups(): Groups {
  return resolveChatGroups(
    appAtomRegistry.get(hostChatGroupsAtom),
    getClientSettings().sidebarChatGroups,
    usePendingChatGroups.getState().pending,
  );
}

function writeHostChatGroups(host: Groups, next: Groups): void {
  const environmentId = appAtomRegistry.get(primaryEnvironmentIdAtom);
  if (environmentId === null) {
    return;
  }
  const pending = { base: host, next };
  usePendingChatGroups.setState({ pending });
  void runAtomCommand(
    appAtomRegistry,
    serverEnvironment.updateSettings,
    { environmentId, input: { patch: { chatGroups: next } } },
    { reportFailure: false },
  ).then((result) => {
    if (result._tag !== "Failure") {
      return;
    }
    if (usePendingChatGroups.getState().pending === pending) {
      usePendingChatGroups.setState({ pending: null });
    }
    toastManager.add({
      type: "error",
      title: "Chat groups not saved",
      description: "The host did not accept the change. Try again once it is reconnected.",
    });
  });
}

/** Moves the groups this browser kept before they lived on the host there, once. */
function migrateLocalChatGroups(): void {
  const host = appAtomRegistry.get(hostChatGroupsAtom);
  const local = getClientSettings().sidebarChatGroups;
  if (host === null || local.length === 0 || !isClientSettingsHydrated()) {
    return;
  }
  const known = new Set(host.map((group) => group.id));
  const added = local.filter((group) => !known.has(group.id));
  if (added.length > 0) {
    writeHostChatGroups(host, [...host, ...added]);
  }
  void updateClientSettings({ sidebarChatGroups: [] });
}

export function startChatGroupsMigration(): () => void {
  const unsubscribes = [
    appAtomRegistry.subscribe(hostChatGroupsAtom, migrateLocalChatGroups),
    subscribeClientSettings(migrateLocalChatGroups),
    subscribeClientSettingsHydration(migrateLocalChatGroups),
  ];
  migrateLocalChatGroups();
  return () => {
    for (const unsubscribe of unsubscribes) unsubscribe();
  };
}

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

/** Moves a dragged group to the place of the group it was dropped on, before or after it. */
export function dropChatGroup(groups: Groups, groupId: string, overGroupId: string): Groups {
  const from = groups.findIndex((group) => group.id === groupId);
  const to = groups.findIndex((group) => group.id === overGroupId);
  if (from < 0 || to < 0 || from === to) {
    return groups;
  }
  const next = [...groups];
  next.splice(to, 0, ...next.splice(from, 1));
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
  const current = getChatGroups();
  const next = update(current);
  if (next === current) {
    return;
  }
  const host = appAtomRegistry.get(hostChatGroupsAtom);
  if (host === null) {
    void updateClientSettings({ sidebarChatGroups: next });
  } else {
    writeHostChatGroups(host, next);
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
  const groups = getChatGroups();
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
