const { createGovernanceBackup, restoreGovernanceBackup, verifyGovernanceBackup } = require('../src/infrastructure/storage/governanceBackupRepository');

try {
  const [command, backupFile, dataDirectory, attestation, ...extra] = process.argv.slice(2);
  let result;
  if (command === 'verify' && backupFile && !dataDirectory) result = verifyGovernanceBackup({ backupFile });
  else if (['create', 'restore'].includes(command) && !extra.length && attestation === '--writers-stopped') {
    const options = { backupFile, dataDirectory, offline: true };
    result = command === 'create' ? createGovernanceBackup(options) : restoreGovernanceBackup(options);
  } else throw new Error('Usage: manage-governance-backup.js verify <absolute-bundle> | <create|restore> <absolute-bundle> <absolute-data-directory> --writers-stopped');
  console.log(JSON.stringify(result));
} catch (error) {
  console.error(error.code || error.name, error.message);
  process.exitCode = 1;
}
