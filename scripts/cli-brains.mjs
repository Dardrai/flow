import { request } from '../flow-t3/shared/bin/harness/capture-replay.mjs';
import { updateBrain } from '../flow-t3/shared/bin/harness/resolve.mjs';

export async function manageBrains(args, rpc = request, updateAgents = updateBrain) {
  const [action, ...rest] = args;
  const options = {};
  for (let i = 0; i < rest.length; i += 2) {
    if (!rest[i].startsWith('--') || !rest[i + 1]) throw Error('Expected --option value');
    const key = rest[i].slice(2);
    if (!['state-dir', 'name', 'cli', 'brain', 'confirm'].includes(key) || key in options) throw Error(`Unexpected option: ${rest[i]}`);
    options[key] = rest[i + 1];
  }
  if (!options['state-dir']) throw Error('Flow service state directory is required.');
  const binding = { stateDir: options['state-dir'], instance: 'cli-brains' };
  if (action === 'list') {
    const state = await rpc(binding, 'state', { metadataOnly: true });
    // Never forward remote connection credentials or internal runtime descriptors.
    console.log(JSON.stringify(state.workspaces.map(w => ({ id: w.id, name: w.name, location: w.remote ? 'cloud' : 'local' })), null, 2));
    return;
  }
  if (action === 'rename' && options.brain && options.name?.trim()) {
    const name = options.name.trim();
    await rpc(binding, 'command', { command: { action: 'rename', workspaceId: options.brain, name } });
    await updateAgents(options.brain, name);
    console.log(JSON.stringify({ id: options.brain, name }));
    return;
  }
  if (action === 'delete' && options.brain) {
    const { workspaces } = await rpc(binding, 'state', { metadataOnly: true });
    const brain = workspaces.find(w => w.id === options.brain);
    if (!brain) throw Error('Brain not found.');
    if (options.confirm !== brain.name)
      throw Error(`This permanently deletes the Brain's graph, docs, skills and notes. Repeat with --confirm ${JSON.stringify(brain.name)}.`);
    await rpc(binding, 'command', { command: { action: 'delete', workspaceId: brain.id } });
    await updateAgents(brain.id, null);
    console.log(JSON.stringify({ id: brain.id, deleted: true }));
    return;
  }
  if (action !== 'create' || !options.name?.trim() || !['claude', 'codex', 'opencode'].includes(options.cli))
    throw Error('Usage: flow brains list | flow brains create --name NAME --cli claude|codex|opencode | flow brains rename --brain ID --name NAME | flow brains delete --brain ID --confirm NAME');
  const id = await rpc(binding, 'command', { command: { action: 'create', name: options.name, cli: options.cli } });
  console.log(JSON.stringify({ id, name: options.name.trim(), location: 'local' }));
}
