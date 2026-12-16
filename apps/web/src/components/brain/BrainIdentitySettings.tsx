import { useState } from "react";
import type { BrainWorkspace } from "@t3tools/contracts";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import type { SendBrainCommand } from "./BrainControls";

const UNREACHABLE = "Could not reach this brain. Reconnect and retry.";

/** Fork-only: renames or deletes a local Brain. */
export function BrainIdentitySettings({
  workspace,
  send,
  busy,
  onDeleted,
}: {
  workspace: Pick<BrainWorkspace, "id" | "name">;
  send: SendBrainCommand;
  busy: boolean;
  onDeleted: () => void;
}) {
  const [name, setName] = useState(workspace.name);
  const [renameError, setRenameError] = useState("");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [deleteError, setDeleteError] = useState("");
  const newName = name.trim();

  async function rename() {
    setRenameError("");
    const result = await send({ action: "rename", workspaceId: workspace.id, name: newName });
    setRenameError(result ? (result.error ?? "") : UNREACHABLE);
  }

  async function remove() {
    setDeleteError("");
    const result = await send({ action: "delete", workspaceId: workspace.id });
    // A cleanup error can follow a completed deletion, so the returned list decides.
    if (result && !result.state.workspaces.some((entry) => entry.id === workspace.id)) {
      setDeleteOpen(false);
      onDeleted();
      return;
    }
    setDeleteError(result?.error ?? UNREACHABLE);
  }

  return (
    <>
      <form
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          void rename();
        }}
      >
        <label className="block space-y-2 text-sm">
          Brain name
          <Input
            required
            maxLength={80}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        {renameError && (
          <p role="alert" className="text-sm text-destructive">
            {renameError}
          </p>
        )}
        <Button
          type="submit"
          variant="outline"
          disabled={busy || !newName || newName === workspace.name}
        >
          Rename
        </Button>
      </form>
      <div className="space-y-2">
        <p className="text-sm">Delete Brain</p>
        <p className="text-xs text-muted-foreground">
          Permanently removes its graph, docs, skills and conversation notes.
        </p>
        <Button
          variant="destructive-outline"
          disabled={busy}
          onClick={() => {
            setConfirmation("");
            setDeleteError("");
            setDeleteOpen(true);
          }}
        >
          Delete Brain…
        </Button>
      </div>
      <AlertDialog
        open={deleteOpen}
        onOpenChange={(open) => {
          if (!busy) {
            setDeleteOpen(open);
          }
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{workspace.name}”?</AlertDialogTitle>
            <AlertDialogDescription>
              Its knowledge graph, docs, skills and conversation notes are deleted and cannot be
              restored. Your projects, chats and repositories stay, without this Brain.
            </AlertDialogDescription>
            <label className="block space-y-2 text-left text-sm">
              Type the Brain’s name to confirm
              <Input
                autoComplete="off"
                value={confirmation}
                disabled={busy}
                onChange={(event) => setConfirmation(event.target.value)}
              />
            </label>
            {deleteError && (
              <p role="alert" className="text-left text-sm text-destructive">
                {deleteError}
              </p>
            )}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" disabled={busy} />}>
              Cancel
            </AlertDialogClose>
            <Button
              variant="destructive"
              disabled={busy || confirmation.trim() !== workspace.name}
              onClick={() => void remove()}
            >
              Delete Brain
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}
