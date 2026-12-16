import type { BrainResponse } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { BrainIconSetting, BrainIdentitySettings } from "./BrainIdentitySettings";

const deleted: BrainResponse = {
  state: {
    database: { status: "ready", message: "" },
    embeddings: { status: "ready", message: "" },
    github: { connected: false, login: "", message: "" },
    clis: [],
    workspaces: [],
  },
  error: null,
  createdWorkspaceId: null,
};

it("renames with the trimmed name and deletes only after the name is typed", async () => {
  const send = vi.fn(async () => deleted);
  const onDeleted = vi.fn();
  await using screen = await render(
    <BrainIdentitySettings
      workspace={{ id: "brain", name: "example" }}
      send={send}
      busy={false}
      onDeleted={onDeleted}
    />,
  );
  await userEvent.fill(screen.getByLabelText("Brain name"), " Renamed ");
  await userEvent.click(screen.getByRole("button", { name: "Rename" }));
  expect(send).toHaveBeenLastCalledWith({
    action: "rename",
    workspaceId: "brain",
    name: "Renamed",
  });

  await userEvent.click(screen.getByRole("button", { name: "Delete Brain…" }));
  const confirm = screen.getByRole("button", { name: "Delete Brain", exact: true });
  await expect.element(confirm).toBeDisabled();
  await userEvent.fill(screen.getByLabelText("Type the Brain’s name to confirm"), "example");
  await userEvent.click(confirm);
  expect(send).toHaveBeenLastCalledWith({ action: "delete", workspaceId: "brain" });
  await vi.waitFor(() => expect(onDeleted).toHaveBeenCalledOnce());
});

it("saves an icon picked in the dialog and can reset it", async () => {
  const send = vi.fn(async () => deleted);
  const icon = { kind: "emoji", emoji: "🎧" } as const;
  await using screen = await render(
    <BrainIconSetting
      workspace={{ id: "brain", name: "Renamed", icon }}
      send={send}
      busy={false}
    />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Choose icon" }));
  await expect.element(screen.getByText("Choose Brain icon")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Save icon" }));
  expect(send).toHaveBeenLastCalledWith({ action: "setIcon", workspaceId: "brain", icon });
  await userEvent.click(screen.getByRole("button", { name: "Reset" }));
  expect(send).toHaveBeenLastCalledWith({ action: "setIcon", workspaceId: "brain", icon: null });
});
