const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { governanceDocument } = require('../../src/infrastructure/storage/governanceJsonDocument');

const manifestName = 'SHA256-MANIFEST.json';
const hashPattern = /^[a-f0-9]{64}$/;
const shaPattern = /^[a-f0-9]{40}$/;
const snowflake = value => /^\d{17,20}$/.test(value);
const object = v => v && typeof v === 'object' && !Array.isArray(v);
function requireCondition(condition, code) { if (!condition) throw new Error(code); }
function inside(child, parent) {
  const rel = path.relative(parent, child);
  return rel === '' || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${path.sep}`));
}
function realDir(dir) {
  requireCondition(typeof dir === 'string' && path.isAbsolute(dir), 'ABSOLUTE_DIRECTORY_REQUIRED');
  const real = fs.realpathSync(dir);
  requireCondition(fs.statSync(real).isDirectory(), 'DIRECTORY_REQUIRED');
  return real;
}
function privateMode(stat, mask) {
  return process.platform === 'win32' || ((stat.mode & mask) === 0 && stat.uid === process.getuid());
}
function privateParent(dir) {
  const real = realDir(dir);
  requireCondition(privateMode(fs.statSync(real), 0o077), 'PRIVATE_OWNER_ONLY_DIRECTORY_REQUIRED');
  return real;
}
function privateFile(file, data) { fs.writeFileSync(file, data, { mode: 0o600, flag: 'wx', flush: true }); }
function hashFile(file) {
  const stat = fs.lstatSync(file);
  requireCondition(stat.isFile(), 'REGULAR_FILE_REQUIRED');
  const hash = createHash('sha256'), buffer = Buffer.alloc(64 * 1024);
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try { for (let n; (n = fs.readSync(fd, buffer)) > 0;) hash.update(buffer.subarray(0, n)); }
  finally { fs.closeSync(fd); }
  return hash.digest('hex');
}
function entries(root) {
  const result = [];
  function walk(rel) {
    for (const name of fs.readdirSync(path.join(root, rel)).sort()) {
      requireCondition(!/[\\:\x00-\x1f]/.test(name), 'UNSUPPORTED_PATH');
      const file = rel ? `${rel}/${name}` : name;
      const stat = fs.lstatSync(path.join(root, file));
      requireCondition(stat.isDirectory() || stat.isFile(), 'SYMLINK_OR_SPECIAL_FILE');
      // Do not read or copy databases or unknown lock/sidecar artifacts.
      requireCondition(!/\.(?:sqlite3?|db)(?:[-.].*)?$|\.lock(?:[-.].*)?$/i.test(name), 'LOCK_OR_DATABASE_REQUIRES_REVIEW');
      result.push(stat.isDirectory() ? { file, dir: true } : { file, sha256: hashFile(path.join(root, file)) });
      if (stat.isDirectory()) walk(file);
    }
  }
  walk('');
  return result;
}
function copyTree(src, dst, inventory) {
  fs.mkdirSync(dst, { mode: 0o700 });
  for (const { file, dir } of inventory) {
    const to = path.join(dst, file);
    if (dir) fs.mkdirSync(to, { mode: 0o700 });
    else {
      fs.copyFileSync(path.join(src, file), to, fs.constants.COPYFILE_EXCL);
      fs.chmodSync(to, 0o600);
    }
  }
}
function flushCopy(root, inventory) {
  for (const item of [...inventory].reverse()) {
    if (item.dir && process.platform === 'win32') continue;
    const fd = fs.openSync(path.join(root, item.file), item.dir ? 'r' : 'r+');
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  }
  if (process.platform !== 'win32') for (const dir of [root, path.dirname(root)]) {
    const fd = fs.openSync(dir, 'r');
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  }
}
function readJSON(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
function validateTree(root, inventory) {
  let count = 0;
  for (const { file, dir } of inventory) {
    if (dir || !/^(main|legacy)\/.+\.json$/i.test(file)) continue;
    const data = readJSON(path.join(root, file));
    requireCondition(object(data) || Array.isArray(data), 'UNSUPPORTED_JSON_ROOT');
    const known = /(?:^|\/)(?:temp-voice|temp-voice-create-entries|onboarding-flows)\.json$/.test(file);
    if (known) requireCondition(object(data), 'INVALID_COMPATIBILITY_ROOT');
    if (/(?:^|\/)temp-voice\.json$/.test(file)) requireCondition(Object.entries(data).every(([guild, rooms]) =>
      snowflake(guild) && object(rooms) && Object.entries(rooms).every(([channel, room]) => snowflake(channel) && object(room))),
    'TEMPVOICE_SHAPE_REQUIRES_REVIEW');
    const kind = ({ 'server-governance-approved-plans.json': 'plans', 'server-governance-review-decisions.json': 'decisions',
      'server-governance-execution-transactions.json': 'transactions' })[path.basename(file)];
    if (kind) {
      governanceDocument(kind, { readJsonStrict: () => data }).readJson();
      if (kind === 'transactions') for (const guild of Object.values(data.guilds)) {
        requireCondition(guild.lock == null && guild.transactions.every(row => row.pendingWrite == null &&
          ['SUCCEEDED', 'ABORTED', 'ROLLED_BACK', 'REVIEWED_DO_NOT_REPLAY'].includes(row.status)), 'JOURNAL_REQUIRES_REVIEW');
      }
    }
    count++;
  }
  requireCondition(inventory.some(x => x.file === 'main/onboarding-flows.json' && !x.dir), 'ONBOARDING_FILE_MISSING');
  return count;
}
function pm2Launch(file, release) {
  requireCondition(path.isAbsolute(file) && fs.lstatSync(file).isFile(), 'ABSOLUTE_PM2_RECORD_REQUIRED');
  const r = readJSON(file), keys = ['name', 'cwd', 'script', 'interpreter', 'exec_mode', 'instances', 'user', 'autorestart', 'persistence'];
  requireCondition(object(r) && Object.keys(r).length === keys.length && keys.every(k => Object.hasOwn(r, k)) &&
    r.name === 'discord-bot' && r.cwd === release && r.script === path.join(release, 'src/index.js') &&
    (process.platform === 'win32' ? r.interpreter === process.execPath : r.interpreter === '/usr/bin/node') &&
    r.exec_mode === 'fork' && r.instances === 1 && /^[a-z_][a-z0-9_-]*$/i.test(r.user) &&
    typeof r.autorestart === 'boolean' && ['confirmed-enabled', 'confirmed-disabled'].includes(r.persistence), 'PM2_LAUNCH_RECORD_NOT_APPROVED_SHAPE');
  return r;
}
function verify(folder, expected) {
  requireCondition(hashPattern.test(expected), 'INDEPENDENT_MANIFEST_HASH_REQUIRED');
  const root = privateParent(folder), manifest = path.join(root, manifestName);
  requireCondition(hashFile(manifest) === expected, 'MANIFEST_HASH_MISMATCH');
  const expectedFiles = readJSON(manifest);
  requireCondition(expectedFiles.schemaVersion === 1 && shaPattern.test(expectedFiles.releaseSha), 'INVALID_MANIFEST');
  const inventory = entries(root).filter(x => x.file !== manifestName);
  requireCondition(JSON.stringify(inventory) === JSON.stringify(expectedFiles.inventory), 'BACKUP_CONTENT_MISMATCH');
  const config = path.join(root, 'release.env');
  requireCondition(privateMode(fs.lstatSync(config), 0o077), 'BACKUP_ENV_NOT_PRIVATE');
  return { root, inventory, jsonFiles: validateTree(root, inventory), releaseSha: expectedFiles.releaseSha };
}
function capture([releasePath, sha, mainPath, legacyPath, pm2File, parent, attestation]) {
  requireCondition(attestation === '--writers-stopped' && shaPattern.test(sha), 'STOPPED_WRITER_ATTESTATION_AND_SHA_REQUIRED');
  const release = realDir(releasePath), main = realDir(mainPath), legacy = realDir(legacyPath), dest = privateParent(parent);
  const sensitive = [release, main, legacy];
  requireCondition(sensitive.every(dir => !inside(dest, dir) && !inside(dir, dest)) && !inside(main, legacy) && !inside(legacy, main), 'OVERLAPPING_PATHS');
  const actualSha = execFileSync('git', ['-C', release, 'rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  requireCondition(actualSha === sha, 'LIVE_RELEASE_SHA_MISMATCH');
  const launch = pm2Launch(pm2File, release), env = path.join(release, '.env');
  requireCondition(fs.lstatSync(launch.script).isFile(), 'LIVE_SCRIPT_NOT_REGULAR');
  const trackedChanges = execFileSync('git', ['--no-optional-locks', '-C', release, 'diff', '--name-only', '-z', 'HEAD', '--', '.',
    ':(exclude)src/data', ':(exclude)src/legacy/data'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  requireCondition(trackedChanges.length === 0, 'LIVE_TRACKED_CHANGES_OUTSIDE_DATA');
  const st = fs.lstatSync(env);
  requireCondition(st.isFile() && privateMode(st, 0o077), 'SOURCE_ENV_NOT_PRIVATE');
  const envHash = hashFile(env), first = entries(main), second = entries(legacy);
  const root = fs.mkdtempSync(path.join(dest, 'kuro-v1-backup-'));
  const copiedEnv = path.join(root, 'release.env');
  fs.copyFileSync(env, copiedEnv, fs.constants.COPYFILE_EXCL); fs.chmodSync(copiedEnv, 0o600);
  copyTree(main, path.join(root, 'main'), first); copyTree(legacy, path.join(root, 'legacy'), second);
  privateFile(path.join(root, 'pm2-launch.json'), JSON.stringify(launch, null, 2));
  const inventory = entries(root);
  const copyMatches = (key, snapshot) => JSON.stringify(inventory.filter(x => x.file.startsWith(`${key}/`))
    .map(x => ({ ...x, file: x.file.slice(key.length + 1) }))) === JSON.stringify(snapshot);
  requireCondition(copyMatches('main', first) && copyMatches('legacy', second) && inventory.find(x => x.file === 'release.env')?.sha256 === envHash &&
    JSON.stringify(entries(main)) === JSON.stringify(first) && JSON.stringify(entries(legacy)) === JSON.stringify(second) && hashFile(env) === envHash,
  'SOURCE_OR_COPY_CHANGED');
  validateTree(root, inventory);
  const manifest = path.join(root, manifestName);
  privateFile(manifest, JSON.stringify({ schemaVersion: 1, releaseSha: sha, inventory }, null, 2));
  flushCopy(root, [...inventory, { file: manifestName }]);
  const manifestSha256 = hashFile(manifest);
  verify(root, manifestSha256);
  return { status: 'captured', folder: root, releaseSha: sha, manifestSha256 };
}
function drill(folder, expected) {
  const { root, inventory, releaseSha } = verify(folder, expected);
  const scratch = fs.mkdtempSync(path.join(privateParent(path.dirname(root)), 'kuro-v1-drill-'));
  const copy = path.join(scratch, 'restored');
  copyTree(root, copy, [...inventory, { file: manifestName }]);
  const result = verify(copy, expected);
  return { status: 'isolated-restore-verified', directory: copy, releaseSha, jsonFiles: result.jsonFiles };
}

if (require.main === module) {
  const [command, ...args] = process.argv.slice(2);
  try {
    let result;
    if (command === 'capture' && args.length === 7) result = capture(args);
    else if (command === 'verify' && args.length === 2) {
      const { releaseSha, jsonFiles } = verify(...args);
      result = { status: 'verified', releaseSha, jsonFiles };
    } else if (command === 'drill' && args.length === 2) result = drill(...args);
    else throw new Error('INVALID_ARGUMENTS');
    console.log(JSON.stringify(result));
  } catch (error) {
    const code = /^[A-Z_]+$/.test(error.message) ? error.message : 'BACKUP_FAILED_NO_CUTOVER';
    console.error(code); process.exitCode = 1;
  }
}
