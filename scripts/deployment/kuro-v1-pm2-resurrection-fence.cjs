const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');

const live = '/opt/DiscordAutoBot-releases/45e0d4005131836862bb69a1340763e2983e9b80';
const name = 'discord-bot';
const launchHash = '11b7389044f1861f170a29348143ea18cb4c9214cd4d833d00ea465ad45e7bf0';
const digest = data => createHash('sha256').update(data).digest('hex');
const requireOk = (value, code) => { if (!value) throw new Error(code); };

function omitOldBot(rows) {
  requireOk(Array.isArray(rows) && rows.every(row => row && typeof row === 'object' && !Array.isArray(row) &&
    typeof row.name === 'string' && typeof row.pm_exec_path === 'string'), 'DUMP_SHAPE_UNRECOGNIZED');
  requireOk(!rows.some(row => row.name === 'discord-bot-kuro-v1' ||
    (row.pm_exec_path !== `${live}/src/index.js` && /^\/opt\/DiscordAutoBot-releases\/[a-f0-9]{40}\/src\/index\.js$/.test(row.pm_exec_path))),
    'OTHER_KURO_WRITER_PERSISTED');
  const target = rows.filter(row => row.name === name || row.pm_exec_path === `${live}/src/index.js` || row.pm_cwd === live);
  requireOk(target.length <= 1 && target.every(row => row.name === name && row.pm_exec_path === `${live}/src/index.js` &&
    row.pm_cwd === live && row.exec_mode === 'fork_mode'), 'DUMP_BOT_IDENTITY_AMBIGUOUS');
  return { remaining: rows.filter(row => !target.includes(row)), removed: target.length };
}

function snapshot(file) {
  let stat;
  try { stat = fs.lstatSync(file); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  requireOk(stat.isFile() && stat.uid === 0 && (stat.mode & 0o022) === 0, 'UNSAFE_DUMP_PATH');
  const original = fs.readFileSync(file);
  return { file, stat, original, ...omitOldBot(JSON.parse(original)) };
}

function syncDir(dir) {
  const fd = fs.openSync(dir, 'r');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

function verifyDumpEnvironment(entries, home) {
  const approved = {
    PM2_HOME: home,
    PM2_DUMP_FILE_PATH: path.join(home, 'dump.pm2'),
    PM2_DUMP_BACKUP_FILE_PATH: path.join(home, 'dump.pm2.bak')
  };
  for (const entry of entries) {
    const equals = entry.indexOf('=');
    if (equals < 0) continue;
    const key = entry.slice(0, equals);
    if (Object.hasOwn(approved, key)) {
      requireOk(entry.slice(equals + 1) === approved[key], 'PM2_DUMP_PATH_MISMATCH');
    }
  }
}

function fence() {
  requireOk(process.platform === 'linux' && process.getuid() === 0, 'VPS_ROOT_REQUIRED');
  const home = '/root/.pm2', records = '/root/kuro-v1-p2-records';
  for (const dir of [home, records]) {
    const info = fs.lstatSync(dir);
    requireOk(info.isDirectory() && info.uid === 0 && (info.mode & 0o022) === 0, 'UNSAFE_DIRECTORY');
  }
  requireOk(fs.readFileSync(path.join(home, 'pm2.pid'), 'utf8').trim() === '1080', 'PM2_DAEMON_IDENTITY_CHANGED');
  verifyDumpEnvironment(fs.readFileSync('/proc/1080/environ', 'utf8').split('\0'), home);
  verifyDumpEnvironment(Object.entries(process.env).map(([key, value]) => `${key}=${value}`), home);
  const launch = path.join(records, 'confirmed-pm2-launch.json'), info = fs.lstatSync(launch);
  requireOk(info.isFile() && info.uid === 0 && (info.mode & 0o777) === 0o600 &&
    digest(fs.readFileSync(launch)) === launchHash, 'ROLLBACK_RECORD_MISMATCH');
  const files = ['dump.pm2.bak', 'dump.pm2'].map(name => path.join(home, name));
  const snapshots = files.map(snapshot);
  requireOk(snapshots.some(Boolean), 'NO_DUMP_STATE_TO_REVIEW');
  const rollback = fs.mkdtempSync(path.join(records, 'pm2-dump-before-fence-'));
  const metadata = [];
  for (let i = 0; i < files.length; i++) {
    const s = snapshots[i], file = path.basename(files[i]);
    if (s) fs.writeFileSync(path.join(rollback, file), s.original, { flag: 'wx', mode: 0o600, flush: true });
    metadata.push(s ? { file, sha256: digest(s.original), uid: s.stat.uid, gid: s.stat.gid, mode: s.stat.mode & 0o777 } : { file, absent: true });
  }
  fs.writeFileSync(path.join(rollback, 'metadata.json'), JSON.stringify(metadata), { flag: 'wx', mode: 0o600, flush: true });
  syncDir(rollback); syncDir(records);
  console.log(JSON.stringify({ preservedPrivateDumpDirectory: rollback }));
  // PM2 may use the fallback dump if the primary cannot be read. Fence it first.
  for (const s of snapshots.filter(Boolean)) {
    if (!s.removed) continue;
    const tmp = `${s.file}.kuro-fence-${randomUUID()}.tmp`;
    const fd = fs.openSync(tmp, 'wx', 0o600);
    try {
      fs.writeFileSync(fd, JSON.stringify(s.remaining));
      fs.fchownSync(fd, s.stat.uid, s.stat.gid);
      fs.fchmodSync(fd, s.stat.mode & 0o777);
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    const current = snapshot(s.file);
    requireOk(current && current.stat.ino === s.stat.ino && current.stat.mode === s.stat.mode &&
      current.stat.uid === s.stat.uid && current.stat.gid === s.stat.gid && current.original.equals(s.original), 'DUMP_CHANGED_DURING_FENCE');
    fs.renameSync(tmp, s.file);
    console.log(JSON.stringify({ dumpRenamed: path.basename(s.file) }));
    syncDir(home);
  }
  for (let i = 0; i < files.length; i++) {
    const before = snapshots[i], after = snapshot(files[i]);
    requireOk(before ? after && !after.removed && JSON.stringify(after.remaining) === JSON.stringify(before.remaining) &&
      after.stat.mode === before.stat.mode && after.stat.uid === before.stat.uid && after.stat.gid === before.stat.gid : !after,
    'DUMP_FENCE_NOT_PROVEN');
  }
  console.log('Both known PM2 resurrection paths verified; unrelated records preserved. No service stopped.');
}

if (require.main === module) {
  try {
    requireOk(process.argv.length === 3 && process.argv[2] === '--approved-exclusive-p2', 'EXPLICIT_APPROVAL_AND_EXCLUSIVE_DUMP_WRITER_REQUIRED');
    fence();
  } catch (error) {
    console.error(/^[A-Z_]+$/.test(error.message) ? error.message : 'FENCE_FAILED_NO_STOP');
    process.exitCode = 1;
  }
}
module.exports = { omitOldBot, verifyDumpEnvironment };
