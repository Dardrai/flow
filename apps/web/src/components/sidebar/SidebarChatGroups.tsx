import { closestCenter, DndContext, type DragEndEvent, useSensor, useSensors } from "@dnd-kit/core";
import { restrictToFirstScrollableAncestor, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { SidebarChatGroup } from "@t3tools/contracts/settings";
import { Fragment, type ReactNode, useRef, useState } from "react";

import { cn } from "~/lib/utils";
import {
  assignChatsToGroup,
  chatGroupRowId,
  dropChatGroup,
  dropChatInGroups,
  moveChatGroup,
  patchChatGroup,
  updateChatGroups,
  useChatGroupRename,
} from "../../chatGroups";
import { readLocalApi } from "../../localApi";
import { useUiStateStore } from "../../uiStateStore";
import { resolveSidebarFolderDot, resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { SidebarPointerSensor } from "../Sidebar.pointer";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import { FOLDER_DOT_CLASS_NAME, FOLDER_DOT_LABEL } from "./SidebarProjectFolderHeader";
import { SIDEBAR_SORTABLE_DRAG_DISABLED, SIDEBAR_SORTABLE_DRAG_ENABLED } from "./SidebarThreadRow";

const DRAG_DISTANCE = 6;

export interface SidebarChatGroupView {
  readonly group: SidebarChatGroup;
  /** Rows on screen: all chats, or only the open one while the group is closed. */
  readonly threads: readonly EnvironmentThreadShell[];
  readonly hiddenThreads: readonly EnvironmentThreadShell[];
}

const threadKeyOf = (thread: EnvironmentThreadShell) =>
  scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));

/** The group under the pointer and the chat a drop goes before, for drags from the main list. */
export function chatGroupDropAt(
  list: HTMLElement | null,
  point: { readonly x: number; readonly y: number },
): { readonly groupId: string; readonly beforeKey: string | null } | null {
  for (const element of list?.querySelectorAll<HTMLElement>("[data-chat-group]") ?? []) {
    const box = element.getBoundingClientRect();
    if (point.x < box.left || point.x > box.right || point.y < box.top || point.y > box.bottom) {
      continue;
    }
    const before = [...element.querySelectorAll<HTMLElement>("[data-thread-item]")].find((row) => {
      const rowBox = row.getBoundingClientRect();
      return point.y < rowBox.top + rowBox.height / 2;
    });
    return {
      groupId: element.dataset.chatGroup!,
      beforeKey: before?.dataset.threadItem ?? null,
    };
  }
  return null;
}

function GroupNameInput({ group }: { group: SidebarChatGroup }) {
  const [name, setName] = useState(group.name);
  // Enter and Escape blur the input as it unmounts; that blur must not commit again.
  const settled = useRef(false);
  const finish = (save: boolean) => {
    if (settled.current) {
      return;
    }
    settled.current = true;
    const trimmed = name.trim();
    if (save && trimmed) {
      patchChatGroup(group.id, { name: trimmed });
    }
    useChatGroupRename.setState({ groupId: null });
  };
  return (
    <input
      autoFocus
      aria-label="Group name"
      dir="auto"
      maxLength={60}
      value={name}
      onChange={(event) => setName(event.target.value)}
      onFocus={(event) => event.currentTarget.select()}
      onBlur={() => finish(true)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing) {
          return;
        }
        if (event.key === "Enter" || event.key === "Escape") {
          event.preventDefault();
          finish(event.key === "Enter");
        }
      }}
      className="mx-2 h-6 min-w-0 flex-1 rounded-sm border border-input bg-card px-1 text-xs font-medium text-card-foreground outline-none focus:border-foreground"
    />
  );
}

function GroupHeader({
  view,
  isDropTarget,
}: {
  view: SidebarChatGroupView;
  isDropTarget: boolean;
}) {
  const { group, threads, hiddenThreads } = view;
  const rowId = chatGroupRowId(group.id);
  const renaming = useChatGroupRename((state) => state.groupId === group.id);
  const localLastVisitedAtById = useUiStateStore((state) => state.threadLastVisitedAtById);
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: rowId,
    disabled: renaming ? SIDEBAR_SORTABLE_DRAG_DISABLED : SIDEBAR_SORTABLE_DRAG_ENABLED,
  });
  const dot = resolveSidebarFolderDot(
    hiddenThreads.map((thread) => ({
      ...thread,
      lastVisitedAt: resolveThreadLastVisitedAt(
        thread.lastVisitedAt,
        localLastVisitedAtById[threadKeyOf(thread)],
      ),
    })),
  );
  const openMenu = async (position: { x: number; y: number }) => {
    const action = await readLocalApi()?.contextMenu.show(
      [
        { id: "rename", label: "Rename group", icon: "pencil" },
        { id: "up", label: "Move up" },
        { id: "down", label: "Move down" },
        {
          id: "delete",
          label: "Delete group (keeps its chats)",
          icon: "trash",
          destructive: true,
          separatorBefore: true,
        },
      ],
      position,
    );
    if (action === "rename") {
      useChatGroupRename.setState({ groupId: group.id });
    } else if (action === "up" || action === "down") {
      updateChatGroups((groups) => moveChatGroup(groups, group.id, action === "up" ? -1 : 1));
    } else if (action === "delete") {
      updateChatGroups((groups) => groups.filter((entry) => entry.id !== group.id));
    }
  };
  return (
    <div
      ref={setNodeRef}
      {...listeners}
      className={cn("flex h-8 items-center", isDragging && "relative z-10 opacity-80")}
      style={{ transform: CSS.Translate.toString(transform), transition }}
    >
      {renaming ? (
        <GroupNameInput group={group} />
      ) : (
        <CollapsibleSectionHeader
          role="treeitem"
          tabIndex={-1}
          data-sidebar-row={rowId}
          expanded={!group.collapsed}
          tone={isDropTarget ? "accent" : "emphasized"}
          onClick={() => patchChatGroup(group.id, { collapsed: !group.collapsed })}
          onContextMenu={(event) => {
            event.preventDefault();
            void openMenu({ x: event.clientX, y: event.clientY });
          }}
          accessory={
            <>
              {dot ? (
                <span className={cn("size-1.5 shrink-0 rounded-full", FOLDER_DOT_CLASS_NAME[dot])}>
                  <span className="sr-only">{FOLDER_DOT_LABEL[dot]}</span>
                </span>
              ) : null}
              <span className="font-normal tabular-nums">
                {threads.length + hiddenThreads.length}
              </span>
            </>
          }
        >
          <span className="block max-w-44 truncate">{group.name}</span>
        </CollapsibleSectionHeader>
      )}
    </div>
  );
}

/** Fork: the user's own chat groups, above the pinned chats, with their own drag and drop. */
export function SidebarChatGroups({
  views,
  dropTargetId,
  renderRow,
}: {
  views: readonly SidebarChatGroupView[];
  dropTargetId: string | null;
  renderRow: (thread: EnvironmentThreadShell, groupRowId: string) => ReactNode;
}) {
  const containerRef = useRef<HTMLLIElement | null>(null);
  const sensorRef = useRef<SidebarPointerSensor | null>(null);
  const sensors = useSensors(
    useSensor(SidebarPointerSensor, {
      distance: DRAG_DISTANCE,
      onAttach: (sensor: SidebarPointerSensor) => {
        sensorRef.current = sensor;
      },
      onFinish: () => {
        sensorRef.current = null;
      },
    }),
  );
  const visibleIds = views.flatMap(({ group, threads }) => [
    chatGroupRowId(group.id),
    ...threads.map(threadKeyOf),
  ]);
  const attach = (node: HTMLLIElement) => {
    containerRef.current = node;
    return () => {
      sensorRef.current?.cancel();
      containerRef.current = null;
    };
  };
  const groupIdOf = (id: string) =>
    views.find(
      ({ group, threads }) =>
        chatGroupRowId(group.id) === id || threads.some((thread) => threadKeyOf(thread) === id),
    )?.group.id;
  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    const key = String(active.id);
    const draggedGroup = views.find(({ group }) => chatGroupRowId(group.id) === key)?.group;
    if (draggedGroup) {
      const overGroupId = over ? groupIdOf(String(over.id)) : undefined;
      if (overGroupId) {
        updateChatGroups((groups) => dropChatGroup(groups, draggedGroup.id, overGroupId));
      }
      return;
    }
    const bottom = containerRef.current?.getBoundingClientRect().bottom;
    const droppedTop = active.rect.current.translated?.top;
    if (bottom !== undefined && droppedTop !== undefined && droppedTop > bottom) {
      updateChatGroups((groups) => assignChatsToGroup(groups, [key], null));
    } else if (over) {
      updateChatGroups((groups) => dropChatInGroups(groups, visibleIds, key, String(over.id)));
    }
  };
  return (
    <li ref={attach} data-testid="sidebar-chat-groups" className="mb-2 list-none">
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[restrictToVerticalAxis, restrictToFirstScrollableAncestor]}
        onDragEnd={handleDragEnd}
      >
        <SortableContext items={visibleIds} strategy={verticalListSortingStrategy}>
          {views.map((view) => {
            const { group, threads, hiddenThreads } = view;
            return (
              <ul
                key={group.id}
                role="group"
                data-chat-group={group.id}
                className={cn(
                  "flex flex-col gap-px rounded-md",
                  dropTargetId === group.id && "bg-primary/5",
                )}
              >
                <li className="list-none">
                  <GroupHeader view={view} isDropTarget={dropTargetId === group.id} />
                </li>
                {threads.map((thread) => (
                  <Fragment key={threadKeyOf(thread)}>
                    {renderRow(thread, chatGroupRowId(group.id))}
                  </Fragment>
                ))}
                {threads.length + hiddenThreads.length === 0 && !group.collapsed ? (
                  <li className="mx-0.5 flex h-9 list-none items-center justify-center rounded-md border border-dashed border-sidebar-foreground/25 text-xs text-sidebar-muted-foreground">
                    Drag chats here
                  </li>
                ) : null}
              </ul>
            );
          })}
        </SortableContext>
      </DndContext>
    </li>
  );
}
