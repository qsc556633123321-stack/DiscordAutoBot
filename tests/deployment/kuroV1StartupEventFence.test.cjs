const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const discord = require('discord.js');

const src = path.resolve(__dirname, '../../src');
function load(file, resolve, globals = {}) {
  const module = { exports: {} }, filename = path.join(src, file);
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { ...globals, module, console, __dirname: path.dirname(filename),
    require: specifier => specifier === 'node:path' ? path : resolve(specifier) }, { filename });
  return module.exports;
}

for (const observation of [false, true]) test(`actual bootstrap event fence, observation=${observation}`, () => {
  const calls = [];
  let client;
  class FakeClient extends EventEmitter {
    constructor() { super(); client = this; }
    login(token) { assert.equal(token, 'fixture-only'); calls.push('login'); }
  }
  const stubs = new Map([
    ['ready.js', discord.Events.ClientReady], ['voice.js', discord.Events.VoiceStateUpdate],
    ['error.js', discord.Events.Error], ['channelDelete.js', discord.Events.ChannelDelete]
  ]);
  load('index.js', request => {
    if (request === 'dotenv') return { config() {} };
    if (request === 'discord.js') return { ...discord, Client: FakeClient };
    if (request === 'node:fs') return { existsSync: () => true,
      readdirSync: dir => dir.includes('legacy') ? ['channelDelete.js'] : ['ready.js', 'voice.js', 'error.js'] };
    if (request === './modules/commands/commandRegistry') return { getCommandRegistry: () => [] };
    const event = stubs.get(path.basename(request));
    assert.ok(event);
    return { name: event, execute: () => calls.push(event) };
  }, { process: { env: { DISCORD_TOKEN: 'fixture-only', KURO_OBSERVATION_ONLY: String(observation) } } });
  client.emit(discord.Events.VoiceStateUpdate);
  client.emit(discord.Events.ChannelDelete);
  client.emit(discord.Events.Error);
  assert.deepEqual(calls, ['login', discord.Events.Error]);
  client.emit(discord.Events.ClientReady);
  client.emit(discord.Events.VoiceStateUpdate);
  client.emit(discord.Events.ChannelDelete);
  client.emit(discord.Events.ClientReady);
  assert.deepEqual(calls, ['login', discord.Events.Error, discord.Events.ClientReady,
    ...(observation ? [] : [discord.Events.VoiceStateUpdate, discord.Events.ChannelDelete])]);
});

test('observation overrides even an explicit startup-recovery opt-in', async () => {
  const fail = () => assert.fail('observation attempted recovery');
  const event = load('events/ready.js', request => request === 'discord.js' ? discord : new Proxy({}, { get: () => fail }),
    { process: { env: { KURO_OBSERVATION_ONLY: 'true', KURO_STARTUP_RECOVERY_ENABLED: 'true' } } });
  await event.execute({ user: { tag: 'isolated fixture' } });
});

test('real voice statistics only schedule persistence after a dirty runtime event, and flush it', () => {
  const bus = new EventEmitter(), writes = [], timers = [], processEvents = new EventEmitter();
  const stats = load('systems/voiceActivitySystem.js', request => {
    if (request === 'discord.js') return discord;
    if (request === '../utils/voiceStats') return require('../../src/utils/voiceStats');
    if (request === '../core/eventBus') return bus;
    if (request === '../infrastructure/storage/jsonStore') return { readJson: (_, fallback) => fallback,
      writeJsonAtomic: (file, value) => writes.push({ file, value: structuredClone(value) }) };
    assert.fail(`Unexpected dependency: ${request}`);
  }, { process: processEvents, setInterval: handler => { timers.push(handler); return { unref() {} }; } });
  const guild = { id: 'guild' }, member = { id: 'member', user: { bot: false } }, channel = { id: 'voice', name: 'fixture' };
  stats.getProfile(guild.id, member.id);
  assert.equal(timers.length, 0);
  assert.equal(writes.length, 0);
  bus.emit('voice.room.created', { guild, member, channel, game: 'fixture' });
  bus.emit('voice.room.created', { guild, member, channel, game: 'fixture' });
  assert.equal(timers.length, 1);
  assert.equal(processEvents.listenerCount('SIGTERM'), 1);
  timers[0]();
  timers[0]();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].value.guild.users.member.tempVoiceCreates, 2);
});
