# Kuro Governance Offline Backup and Repair

B3 covers the governance files only. This runbook is a reference for a
separately authorized maintenance window, not approval to deploy, stop or start
production services, change flags, or execute governance. The verification
below used isolated local fixtures only.

## What the bundle contains

The version 1 bundle holds exact bytes (base64, not encryption) or a missing-file
marker for each of these files. The default checkout location is `src/data`;
confirm the actual configured directory before choosing an absolute path.

| Bundle entry | File |
| --- | --- |
| `transactions` | `server-governance-execution-transactions.json` |
| `decisions` | `server-governance-review-decisions.json` |
| `plans` | `server-governance-approved-plans.json` |

The journal carries execution and review evidence, including replay holds. The
bundle does not include SQLite lock sidecars, lock markers, other application
state, or Discord resources. It cannot recover deleted channels or messages,
undo Discord changes, or substitute for a full-host backup.

## Before create or restore

1. Confirm the intended host, release, and exact governance data directory.
   Use a private local filesystem that supports hard links, not a shared or
   network-mounted store. The data directory and the bundle's parent directory
   must already exist. Keep the bundle outside the data directory, under
   restricted access, never in Git or a served location.
2. Keep governance execution disabled. Stop and exclude **all writers** for the
   entire operation, including compatible and legacy bot/API processes and
   workers, maintenance scripts, and scheduled tasks with write access.
   Ensure supervisors cannot restart them during the window. Disabling
   execution alone does not stop review or plan writes. If exclusion cannot be
   confirmed, stop.
3. `--writers-stopped` is the operator's attestation, not a shutdown command
   or proof of quiescence. The tool acquires the execution and journal SQLite
   locks and the decisions and plans JSON writer locks. Legacy writers may not
   honor these locks. Lock acquisition can leave empty SQLite sidecar files
   even when no governance documents were written. Do not copy, replace, rename,
   or remove existing sidecars or lock markers to force a backup or restore.

## Create and verify

From the compatible checkout, substitute real absolute paths for the illustrative
paths below. Use a new lowercase `.json` destination for each snapshot.

```sh
node scripts/manage-governance-backup.js create "/private/backups/governance-YYYYMMDD-HHMM.json" "/absolute/governance-data" --writers-stopped
node scripts/manage-governance-backup.js verify "/private/backups/governance-YYYYMMDD-HHMM.json"
```

Proceed only after both exit zero. Compare the reported `version`, `checksum`,
and `present` values. Record them with the capture time, source/release identity,
and operator in an access-controlled record. Missing entries are reported by
omission from `present`; investigate any unexpected absence. A bundle without
`transactions` cannot support CLI repair. Re-run `verify` on copies after
transfer and compare with the independently recorded checksum. Verification is
read-only and checks format, checksum, and supported document schemas; the
checksum is not a signature and does not prove provenance, freshness, or
agreement with Discord.

## Repair missing files only

Verify the trusted bundle, recheck writer exclusion, and confirm that the target
is the intended directory. The CLI's only restore mode requires a live
transaction journal **byte-for-byte identical** to the bundled journal. Every
other existing document must also match exactly, even if JSON with different
formatting would mean the same thing. Restore never overwrites an existing
document and never creates a file marked missing in the bundle.

```sh
node scripts/manage-governance-backup.js restore "/private/backups/governance-YYYYMMDD-HHMM.json" "/absolute/governance-data" --writers-stopped
```

On success, compare `version`, `checksum`, and `present` with verification,
and check that `restored` lists only the expected missing files. With writers
still stopped, repeat the same command; expect `restored: []`. Keep execution
disabled and retain all review holds. Resuming service requires separate
approval and reconciliation, not just a successful file repair.

**Never use this as a rollback to an older journal.** Missing, malformed, or
divergent journals are a hard stop. Do not delete, reseed, or copy a historical
journal into the target to bypass the check. Do not pair an old plan or
confirmation with newer Discord state. If reverting application code would
reintroduce writers that bypass current locking or cannot safely read current
state, keep writers stopped and escalate for a separate rollback decision.

## Failure handling

| Result | Operator response |
| --- | --- |
| `GOVERNANCE_BACKUP_BUSY` or SQLite/legacy lock artifacts | Stay offline, identify competing writers or unresolved lock/recovery state, and escalate if ownership is uncertain. Never clear a lock by age or PID alone. |
| `GOVERNANCE_BACKUP_UNSAFE_PATH` | Check absolute paths, directory separation, and regular files. For unexpected SQLite headers, `-wal`, `-shm`, or `-journal`, preserve the artifacts for offline review. |
| `GOVERNANCE_BACKUP_NOT_FOUND`, `GOVERNANCE_BACKUP_FORMAT`, `GOVERNANCE_BACKUP_INTEGRITY`, or `GOVERNANCE_BACKUP_DOCUMENT_SCHEMA` | Stop and keep the evidence. Check path, provenance, and source or target contents; use only an independently trusted, valid bundle. Do not hand-edit it to make it pass. |
| `GOVERNANCE_BACKUP_RESTORE_CONFLICT` | No governance document was restored. Preserve the existing state and escalate; the tool is not a journal recovery or merge mechanism. |
| `EEXIST` on create | Do not overwrite. Verify any file already at that path before trusting it, or choose a fresh path. |
| Unexpected I/O or other failure during restore | Assume publication may be partial. Keep writers stopped, preserve installed files and the bundle, and investigate. Once the cause is resolved and the same bundle verifies, retry against the same target. Files publish individually, decisions before plans in CLI repair. Do not delete already installed files or switch snapshots mid-repair. Stop on any conflict. |

Treat any nonzero exit as failure. A file may have been published before an I/O
error was reported; existence alone is not success. Record the exit, error,
checksum, and observed file presence without exposing raw governance records.

## Isolated verification

Run from the checkout with dependencies installed. The suite creates its own
temporary directories and does not need Discord, production data, or credentials:

```sh
node --test tests/infrastructure/storage/governanceBackup.test.js
```

On 2026-11-29 (Taipei time), all **7 tests passed** on Windows with Node
24.14.0. Coverage includes byte-for-byte round trip, replay and review
evidence, malformed input, lock contention, sidecar preservation, and retry
after simulated partial publication. Empty-target recovery in that suite uses
the repository's disposable test mode; **the CLI does not expose that mode**.

A separate CLI drill in fresh temporary directories also passed: missing
attestation refused, create and verify summaries matched, repeated create
preserved the original bundle, missing and byte-divergent journals blocked
repair, an identical journal was not rewritten, repaired files matched exact
bytes, a second restore was a no-op, and tampered presence failed verification.
No production or Discord access was used. These checks do not establish
production storage permissions, host behavior, power-loss durability, or
deployment readiness.
