const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

// Each opaque session has its own immutable ciphertext; revocation unlinks only that session.
function createDashboardSessionStore(directory, secret) {
  if (!path.isAbsolute(directory) || Buffer.byteLength(secret || '') < 32) throw new Error('Secure dashboard session storage is not configured');
  const key = crypto.scryptSync(secret, 'kuro-dashboard-sessions-v1', 32);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const filename = id => path.join(directory, crypto.createHash('sha256').update(id).digest('hex'));
  return {
    createSession(session) {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(Buffer.from(session.id));
      const encrypted = Buffer.concat([cipher.update(JSON.stringify(session)), cipher.final()]);
      fs.writeFileSync(filename(session.id), Buffer.concat([iv, cipher.getAuthTag(), encrypted]), { flag: 'wx', mode: 0o600, flush: true });
      return session;
    },
    getSession(id) {
      if (!id) return null;
      let bytes;
      try { bytes = fs.readFileSync(filename(id)); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
      decipher.setAAD(Buffer.from(id));
      decipher.setAuthTag(bytes.subarray(12, 28));
      return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]));
    },
    deleteSession(id) {
      if (id) fs.rmSync(filename(id), { force: true });
    }
  };
}
module.exports = { createDashboardSessionStore };
