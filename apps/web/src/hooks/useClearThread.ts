import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import {
  pinOrderKeyBetween,
  sortPinnedThreadsByOrderKey,
} from "@t3tools/client-runtime/state/thread-sort";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useRouter } from "@tanstack/react-router";

import { replaceGroupedChat, updateChatGroups } from "../chatGroups";
import { swapHiddenChat } from "../clearingChats";
import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { newThreadId } from "../lib/utils";
import { readLocalApi } from "../localApi";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { brainCommand } from "../state/brain";
import { readProject, readThreadShell, readThreadShells } from "../state/entities";
import { environmentServerConfigsAtom } from "../state/server";
import { environmentThreadShells, threadEnvironment } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { waitForAtomValue } from "../state/waitForAtomValue";
import { buildThreadRouteParams } from "../threadRoutes";
import { useClientSettings } from "./useSettings";
import { useThreadActions } from "./useThreadActions";

const clearing = new Set<string>();

function failureToast(title: string, description: string) {
  toastManager.add(stackedThreadToast({ type: "error", title, description }));
}

function failureMessage(result: Extract<AtomCommandResult<unknown, unknown>, { _tag: "Failure" }>) {
  const error = squashAtomCommandFailure(result);
  return error instanceof Error ? error.message : "An error occurred.";
}

/**
 * The order keys that give a replacement the old chat's place among the pinned ones. Pins without
 * a key sort below keyed ones by age, so those above the old chat need a key as well. Written top
 * down, no step moves a row.
 */
export function planReplacementPin(
  threads: readonly EnvironmentThreadShell[],
  target: ScopedThreadRef,
): {
  readonly above: ReadonlyArray<{ readonly ref: ScopedThreadRef; readonly orderKey: string }>;
  readonly orderKey: string | null;
} {
  const pinned = sortPinnedThreadsByOrderKey(threads.filter((thread) => thread.pinnedAt != null));
  const above: Array<{ ref: ScopedThreadRef; orderKey: string }> = [];
  let previous: string | null = null;
  for (const thread of pinned) {
    const ref = scopeThreadRef(thread.environmentId, thread.id);
    const isTarget = scopedThreadKey(ref) === scopedThreadKey(target);
    const key: string | null = thread.pinOrderKey ?? pinOrderKeyBetween(previous, null);
    if (isTarget || key === null) {
      return { above, orderKey: key };
    }
    if (thread.pinOrderKey == null) {
      above.push({ ref, orderKey: key });
    }
    previous = key;
  }
  return { above, orderKey: null };
}

/** The middle of the chat column, which the sidebar and panels move away from the window's. */
function chatCenterX(): number | undefined {
  const box = document.querySelector('[data-chat-composer-form="true"]')?.getBoundingClientRect();
  return box && box.width > 0 ? box.left + box.width / 2 : undefined;
}

/**
 * Fork: `/clear` replaces a chat with an empty one that keeps its name, settings and folder. The
 * old chat is deleted last, so a failure on the way never loses messages without a new chat.
 */
export function useClearThread() {
  const createThread = useOrchestrationCommand(threadEnvironment.create, { reportFailure: false });
  const requestBrain = useAtomCommand(brainCommand, { reportFailure: false });
  const confirmThreadDelete = useClientSettings((settings) => settings.confirmThreadDelete);
  const { deleteThread, pinThread, reorderActiveThread, reorderPinnedThread } = useThreadActions();
  const router = useRouter();

  // A No project chat's Brain belongs to the chat itself; project chats follow their project.
  const copyScratchBrain = async (from: ScopedThreadRef, to: ScopedThreadRef) => {
    const { environmentId } = from;
    const current = await requestBrain({
      environmentId,
      input: { action: "readChat", threadId: from.threadId },
    });
    const brain = current._tag === "Success" ? current.value.state.workspaces[0] : undefined;
    if (brain) {
      await requestBrain({
        environmentId,
        input: { action: "bindThread", threadId: to.threadId, workspaceId: brain.id },
      });
    }
  };

  const replaceThread = async (target: ScopedThreadRef) => {
    const { environmentId } = target;
    const thread = readThreadShell(target);
    const localApi = readLocalApi();
    if (!thread) {
      return;
    }
    if (confirmThreadDelete && localApi) {
      const centerX = chatCenterX();
      const confirmed = await settlePromise(() =>
        localApi.dialogs.confirm(
          [
            `Clear "${thread.title}"?`,
            "This permanently deletes its messages. The chat stays, empty.",
          ].join("\n"),
          { variant: "destructive", confirmLabel: "Clear", ...(centerX ? { centerX } : {}) },
        ),
      );
      if (confirmed._tag === "Failure" || !confirmed.value) {
        return;
      }
    }

    const replacement = scopeThreadRef(environmentId, newThreadId());
    const newKey = scopedThreadKey(replacement);
    swapHiddenChat(null, newKey);
    try {
      await swapThread(target, replacement, thread);
    } finally {
      swapHiddenChat(newKey, null);
    }
  };

  const swapThread = async (
    target: ScopedThreadRef,
    replacement: ScopedThreadRef,
    thread: EnvironmentThreadShell,
  ) => {
    const { environmentId } = target;
    const created = await createThread({
      environmentId,
      input: {
        threadId: replacement.threadId,
        projectId: thread.projectId,
        title: thread.title,
        modelSelection: thread.modelSelection,
        runtimeMode: thread.runtimeMode,
        interactionMode: thread.interactionMode,
        branch: thread.branch,
        worktreePath: thread.worktreePath,
      },
    });
    if (created._tag === "Failure") {
      if (!isAtomCommandInterrupted(created)) {
        failureToast("Failed to clear the chat", failureMessage(created));
      }
      return;
    }
    // Deleting decides from the known chats whether the folder is still in use.
    const visible = await waitForAtomValue({
      registry: appAtomRegistry,
      atom: environmentThreadShells.threadShellAtom(replacement),
      predicate: (shell) => shell !== null,
      timeoutMs: 10_000,
    });
    if (!visible) {
      failureToast("Failed to clear the chat", "The new chat did not appear. Nothing was deleted.");
      return;
    }
    const project = readProject({ environmentId, projectId: thread.projectId });
    const config = appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId);
    if (project && isScratchProject(project, config?.scratchWorkspaceRoot)) {
      await copyScratchBrain(target, replacement);
    }
    if (thread.pinnedAt != null) {
      const plan = planReplacementPin(readThreadShells(), target);
      for (const { ref, orderKey } of plan.above) {
        await reorderPinnedThread(ref, orderKey);
      }
      await pinThread(replacement, plan.orderKey === null ? {} : { orderKey: plan.orderKey });
    } else if (thread.activeOrderKey != null) {
      await reorderActiveThread(replacement, thread.activeOrderKey);
    }
    const oldKey = scopedThreadKey(target);
    const newKey = scopedThreadKey(replacement);
    updateChatGroups((groups) => replaceGroupedChat(groups, oldKey, newKey));
    swapHiddenChat(newKey, oldKey);
    await settlePromise(() =>
      router.navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(replacement),
        replace: true,
      }),
    );
    // A deleted chat stays hidden: the list drops it a moment after the command returns.
    const deleted = await deleteThread(target);
    if (deleted._tag === "Failure" && readThreadShell(target) !== null) {
      swapHiddenChat(oldKey, null);
      failureToast("The old chat was not deleted", failureMessage(deleted));
    }
  };

  return async (target: ScopedThreadRef) => {
    const key = scopedThreadKey(target);
    if (clearing.has(key)) {
      return;
    }
    clearing.add(key);
    try {
      await replaceThread(target);
    } finally {
      clearing.delete(key);
    }
  };
}
