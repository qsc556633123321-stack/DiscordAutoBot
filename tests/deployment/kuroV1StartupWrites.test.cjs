const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const discord = require('discord.js');

const project = path.resolve(__dirname, '../..');
const guildId = '123456789012345670', voiceId = '123456789012345671';
const bus = { on() {}, emit() {} };
function load(file, mocks, globals = {}) {
  const source = fs.readFileSync(path.join(project, file), 'utf8'), module = { exports: {} };
  vm.runInNewContext(source, { ...globals, module, __dirname: path.dirname(path.join(project, file)), console,
    require: name => name === 'node:path' ? path : name === 'discord.js' ? discord :
      Object.hasOwn(mocks, name) ? mocks[name] : assert.fail(`Unexpected dependency: ${name}`) }, { filename: file });
  return module.exports;
}
function fakeState(contents, writes) {
  const data = structuredClone(contents);
  return { existsSync: () => true, readFileSync: file => JSON.stringify(data[path.basename(file)] ?? {}),
    writeFileSync(file, content) { writes.push(`file:${path.basename(file)}`); data[path.basename(file)] = JSON.parse(content); } };
}
function fixture({ voice = true } = {}) {
  const calls = [], cache = new discord.Collection();
  const guild = { id: guildId, channels: { cache, fetch: async id => cache.get(id) ?? null, async create(options) {
    calls.push(`channel:create:${options.reason}`);
    return { id: '123456789012345672', messages: { fetch: async () => null }, async send() {
      calls.push('message:send'); return { id: '123456789012345673' };
    } };
  } } };
  if (voice) cache.set(voiceId, { id: voiceId, guild, type: discord.ChannelType.GuildVoice, name: 'fixture',
    members: new discord.Collection(), async delete() { calls.push('channel:delete'); cache.delete(voiceId); } });
  const client = { user: { tag: 'isolated fixture' }, guilds: { cache: new Map([[guildId, guild]]) } };
  return { calls, client };
}

async function runReady(env) {
  const calls = [];
  const step = name => async () => { calls.push(name); };
  const { execute } = load('src/events/ready.js', {
    '../systems/tempVoice': { cleanupMissingTempVoices: step('tempvoice') },
    '../systems/gameChannels': { repairCreateEntryRegistryForClient: step('registry') },
    '../services/voice/voiceHubService': { restoreVoiceHubs: step('voicehub') },
    '../systems/lfgSystem': { restoreLfgCards: step('lfg') },
    '../systems/voiceActivitySystem': { initVoiceActivitySystem: step('activity') }
  }, { process: { env } });
  await execute(fixture().client);
  return calls;
}

test('candidate ClientReady skips legacy recovery unless explicitly opted in', async t => {
  for (const value of [undefined, '', 'false', 'TRUE', ' true', 'true ', '1', 'yes']) {
    await t.test(value === undefined ? 'unset' : JSON.stringify(value), async () => {
      const env = value === undefined ? {} : { KURO_STARTUP_RECOVERY_ENABLED: value };
      assert.deepEqual(await runReady(env), []);
    });
  }
});

test('candidate ClientReady opts in with exact true and dispatches legacy recovery in order, with no governance hook', async () => {
  assert.deepEqual(await runReady({ KURO_STARTUP_RECOVERY_ENABLED: 'true' }),
    ['registry', 'tempvoice', 'voicehub', 'lfg', 'activity']);
});

test('Voice Hub and LFG startup can create channels and send messages on the candidate', async () => {
  const { calls, client } = fixture();
  const voiceRoom = { [guildId]: { [voiceId]: { status: 'active', ownerId: 'fixture' } } };
  const voiceHub = load('src/systems/voiceHub.js', {
    'node:fs': fakeState({ 'voice-hub.json': { [guildId]: { autoUpdate: true } }, 'temp-voice.json': voiceRoom }, calls),
    './voiceActivitySystem': { getRoomInfo: () => null }, '../core/eventBus': bus
  });
  const lfg = load('src/systems/lfgSystem.js', {
    'node:fs': fakeState({ 'lfg-cards.json': { [guildId]: { [voiceId]: {} } }, 'temp-voice.json': voiceRoom }, calls),
    '../utils/gameEmojis': { getGameEmoji: () => '' }, './memberGuard': {}, './serverLogs': { writeServerLog: async () => {} }
  });
  await voiceHub.restoreVoiceHubs(client);
  await lfg.restoreLfgCards(client);
  assert.ok(calls.includes('channel:create:Voice Hub setup'));
  assert.ok(calls.includes('channel:create:Create LFG recruit channel'));
  assert.equal(calls.filter(x => x === 'message:send').length, 2);
  assert.ok(calls.includes('file:voice-hub.json'));
  assert.ok(calls.includes('file:lfg-cards.json'));
});

test('TempVoice startup can schedule deletion and remove stale closing rooms', async () => {
  for (const status of ['active', 'closing']) {
    const { calls, client } = fixture();
    let data = { [guildId]: { [voiceId]: { status, closingStartedAt: '2000-01-01T00:00:00Z', voiceChannelId: voiceId } } };
    const timers = [];
    const temp = load('src/legacy/systemRuntimes/tempVoiceRuntime.js', {
      '../../systems/gameChannels': {}, '../../systems/serverLogs': { writeServerLog: async () => {} },
      '../../systems/lfgSystem': { deleteLfgCard: async () => {} }, '../../core/eventBus': bus,
      '../../domain/games/gameIdentityService': {}, '../../infrastructure/storage/jsonStore': {
        readJson: file => file.endsWith('temp-voice.json') ? structuredClone(data) : {},
        writeJsonAtomic(file, value) { assert.match(file, /temp-voice\.json$/); calls.push('file:temp-voice.json'); data = structuredClone(value); }
      }
    }, { setTimeout: fn => { timers.push(fn); return 1; } });
    await temp.cleanupMissingTempVoices(client);
    if (status === 'active') {
      assert.equal(calls.includes('channel:delete'), false);
      assert.equal(timers.length, 1);
      await timers[0]();
    }
    assert.ok(calls.includes('channel:delete'));
    assert.ok(calls.includes('file:temp-voice.json'));
  }
});
