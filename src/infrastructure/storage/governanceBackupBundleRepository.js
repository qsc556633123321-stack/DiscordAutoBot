const { createHash } = require('node:crypto');
const { TextDecoder } = require('node:util');
const { GovernanceTransactionState } = require('../../domain/community/governanceExecutionTransaction');
const { governanceDocument } = require('./governanceJsonDocument');

const format = 'discord-autobot-governance-backup';
const version = 1;
const kinds = ['transactions', 'decisions', 'plans'];
const statuses = new Set([...Object.values(GovernanceTransactionState), 'REVIEWED_DO_NOT_REPLAY']);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const nonemptyString = value => typeof value === 'string' && value.trim().length > 0;
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function invalid(code, message) {
  throw Object.assign(new Error(message), { code });
}

function parseJson(bytes, code, description) {
  try { return JSON.parse(decoder.decode(bytes)); }
  catch { invalid(code, `Invalid ${description} JSON`); }
}

function validateDocument(kind, bytes) {
  const code = 'GOVERNANCE_BACKUP_DOCUMENT_SCHEMA';
  const root = parseJson(bytes, code, `governance ${kind}`);
  try { governanceDocument(kind, { readJsonStrict: () => root }).readJson(); }
  catch { invalid(code, `Invalid governance ${kind} schema`); }
  if (kind !== 'transactions') return;

  // These fields determine whether execution can replay or recover a transaction.
  const ids = new Set();
  for (const guild of Object.values(root.guilds)) {
    if (guild.lock != null && (guild.lock.protocol !== 'sqlite-v1' ||
        !nonemptyString(guild.lock.ownerToken) || !nonemptyString(guild.lock.planFingerprint) ||
        !nonemptyString(guild.lock.acquiredAt))) invalid(code, 'Unrecognized governance journal ownership');
    for (const row of guild.transactions) {
      if (!nonemptyString(row.transactionId) || ids.has(row.transactionId) ||
          !nonemptyString(row.planFingerprint) || !statuses.has(row.status)) {
        invalid(code, 'Unrecognized governance journal transaction');
      }
      ids.add(row.transactionId);
    }
  }
}

function hasKeys(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function manifestChecksum(documents) {
  const ordered = Object.fromEntries(kinds.map(kind => [kind, documents[kind]]));
  return digest(JSON.stringify({ format, version, documents: ordered }));
}

function encodeBackup(documents) {
  const encoded = Object.fromEntries(kinds.map(kind => [kind, documents[kind]?.toString('base64') ?? null]));
  const checksum = manifestChecksum(encoded);
  const bytes = Buffer.from(JSON.stringify({ format, version, documents: encoded, checksum }) + '\n');
  return { documents, checksum, bytes };
}

function decodeBackup(bytes) {
  const schema = 'GOVERNANCE_BACKUP_FORMAT';
  const manifest = parseJson(bytes, schema, 'governance backup');
  if (!hasKeys(manifest, ['format', 'version', 'documents', 'checksum']) || manifest.format !== format ||
      manifest.version !== version || !hasKeys(manifest.documents, kinds) ||
      !kinds.every(kind => manifest.documents[kind] === null || typeof manifest.documents[kind] === 'string')) {
    invalid(schema, 'Unsupported governance backup format');
  }
  const { checksum } = manifest;
  if (checksum !== manifestChecksum(manifest.documents)) {
    invalid('GOVERNANCE_BACKUP_INTEGRITY', 'Governance backup checksum mismatch');
  }
  const documents = Object.fromEntries(kinds.map(kind => {
    const encoded = manifest.documents[kind];
    if (encoded === null) return [kind, null];
    const document = Buffer.from(encoded, 'base64');
    if (document.toString('base64') !== encoded) invalid(schema, 'Invalid governance backup document encoding');
    validateDocument(kind, document);
    return [kind, document];
  }));
  return { documents, checksum };
}

function summarizeBackup({ documents, checksum }) {
  return { version, checksum, present: kinds.filter(kind => documents[kind] !== null) };
}

module.exports = { encodeBackup, decodeBackup, validateDocument, summarizeBackup };
