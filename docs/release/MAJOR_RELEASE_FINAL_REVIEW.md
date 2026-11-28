# DiscordAutoBot Major Release Final Review

**Status:** `KURO_AI_V1_BLOCKED`
**Production baseline:** Not live-verified in this repository session.
**Current candidate:** local GitHub `main`; deployment remains a separate approval.

## Scope and product result

The desired managed server is fixed at **16 categories**, **43 persistent channels**, and **10 game areas**: four full, three compact, and three voice-only. There is no archive category or archive action. TempVoice rooms and tickets remain runtime/protected resources, outside persistent reconciliation.

The production-shaped fixture begins with 132 current resources and 59 desired managed resources. Its fully reviewed immutable plan is deterministic: **24 operations**: six channel creates, three renames, nine permission reconciliations, and six channel deletes. There are no moves or category deletes. All review entries resolve without `UNDECIDED`, `STALE`, `CONFLICT`, or orphaned decisions.

The final reconciliation release test applies the approved target shape to a fake inventory and re-previews it. It permits only user-managed `IGNORE_GOVERNANCE` review entries; no governed create, move, rename, permission, delete, or conflict action remains.

## Human evidence

- [Delete manifest](SERVER_GOVERNANCE_DELETE_MANIFEST.md): six voice-only legacy text channels only.
- [Permission manifest](SERVER_GOVERNANCE_PERMISSION_MANIFEST.md): nine canonical-profile reconciliation operations.
- The compiler snapshots resource ID, type, name, parent identity, permission summary, canonical identity, owner, and lifecycle. Its fingerprint covers the complete ordered immutable operation set.
- Fresh inventory, desired-state, and human-decision fingerprints must all validate before execution. Duplicate execution, stale plans, altered confirmation, protected targets, and tampered operations abort without mutation.

## Execution safety and failure matrix

The transaction layer records operation state, receipts, rollback evidence, and interrupted transactions. It is covered for rename, move, permission, and delete write failures; stale/permission drift; protected and unexpected-child deletion guards; early rollback; irreversible partial rollback; duplicate execution; confirmation mismatch; tampered plans; and restart recovery.

The local candidate registers the Administrator-only execution subcommand
and implements a separately gated REST HTTP endpoint. Execution stays
disabled by default. Do not enable it until the remaining acceptance holds
and separate production authorization are resolved. No `.env` file changed.

## State and deployment procedure

Release-local stores use `src/data/server-governance-review-decisions.json`, `src/data/server-governance-approved-plans.json`, and `src/data/server-governance-execution-transactions.json`. A deployment must preserve these files with the same ownership and backup approach as the existing `src/data` and `src/legacy/data` state. The immutable plan, review decisions, and transaction receipt must be backed up together.

1. Pull the reviewed GitHub commit on the server without enabling execution.
2. Verify the deployed commit and environment flags; do not print secrets.
3. Perform a read-only inventory/preview, reconcile IDs, review actions, manifests, and the newly compiled fingerprint.
4. Confirm the bot can start and the existing slash-command registry remains complete. Keep governance execution disabled.
5. Only after explicit human approval may a separately authorized operator enable the execution flag, generate a fresh plan, submit its exact confirmation, and monitor the receipt.
6. Roll back by restoring the previous application release and the matching state backup. Never reuse an old confirmation or receipt to execute a changed plan.

The non-executing smoke checklist is: bot readiness, command registration, dashboard/API health where deployed, guide/roadmap/welcome behavior, TempVoice creation lifecycle, ticket flow, game-role preview, and read-only governance preview. Any mismatch means stop and restore the previous release.

## Operational boundaries

- No release task SSHed to Vultr, restarted PM2, enabled execution, or mutated a Discord guild.
- `channelDelete.js` is unchanged.
- Legacy structural mutation routes remain centrally blocked while governance mode is enabled, preventing parallel mutation paths.
- Registry verification covers 72 top-level definitions: seven main routes
  and 65 compatibility aliases. The administrator-only execution subcommand
  is routed under `/admin`, not exposed as a standalone compatibility alias.

## Kuro AI V1.0 authoritative release condition

This document supersedes earlier READY wording. The codebase remains locally
testable with Governance execution disabled, but V1 deployment review is blocked
until the Dashboard/API REST-only topology, full Guild authorization, OAuth
state/session persistence, fail-closed governance state, cross-process locking,
and postcondition/rollback safety are verified by the aggregate gate and a
separately authorized live read-only audit. Local fixture evidence is never a
claim about the current production Guild.

## Known limitations and rollout condition

### Parallel integration checkpoint

- **B2:** New plans use schema v3 and fingerprint their concrete principals.
  Execution rejects role remapping before dispatch; existing v2 plans must be
  recompiled. Stateful fake tests now cover move and overwrite compensation.
  Integrated security and QA sign-off is still pending.
- **B3:** The offline backup tool verifies content and schema, uses existing
  SQLite lock sidecars without copying or replacing them, and restores only
  missing documents when the live journal matches exactly. Use
  `node scripts/manage-governance-backup.js` with explicit absolute paths.
  Stop all compatible and legacy writers before backup, restore, cutover, or
  rollback; the CLI attestation does not stop processes. A missing or divergent
  live journal is a hard stop for live repair. The isolated drill does not
  recover deleted Discord resources or messages.
- **B4:** The Discord subcommand and Dashboard REST endpoint share the
  executor. Dashboard writes require the existing write flag and both
  governance flags. HTTP boundary and transport tests passed offline.
  Dashboard approval UI, full receipts, and end-to-end reconciliation
  are still outstanding.
- **B5:** The acceptance fixture covers shared areas, role visibility,
  protected resources and order drift. Order drift requires review;
  a full applied workflow is not yet verified.

### B2 Discord concurrency boundary

Kuro's journal lock excludes Kuro workers, not Guild administrators, other
bots, or Discord-side activity. Pre-dispatch and read-back comparisons
detect observable drift; they are not compare-and-swap or a Guild-wide lock.
Detected drift stops execution and retains journal evidence. A lost Discord
reply is not permission to retry or compensate.

The approved executor refuses changed category overwrites (including
compensation) because synced children can change as an immediate side effect.
For those changes, an administrator must arrange an isolated maintenance
window, disable Kuro execution, pause other writers, take a fresh inventory
of the category and every child, and explicitly review synchronized,
unsynchronized, unknown, and protected children. If other writers cannot be
excluded or private visibility cannot be preserved, do not proceed. Any
separately authorized administrator change requires fresh read-back of the
category and children, followed by a new preview and plan. Do not retry the
old plan or bypass the automatic rejection.

Stateful fake tests are local evidence of Kuro's request and receipt
behavior, not live Discord or production verification.

The V1 command still exits nonzero for B2, B4, and B5. B3 passed independent
isolated backup and CLI restore verification; its tests remain mandatory.
For B1, the mandatory
execution-safety suite kills a real executor process with a fake gateway at
five boundaries and verifies post-death takeover, review hold retention,
and original-plan rejection even after acknowledgement. A paused owner
cannot be displaced. This is single-host, local-filesystem evidence, not
a power-loss or production deployment claim.

Before upgrading or rolling back, stop and exclude every old writer and keep
execution disabled. Old binaries do not honor the SQLite locks. Use one
private local data directory and do not replace, copy over, unlink, or rename
the live SQLite sidecars. Legacy lock artifacts or unclassified journal
ownership require offline reconciliation; never remove them based on PID or
age alone.

Authorized host operators with access to the private journal can use
`node scripts/review-governance-transaction.js recover <absolute-journal> <guild-id>`,
then `inspect` to retrieve unresolved checkpoints. Verify actual state using a
separately authorized read-only review. Only then run `acknowledge` with the
transaction ID, observed SHA-256, operator ID, and reconciliation reason.
Acknowledgement never sends Discord requests, never replays the original plan,
and does not remove any other holds. A subsequent plan requires fresh approval.

- npm's compatible lockfile refresh clears the previous critical and high
  findings. The remaining full-tree advisory, GHSA-g3hv-75wg-m249, concerns
  CPU/memory denial of service when minimatch processes pathological glob
  input. npm counts both minimatch and its dependent nodemon. The only
  repository nodemon entry is the developer watcher; production must install
  with `npm ci --omit=dev` and must not expose a watcher or untrusted glob
  input. Developer/CI usage should remain on trusted project configuration.
- Dashboard production startup requires an absolute `DASHBOARD_SESSION_DIR`
  outside served assets and a stable secret. Use a single API process with
  application-owned storage permissions. In-flight OAuth states are local to
  that process; review proxy handling and session retention before rollout.

This local candidate is **not yet ready for deployment review**. Local HTTP
tests now cover signed OAuth state, replay rejection, durable session reads
from a second app instance, cross-guild denial and revocation. This does not
verify the production proxy, provider or filesystem permissions. Governance
still lacks full permission postconditions, operator-reviewed recovery, safe
end-to-end execution and tested backup/restore. `npm run dashboard:build` passes on the
current local candidate. Once the remaining local gates pass, a fresh live read-only
inventory, current human decisions, backup verification, runtime smoke check,
and explicit execution authorization are still required. The live server is
never treated as equivalent to the fixture solely because local tests pass.
