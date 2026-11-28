// These are release holds, not test results. Remove a hold only when its
// replacement acceptance check runs as part of test:major-release.
const holds = [
  'CRASH_RECOVERY: Independent-process kill and safe stale-owner takeover matrix',
  'PERMISSION_VERIFICATION: Exact overwrites, effective permissions and exposure checks',
  'BACKUP_RESTORE: Consistent restore with preserved execution and uncertainty holds',
  'ADMIN_EXECUTION: Authorized Discord and Dashboard workflow through reconciliation',
  'FULL_GUILD: Non-game scopes, ordering, roles, inheritance and protected resource acceptance'
];

for (const hold of holds) console.error('V1 release hold: ' + hold);
if (holds.length) process.exitCode = 1;
