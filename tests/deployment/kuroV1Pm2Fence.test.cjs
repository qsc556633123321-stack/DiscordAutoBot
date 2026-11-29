const { test } = require('node:test');
const assert = require('node:assert/strict');
const { omitOldBot, verifyDumpEnvironment } = require('../../scripts/deployment/kuro-v1-pm2-resurrection-fence.cjs');
const { observationEcosystem } = require('../../scripts/deployment/kuro-v1-observation-ecosystem.cjs');
const live = '/opt/DiscordAutoBot-releases/45e0d4005131836862bb69a1340763e2983e9b80';
const bot = { name: 'discord-bot', pm_cwd: live, pm_exec_path: `${live}/src/index.js`, exec_mode: 'fork_mode' };
const other = { name: 'unrelated', pm_cwd: '/other', pm_exec_path: '/other/main.js', env: { SECRET: 'fixture' } };

test('PM2 fence removes only the verified Bot, preserving unrelated records and input', () => {
  const list = Object.freeze([Object.freeze(bot), Object.freeze(other)]);
  const result = omitOldBot(list);
  assert.deepEqual(result, { remaining: [other], removed: 1 });
  assert.equal(result.remaining[0], other);
  assert.equal(list.length, 2);
  assert.deepEqual(omitOldBot([other]), { remaining: [other], removed: 0 });
});

test('PM2 fence refuses aliases, unexpected working directories and duplicate Bot entries', () => {
  assert.throws(() => omitOldBot([{ ...bot, name: 'alias' }]), /IDENTITY_AMBIGUOUS/);
  assert.throws(() => omitOldBot([{ ...bot, pm_cwd: '/other' }]), /IDENTITY_AMBIGUOUS/);
  assert.throws(() => omitOldBot([bot, bot]), /IDENTITY_AMBIGUOUS/);
  assert.throws(() => omitOldBot([{ name: 'discord-bot' }]), /SHAPE_UNRECOGNIZED/);
  assert.throws(() => omitOldBot([{ ...other, name: 'discord-bot-kuro-v1' }]), /OTHER_KURO_WRITER_PERSISTED/);
});

test('PM2 fence fails closed when the active dump paths are redirected', () => {
  assert.doesNotThrow(() => verifyDumpEnvironment(['PM2_HOME=/root/.pm2', 'UNRELATED=fixture'], '/root/.pm2'));
  for (const key of ['PM2_HOME', 'PM2_DUMP_FILE_PATH', 'PM2_DUMP_BACKUP_FILE_PATH']) {
    assert.throws(() => verifyDumpEnvironment([`${key}=/unexpected`], '/root/.pm2'), /PM2_DUMP_PATH_MISMATCH/);
  }
});

test('replacement PM2 definition pins one fork and overrides startup and governance writes', () => {
  assert.throws(() => observationEcosystem('afaa4da1b972c7c03c4b239be28a132bc4772b8a'), /replacement SHA/);
  assert.throws(() => observationEcosystem('45e0d4005131836862bb69a1340763e2983e9b80'), /replacement SHA/);
  const sha = '9'.repeat(40), [app] = observationEcosystem(sha).apps;
  assert.equal(app.cwd, `/opt/DiscordAutoBot-releases/${sha}`);
  assert.equal(app.script, `${app.cwd}/src/index.js`);
  assert.equal(app.exec_mode, 'fork');
  assert.equal(app.instances, 1);
  assert.equal(app.env.KURO_OBSERVATION_ONLY, 'true');
  for (const key of ['SERVER_GOVERNANCE_ENABLED', 'SERVER_GOVERNANCE_EXECUTION_ENABLED', 'DASHBOARD_WRITE_ENABLED', 'KURO_STARTUP_RECOVERY_ENABLED']) {
    assert.equal(app.env[key], 'false');
  }
  assert.equal(Object.hasOwn(app.env, 'DISCORD_TOKEN'), false);
});
