import * as NodeTest from "node:test";
import * as NodeAssert from "node:assert/strict";
import { manageBrains } from "./cli-brains.mjs";

NodeTest.test(
  "local Brain creation delegates to the service and invalid providers cannot create",
  async () => {
    const calls = [];
    await manageBrains(
      ["create", "--state-dir", "/isolated", "--name", "Test", "--cli", "claude"],
      async (...args) => {
        calls.push(args);
        return "brain-id";
      },
    );
    NodeAssert.deepEqual(calls, [
      [
        { stateDir: "/isolated", instance: "cli-brains" },
        "command",
        { command: { action: "create", name: "Test", cli: "claude" } },
      ],
    ]);
    await NodeAssert.rejects(
      manageBrains(
        ["create", "--state-dir", "/isolated", "--name", "Test", "--cli", "unknown"],
        () => NodeAssert.fail(),
      ),
      /Usage/,
    );
  },
);

NodeTest.test("local creation propagates service failure instead of claiming success", async () => {
  await NodeAssert.rejects(
    manageBrains(
      ["create", "--state-dir", "/isolated", "--name", "Test", "--cli", "claude"],
      async () => {
        throw Error("Local database unavailable");
      },
    ),
    /database unavailable/,
  );
});

NodeTest.test(
  "deletion needs the Brain's exact name and then drops its folder bindings",
  async () => {
    const commands = [];
    const agents = [];
    const rpc = async (_binding, method, fields) => {
      if (method === "state") return { workspaces: [{ id: "brain-id", name: "Test" }] };
      commands.push(fields.command);
      return null;
    };
    const remove = (confirm) =>
      manageBrains(
        ["delete", "--state-dir", "/isolated", "--brain", "brain-id", "--confirm", confirm],
        rpc,
        async (...args) => agents.push(args),
      );
    await NodeAssert.rejects(remove("Other"), /permanently deletes/);
    NodeAssert.deepEqual(commands, []);
    await remove("Test");
    NodeAssert.deepEqual(commands, [{ action: "delete", workspaceId: "brain-id" }]);
    NodeAssert.deepEqual(agents, [["brain-id", null]]);
  },
);
