const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');
const { populate } = require('dotenv');
const ecosystem = require('../../scripts/deployment/kuro-v1.ecosystem.config.cjs');
const { observationEcosystem } = require('../../scripts/deployment/kuro-v1-observation-ecosystem.cjs');
const config = require('../../src/core/serverGovernanceConfiguration');
const { dashboardWritesEnabled } = require('../../apps/api/dashboardSecurityConfig');
const backup = path.resolve(__dirname, '../../scripts/deployment/kuro-v1-state-backup.cjs');

test('pinned single fork starts disabled despite a conflicting dotenv file', () => {
  assert.equal(ecosystem.apps.length, 1);
  const [app] = ecosystem.apps;
  assert.match(app.cwd, /afaa4da1b972c7c03c4b239be28a132bc4772b8a$/);
  assert.equal(app.script, `${app.cwd}/src/index.js`);
  assert.equal(app.interpreter, '/usr/bin/node');
  assert.deepEqual([app.exec_mode, app.instances, app.watch, app.autorestart], ['fork', 1, false, false]);
  assert.notEqual(app.name, 'discord-bot');
  const env = { ...app.env };
  populate(env, { SERVER_GOVERNANCE_ENABLED: 'true', SERVER_GOVERNANCE_EXECUTION_ENABLED: 'true', DASHBOARD_WRITE_ENABLED: 'true' });
  assert.deepEqual(config.getServerGovernanceConfiguration(env), { governanceEnabled: false, executionEnabled: false });
  assert.equal(dashboardWritesEnabled(env), false);
  assert.equal(Object.hasOwn(app.env, 'DISCORD_TOKEN'), false);
});

test('PM2 7.0.1 prepares conflicting shell flags with ecosystem values winning', { skip: !process.env.KURO_PM2_PACKAGE }, t => {
  const moduleRoot = process.env.KURO_PM2_PACKAGE;
  assert.equal(require(path.join(moduleRoot, 'package.json')).version, '7.0.1');
  const common = require(path.join(moduleRoot, 'lib/Common'));
  const filename = path.resolve(__dirname, '../../scripts/deployment/kuro-v1.ecosystem.config.cjs');
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'kuro-observation-config-'));
  t.after(() => fs.rmSync(temporary, { recursive: true, force: true }));
  const observation = path.join(temporary, 'kuro-v1-observation.config.json');
  fs.writeFileSync(observation, JSON.stringify(observationEcosystem('9'.repeat(40))));
  assert.equal(common.isConfigFile(filename), 'js');
  assert.equal(common.isConfigFile(observation), 'json');
  const probe = `const common=require(process.argv[1]);
    const [original]=common.parseConfig(require('node:fs').readFileSync(process.argv[2]),process.argv[2]).apps;
    const app=common.prepareAppConf({cwd:process.cwd()},{...original, cwd:process.cwd(), script:process.argv[2], interpreter:process.execPath});
    if(app instanceof Error) throw app;
    const values=Object.keys(original.env).filter(k=>k.endsWith('_ENABLED') || k==='KURO_OBSERVATION_ONLY');
    if(!values.every(k=>app.env[k]===(k==='KURO_OBSERVATION_ONLY'?'true':'false')))process.exit(1);`;
  for (const file of [filename, observation]) {
    const child = cp.spawnSync(process.execPath, ['-e', probe, path.join(moduleRoot, 'lib/Common'), file], {
      encoding: 'utf8', env: { ...process.env, SERVER_GOVERNANCE_ENABLED: 'true', SERVER_GOVERNANCE_EXECUTION_ENABLED: 'true',
        DASHBOARD_WRITE_ENABLED: 'true', KURO_STARTUP_RECOVERY_ENABLED: 'true', KURO_OBSERVATION_ONLY: 'false' }
    });
    assert.equal(child.status, 0, child.stderr);
  }
});

test('complete isolated backup and drill, with tamper, unknown lock and unsafe-path stops', t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kuro-deployment-test-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const [release, main, legacy, dest] = ['release', 'main', 'legacy', 'backups'].map(p => path.join(root, p));
  for (const d of [release, main, legacy, dest]) fs.mkdirSync(d, { mode: 0o700 });
  const launch = path.join(root, 'launch.json');
  const write = (file, contents) => fs.writeFileSync(file, contents, { mode: 0o600 });
  const git = (...args) => cp.execFileSync('git', ['-C', release, '-c', 'commit.gpgsign=false', '-c', 'user.name=Test',
    '-c', 'user.email=test@example.invalid', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git('init');
  fs.mkdirSync(path.join(release, 'src'));
  write(path.join(release, 'src/index.js'), '// fixture, not started');
  git('add', '--', 'src/index.js');
  git('commit', '-m', 'fixture');
  const sha = git('rev-parse', 'HEAD').trim();
  const envText = 'DISCORD_TOKEN=fixture-not-a-real-token\n';
  write(path.join(release, '.env'), envText);
  write(launch, JSON.stringify({ name: 'discord-bot', cwd: release, script: path.join(release, 'src/index.js'),
    interpreter: process.platform === 'win32' ? process.execPath : '/usr/bin/node', exec_mode: 'fork', instances: 1,
    user: 'fixture', autorestart: true, persistence: 'confirmed-enabled' }));
  write(path.join(main, 'onboarding-flows.json'), '{"guild":{"guideChannelId":"fixture"}}');
  write(path.join(legacy, 'temp-voice.json'), '{}');
  const journal = path.join(main, 'server-governance-execution-transactions.json');
  const journalText = '{"schemaVersion":1,"guilds":{"g":{"audit":[],"lock":null,"transactions":[{"transactionId":"t","guildId":"g","status":"REVIEWED_DO_NOT_REPLAY"}]}}}';
  write(journal, journalText);
  const run = (...args) => cp.spawnSync(process.execPath, [backup, ...args], { encoding: 'utf8' });
  const args = ['capture', release, sha, main, legacy, launch];
  assert.match(run(...args, dest, '--writers-running').stderr, /STOPPED_WRITER/);
  assert.match(run(...args, main, '--writers-stopped').stderr, /OVERLAPPING_PATHS/);
  const lock = journal + '.execution.sqlite';
  write(lock, '');
  assert.match(run(...args, dest, '--writers-stopped').stderr, /LOCK_OR_DATABASE/);
  assert.ok(fs.existsSync(lock)); fs.unlinkSync(lock);
  const captured = run(...args, dest, '--writers-stopped');
  assert.equal(captured.status, 0, captured.stderr);
  assert.ok(!captured.stdout.includes(envText.trim()));
  const { folder, manifestSha256 } = JSON.parse(captured.stdout);
  assert.equal(run('verify', folder, manifestSha256).status, 0);
  const result = run('drill', folder, manifestSha256);
  assert.equal(result.status, 0, result.stderr);
  const { directory } = JSON.parse(result.stdout);
  assert.equal(fs.readFileSync(path.join(directory, 'release.env'), 'utf8'), envText);
  assert.equal(fs.readFileSync(path.join(directory, 'main', path.basename(journal)), 'utf8'), journalText);
  assert.equal(fs.readFileSync(journal, 'utf8'), journalText);
  assert.match(run('verify', folder, '0'.repeat(64)).stderr, /MANIFEST_HASH_MISMATCH/);
  write(path.join(folder, 'main', 'onboarding-flows.json'), '{}');
  assert.match(run('drill', folder, manifestSha256).stderr, /BACKUP_CONTENT_MISMATCH/);
  write(path.join(legacy, 'temp-voice.json'), '{"123456789012345678":{"ownerId":"fixture"}}');
  assert.match(run(...args, dest, '--writers-stopped').stderr, /TEMPVOICE_SHAPE_REQUIRES_REVIEW/);
  write(path.join(legacy, 'temp-voice.json'), '{}');
  write(path.join(release, 'src/index.js'), '// unexpected change');
  assert.match(run(...args, dest, '--writers-stopped').stderr, /LIVE_TRACKED_CHANGES_OUTSIDE_DATA/);
  write(path.join(release, 'src/index.js'), '// fixture, not started');
  write(journal, journalText.replace('REVIEWED_DO_NOT_REPLAY', 'INTERRUPTED_REQUIRES_REVIEW'));
  assert.match(run(...args, dest, '--writers-stopped').stderr, /JOURNAL_REQUIRES_REVIEW/);
});
