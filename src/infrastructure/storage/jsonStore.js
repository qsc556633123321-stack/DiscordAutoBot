const fs = require('node:fs');
const path = require('node:path');

function ensureDirectory(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

function readJson(filePath, defaultValue = {}) {
  try {
    if (!fs.existsSync(filePath)) return structuredClone(defaultValue);
    return JSON.parse(fs.readFileSync(filePath, 'utf8') || JSON.stringify(defaultValue));
  } catch {
    return structuredClone(defaultValue);
  }
}

function readJsonStrict(filePath, defaultValue = {}) {
  try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return structuredClone(defaultValue); throw error; }
}

function writeJsonAtomic(filePath, data, { durable = false } = {}) {
  ensureDirectory(filePath);
  const temporaryPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temporaryPath, `${JSON.stringify(data, null, 2)}\n`, { encoding: 'utf8', flush: durable });
  fs.renameSync(temporaryPath, filePath);
  if (durable && process.platform !== 'win32') {
    const directory = fs.openSync(path.dirname(filePath), 'r');
    try { fs.fsyncSync(directory); } finally { fs.closeSync(directory); }
  }
  return data;
}

function updateJson(filePath, updater, defaultValue = {}) {
  const current = readJson(filePath, defaultValue);
  const next = updater(current) ?? current;
  return writeJsonAtomic(filePath, next);
}

function updateJsonStrict(filePath, updater, defaultValue = {}) {
  ensureDirectory(filePath);
  const lockPath = filePath + '.write.lock';
  const descriptor = fs.openSync(lockPath, 'wx', 0o600);
  try {
    const current = readJsonStrict(filePath, defaultValue);
    const next = updater(current) ?? current;
    return writeJsonAtomic(filePath, next);
  } finally {
    fs.closeSync(descriptor);
    fs.unlinkSync(lockPath);
  }
}

module.exports = { readJson, readJsonStrict, updateJson, updateJsonStrict, writeJsonAtomic };
