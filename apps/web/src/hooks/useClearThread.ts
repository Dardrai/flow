import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useRouter } from "@tanstack/react-router";

import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { newThreadId } from "../lib/utils";
import { readLocalApi } from "../localApi";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { brainCommand } from "../state/brain";
import { readProject, readThreadShell } from "../state/entities";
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
 * Fork: `/clear` replaces a chat with an empty one that keeps its name, settings and folder. The
 * old chat is deleted last, so a failure on the way never loses messages without a new chat.
 */
export function useClearThread() {
  const createThread = useOrchestrationCommand(threadEnvironment.create, { reportFailure: false });
  const requestBrain = useAtomCommand(brainCommand, { reportFailure: false });
  const confirmThreadDelete = useClientSettings((settings) => settings.confirmThreadDelete);
  const { deleteThread, pinThread } = useThreadActions();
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
      const confirmed = await settlePromise(() =>
        localApi.dialogs.confirm(
          [
            `Clear "${thread.title}"?`,
            "This permanently deletes its messages. The chat stays, empty.",
          ].join("\n"),
          { variant: "destructive" },
        ),
      );
      if (confirmed._tag === "Failure" || !confirmed.value) {
        return;
      }
    }

    const replacement = scopeThreadRef(environmentId, newThreadId());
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
      await pinThread(
        replacement,
        thread.pinOrderKey == null ? {} : { orderKey: thread.pinOrderKey },
      );
    }
    await settlePromise(() =>
      router.navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(replacement),
        replace: true,
      }),
    );
    const deleted = await deleteThread(target);
    if (deleted._tag === "Failure" && readThreadShell(target) !== null) {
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
