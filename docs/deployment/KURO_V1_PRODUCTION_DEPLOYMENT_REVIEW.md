# Kuro AI V1.0 Production Deployment Review

**2026-11-29 (Asia/Taipei) | NO-GO | `KURO_AI_V1_DEPLOYMENT_REVIEW_BLOCKED`**

Release candidate: `afaa4da1b972c7c03c4b239be28a132bc4772b8a`. Operator-reported
production: `45e0d4005131836862bb69a1340763e2983e9b80`. GitHub
`refs/heads/main`, local `origin/main`, and local HEAD all matched that SHA.
The working tree was clean before the documentation-only review. The
[local acceptance report](../release/MAJOR_RELEASE_FINAL_REVIEW.md) records
B1-B5 PASS and Major Release Gate exit 0. This review verified that record;
it did not rerun the local gate or establish live operational equivalence.

## Evidence and decision

**Local operations package:** `KURO_AI_V1_DEPLOYMENT_PREPARATION_READY`.
See the [final startup safety and P2 procedure](KURO_V1_STARTUP_AND_P2_FINAL.md)
for the replacement candidate and the maintenance holds. The original
[Bot-only cutover package](KURO_V1_BOT_ONLY_CUTOVER.md) is historical; do not
run its launch or stop blocks.
Preparation does not pass Gate A. The package documents existing Bot startup
side effects, which must be cleared before any approved candidate start.

**P1 PASS (operator evidence):** pinned SHA, production-only lockfile install
(206 packages added, zero audit findings), native in-memory SQLite probe,
and clean tracked files. Bot/API not started. P2 is prepared, not approved.
Isolated tests reproduced channel creates/deletes via legacy startup at this
SHA. P3 remains blocked; a runtime change requires a new candidate SHA.

**Gate A (Bot-only deployment safety): NO-GO. Gate B (live Guild governance):
independently blocked.** Gate A does not require approving or resolving the
structural plan from Gate B. Both governance flags must remain off for the
candidate launch, and Dashboard/API is outside the proposed Bot-only cutover.
The candidate gate returns before plan loading or transaction locking with
execution disabled; the Bot startup path does not dispatch governance execution
or recovery. Dashboard governance write routes also check the write flags, but
Session and Community Preview snapshot writes are separate; do not start the
Dashboard or route traffic to it as part of this scope. A future Gate A pass
would only allow submission for deployment approval, not a cutover or Gate B.

### Gate A follow-up, 2026-11-29 02:40 UTC

The third transcript interleaves echoed shell input with output on some lines.
This reconciliation uses the complete output records and scoped summaries;
comments, command text, and variables left blank are not evidence. No new
server or Discord commands were run by this review.

| Check | Evidence | Disposition |
| --- | --- | --- |
| A1 PM2 launch | `discord-bot`, PID 1092, uid 0, PM2 id 0 and instance 0, fork mode; `src/index.js` in the verified live release cwd; `/usr/bin/node`. | Captured current process confirmed. Supervisor restart/restore ownership and the candidate launch definition still require operator confirmation. |
| A1 flags | None of the three keys appeared in the sampled initial process environment; each fell back to `dotenv: unset`. No sampled `NODE_OPTIONS` or `DOTENV_CONFIG_PATH` hint. API PID and both candidate config files were not supplied. | Current observed sources identified; not proof of the effective future environment. Record explicit OFF settings and precedence in the reviewed launch definition. |
| A2 Journal/SQLite | Both known data roots returned `artifacts: []` and `missing` for the plans, decisions, and transaction JSONs. | Both default paths checked; not proof of globally absent state or a free lock. Confirm alternate paths and preserve any current journal discovered. Do not open/clear SQLite or initialize missing data in review. |
| A3/A4 other writers | Eight running containers: zero overlapping and zero unresolved read-write source paths for the two known roots. Both open-file samples blank. Host process, listener, 17 system timers, and cron filename metadata captured. | No direct mount overlap or open file observed in these samples. Need accountable confirmation of process/container ownership, scheduled/external writers, and how restart is suppressed during cutover. No API PID is not proof of no API. |
| A5 backup/rollback | `Backup filesystem: not verified`; `Existing backup: not verified`. | Hard stop. Need a verified protected backup, isolated restore evidence, rollback launch/state compatibility and a final quiescent backup validation before any switch. |

Do not rerun A1-A5 merely to reproduce prior results. Return one operator
worksheet covering (1) reviewed Bot-only candidate launch, flag precedence and
old-PM2 restart control; (2) owning processes, any other writers/paths, and
the named writer-freeze owner while leaving Coolify/EventFlow/music Bot alone;
and (3) approved backup location/capacity, protected backup scope, independent
integrity and restore evidence, and compatible rollback launch with the latest
state preserved. If no such backup or restore evidence exists, report that fact;
this read-only review does not authorize creating a production backup or restore.

**Gate B evidence is unchanged:** 78 reviews (including 12 delete candidates),
two ordering drift groups, TempVoice/Ticket and system binding review, role and
ACL gaps, and no approved executable plan. These are not Gate A blockers while
governance is provably disabled. Governance execution, destructive confirmation,
and any live structural change still require a separate decision.

### Earlier capture

| Area | Current production evidence | Required to clear |
| --- | --- | --- |
| Vultr host and capacity | Operator reports Ubuntu 24.04.4 LTS, Node v22.22.2, 3.8 GiB RAM (2.5 GiB available), and 49 GB disk available. | CPU/peak headroom, npm/native target, free bytes and inodes on each actual release/state/backup mount. The point-in-time summary is not a co-residency or build budget. |
| Processes and ingress | Operator reports `discord-bot` online in PM2 with 0 restarts, and Coolify 4.7.9. | Actual Bot PID/cwd/user/instance count and script, Dashboard presence, Coolify/EventFlow/music Bot isolation, proxy routers and listener conflicts. |
| State, writer and recovery | Operator reports data directories are symlinked and `.env` is mode `0600`. | Exact targets/mounts, format and counts, journal/lock evidence, all writers (including scheduled/legacy writers), backup location and rollback compatibility. Do not infer an empty journal. |
| Live Discord Guild | Parsed complete captured REST object (attachment 1 lines 252-7590): 133 resources, 33 roles, 958 overwrites, three non-null system IDs. | Confirm Guild owner principal ID, TempVoice storage/linked IDs, and any Ticket bindings not covered by the captured topic marker. No need to repeat the inventory. |
| Full-Guild diff | Ran candidate model in memory with conservative protection. Compilation `BLOCKED`, zero operations; see below. | Resolve human review, protection, and principal differences before any governance change, separately from code deployment. |

The August server audit and cutover are historical. Current summary values
above are operator-reported; they are not a substitute for the full transcript.
This review did not log in or run any production commands. No deployment,
backup creation, restore, flag change, or second Gateway connection occurred.

**Evidence handoff:** Both transcripts were received and read. Attachment 1
contains the live SSH terminal and complete exported JSON. Attachment 2 lines
1-85 repeat the same host/data observations; its explanatory text and command
template are not new evidence. The malformed-looking line before the opening
JSON brace in attachment 1 is outside the parsed JSON. Neither raw transcript
is copied into the repository. Do not repeat successful checks.

## Observed host, state and writer boundary

- At capture (2026-11-29 02:17 UTC), Ubuntu 24.04.4 x86_64 reported load 0.23,
  RAM 3.8 GiB with 2.5 GiB available, 5.3 GiB swap with 268 KiB used, and
  49 G available on `/` (75 G size). PM2 reported one `discord-bot` fork,
  PID 1092, running as root, 0 restarts, 103.5 MB at that sample. `/proc`
  resolves its cwd to `/opt/DiscordAutoBot-releases/45e0d4005131836862bb69a1340763e2983e9b80`
  and executable to `/usr/bin/node` (`v22.22.2`). Git HEAD matched the cwd SHA.
  The login banner reports restart required; do not reboot as part of this work.
- Coolify 4.7.9 and Traefik 3.7 were running; published ports observed include
  80, 443 TCP/UDP, 8080, 8000, and 6001-6002. Two further web containers were
  observed; no evidence identifies their roles or mounts. PM2 output does not
  prove that Dashboard, EventFlow, or a music Bot is absent elsewhere.
- Resolved data links are `/opt/DiscordAutoBot/src/data` and
  `/opt/DiscordAutoBot/src/legacy/data` on `/` ext4, each `0755 root:root`.
  Release `.env` was a regular file `0600 root:root`. All **22/22** tracked
  JSON paths shown as deleted by Git were observed as regular files through
  the live link. Existence does not prove their content or compatibility.
- The scoped state listing showed `onboarding-flows.json` and no matching
  `server-governance-*` entry. All three expected Governance documents
  reported `missing` at that path. No SQLite/legacy Governance lock artifact
  was visible in that listing. These are path-scoped absence observations,
  not proof of empty history, lock availability, missing alternate state,
  or writer exclusion. All three effective flag checks printed `unverified`.
  No other writers were confirmed or excluded by the captured PM2 list.

## Full-Guild offline findings

The export contains **25 categories, 93 text channels, 14 voice channels,
and one type-20 resource**, with unique resource IDs and no exported missing
parent references. Threads are not included. The 107 parented channels include
59 whose exact overwrite sets equal their category's; that comparison is not
proof of independent synchronization metadata. Of 958 overwrites, 826 are
role and 132 member overwrites; no member identifiers are reproduced here.

The Bot is Administrator and not Guild owner. Its highest, managed role
`1505512710622937171` is at position 15. Five roles are above it at positions
16-20 (including live roles named `站長` and `管理員`), so Administrator does
not imply it can manage those roles or edit managed integration roles. Ten game
roles resolve by exact name and are below it. The candidate's exact-name
administrator resolver selects only the Bot's Administrator role in this
export; plain `管理員` is not canonical `🛡 管理員`. The export lacks the Guild
owner user ID; no synthetic owner or inferred member mapping was inserted.
As a separate effective `ViewChannel` check over all 133 exported resources,
synthetic role audiences (no member overwrite) see 12 via `@everyone`, 12
via configured Guest, 44 via Member, 94 via Member + Game, and 128 via MOD.
These counts are not assertions about individual users, send/connect, or threads.

Explicitly preserved for the comparison: rules `1505574967864066098`, public
updates `1505574969088807075`, safety alerts `1505554609752506378`, Ticket topic
match `1537272797313896529`, and unsupported type-20 `1569592935660392453`.
AFK/system fields were null. TempVoice reported `guild-record-not-found` in
the checked legacy location, not a verified empty room set. Other cases and
attached resources remain unverified; no destructive action is authorized.

The candidate preview and compiler consumed the actual inventory in memory,
with no saved approval supplied. Counts are proposals or review findings, not a
deployable plan. `CREATE` for rules/announcements collides with existing
protected system semantics, so those two are reconciliation holds, not advice
to create duplicates.

| Area | Inventory | Model findings |
| --- | ---: | --- |
| Entry | 6 | 6 keep; 2 nominal creates held against the protected rules/public-updates bindings |
| Lobby | 6 | 2 keep; 4 review |
| Game center | 6 | 4 keep; 2 review |
| Interest | 7 | 1 keep; 4 nominal creates; 6 review |
| Support | 5 | 3 keep; 2 review; observed case protected |
| Admin | 6 | 3 keep; 3 nominal creates; 3 review |
| Ten game areas | 50 | 32 keep; 3 rename and 3 profile-change signals (TFT, Overwatch 2, CS2); 3 review; 12 review-delete candidates |
| Unmapped categories and children | 46 | 46 review; includes an existing archive category with 25 children, none approved for deletion |
| Root non-category | 1 | Protected unsupported type-20 |

Total: 52 KEEP (5 protected), 9 nominal CREATE, 0 MOVE, 3 RENAME, 3 profile
changes, 66 REVIEW and 12 REVIEW_DELETE; no safe delete or conflict action.
There are 78 undecided reviews and 17 operation-level missing-principal
blockers. Separate raw-position comparison found two order drift groups:
top-level managed categories and the entry text group (Guide vs Roles).
Both fit current untouched sibling slots in the projection, but no ordering
operation is approved. The exact ACL comparison independently found a known
overwrite difference for all 47 matched managed resources checked (16 categories
and 31 channels); only 6 had fully resolvable policy principals. The preview's
three profile signals do not measure exact ACL equality. Category ACL changes
require manual review of synchronized/unsynchronized children and private access.
Do not create any archive or schedule changes against the existing archive.

## Runtime and writer compatibility between the two SHAs

- The production SHA is a Git ancestor of the candidate. `src/index.js`,
  `src/events`, `src/systems`, and `src/legacy` have no tracked diff. This
  preserves the Bot entrypoint and existing TempVoice/Ticket runtime source;
  it does not establish package, script registration, or live state equivalence.
  The candidate adds Discord route/interaction capabilities, an API REST-only
  transport and encrypted local session storage. Build and test the native
  `better-sqlite3` binding in isolation with the target Node/OS/architecture.
- Both commits contain the same tracked `src/data` tree
  (`eeade0caec39e3e4f56f2a7281cee02a50b9b615`); neither tracks `src/legacy/data`
  as a tree. Git deletions below a reported directory symlink are consistent
  with its representation, not proof of deletion or health. Resolve both links
  and verify the live targets. Never restore tracked defaults over live data.
- The legacy general JSON writer still writes via a temporary file plus rename;
  do not assume a common inter-process lock for this state. The candidate adds
  fail-closed strict reads, Governance decision/plan writer locking, and a
  durable journal with SQLite `sqlite-v1` coordination. Root document schema
  `1` is distinct from immutable plan schema `4`; retain historical plans and
  never replay them. The old SHA does not contain these Governance stores.
  An actual directory can contain files newer than the running Git SHA, so
  inspect it instead of inferring absence from source history.
- Writer inventory to reconcile: PM2 Bot(s), prior release processes, Dashboard
  API (login writes sessions; Community Preview can persist snapshots even with
  Discord writes off), governance commands/scripts, schedulers/backup workers,
  and containers with read-write mounts of the state roots. Coolify, EventFlow,
  and music Bot must not be stopped to test this assumption. If an unrelated
  service shares the path or a writer cannot be excluded, the cutover is blocked.

## Resource and permission evidence required for the comparison

- Both SHAs' TempVoice runtime reads `src/legacy/data/temp-voice.json` as
  `{[guildId]: {[voiceChannelId]: record}}`. Missing `status` defaults to
  `active` for a found room record; the record can also reference linked text,
  control, and activity channels. Protect confirmed active/closing rooms and
  assess referenced channel IDs before modifying their parent, order, or ACL.
  Separate registered create-entry voice channels from ephemeral rooms. A flat,
  unsupported, unreadable or missing record is **unresolved**, not an empty set.
- On both SHAs the legacy Ticket runtime tags live case channels with
  `Ticket owner: <id>` in the topic. Compare case channel IDs to confirmed
  bindings and system IDs. Preserve case resources and distinguish the stable
  launcher/support layout from individual runtime cases. Do not export the
  topic body or ticket owner's ID from that marker.
- For the local input, explicitly mark system, Ticket, and TempVoice by verified
  ID before canonical name matching. The candidate's generic identity policy
  preserves explicitly protected rows but does not establish live TempVoice
  ownership by itself. Flag all ambiguous or incomplete resources for human
  review, never for automatic deletion. Use raw role positions/IDs (not array
  order), check actor/Bot top-role hierarchy separately from permission bits,
  and evaluate `@everyone`, role aggregation, member overwrites, and category
  inheritance. An Administrator assertion is not evidence of the other
  audiences' access or a license to edit higher/managed roles.

## Read-only evidence collection

If no authorized connection is available to Codex, use the
[manual VPS evidence commands](KURO_V1_MANUAL_READ_ONLY_EVIDENCE.md). This
workspace's follow-up check found no configured OpenSSH host alias or accessible
SSH agent. No recorded target was treated as authorization to try a new login.

Use the operator's approved host alias/session with strict host verification.
Do not guess hosts or credentials. Verify service ownership before inspecting
paths, and do not share raw command lines, environment dumps, proxy secrets,
session payloads, logs, or journal bodies.

1. Record `lsb_release -ds` (or `/etc/os-release`), `uname -m`, `nproc`,
   `uptime`, `free -m`, `df -hP`, `df -iP`, and Node/npm versions. Compare
   interactive binaries with the running Node executable from `/proc/<pid>/exe`.
2. Use `ps -eo pid,ppid,user,comm`, `readlink` on `/proc/<pid>/cwd` and `exe`,
   and `ss -lntup`. Obtain PM2 name, online/instances and script path from
   the operator's **already-running** supervisor monitor; do not invoke a PM2
   CLI that can bootstrap a daemon. If Docker is already active and visible
   to the account, use `docker ps --format '{{.Names}} {{.Image}} {{.Ports}}'`;
   inspect only the scoped proxy routing metadata needed to map HTTPS, API and
   OAuth. Do not dump Docker inspect output. Record the Bot SHA with
   `git -C <resolved-running-release> rev-parse HEAD`; keep music Bot and
   unrelated service identities separate from the single production Bot check.
3. Resolve live paths and symlinks; use `stat`/`findmnt` for type, filesystem,
   ownership and mode. Inventory live `src/data`, `src/legacy/data`, any
   configured state roots, and Dashboard session storage. Check config key
   presence/compatibility only, never values of secrets. For governance JSON,
   report presence, root schema and aggregate plan schema/status and journal
   status counts without dumping records. Inventory SQLite/legacy lock markers
   and sidecars by metadata only. Do not open a live SQLite lock DB, take a lock,
   run recovery or interpret a lock file's age/absence as proof of quiescence.
4. With the existing authorized Bot identity, use only Discord REST `GET`
   for the Guild, its channel list, roles and Bot membership/profile. Retain
   string Snowflakes, raw channel positions, parents, types, and overwrite
   principal/type/allow/deny; record the Guild system channel IDs. Verify
   effective Bot permissions and channel visibility, not just one role bit.
   Resolve Ticket and TempVoice IDs from existing scoped runtime metadata;
   do not infer they are disposable from names. Missing visibility or binding
   evidence is an unresolved item, not evidence of absence. Use approved
   in-memory inputs; do not pollute the repository with live inventories.

**Do not use the Dashboard Community Preview endpoint for this audit.** Its
[application use case](../../src/application/community/createCommunityReconciliationPreviewUseCase.js)
calls `saveSnapshot`. OAuth login can also create sessions.
Do not call production compile, verify (which records audit), decide, execute,
or recovery routes during this review. Direct read-only REST and pure local
functions are the audit path.

## Pure full-Guild comparison

Normalize the fresh inventory with the candidate's identity rules, not names
alone. Feed it, existing approved decisions as read-only input where available,
and the candidate desired state into `buildFullGuildGovernancePreview` and the
pure `compileApprovedGovernancePlan` function in memory. Do not invoke a feature
that saves the result. Review parent/type-scoped order using raw positions and
ID tie breaks. Compare exact overwrite principals and permission bits; include
effective access and inherited/unsynced children for category changes.

Report each keep/create/rename/move/reorder/permission/delete candidate,
unknown and protected item with identity, evidence, risk, and required review.
Separate unsupported or manual category changes, ambiguous ordering/identity,
stale approvals, and incomplete inventory. Protect system channels, Ticket and
TempVoice, do not add an archive, and never substitute the old 24-operation
fixture for current production data. The current results are recorded above;
unverified runtime bindings remain holds.

## Proposed SOP (not authorized or executed)

1. **Freeze scope and size the release.** Record the old live SHA and a
   compatible rollback SHA; inventory all writers/units/timers. Validate CPU
   and RAM headroom against peak usage of Bot, music Bot, Docker/Coolify and
   proxy, plus staged build and Dashboard peak. Size staging and backup using
   measured release/dependency/build sizes, live state, rollback copy and log
   headroom; verify free bytes and inodes. Local Gate performance is not host
   capacity evidence. Stop if the measured budget has no safe margin.
2. **Stage beside the live Bot.** Use a new SHA-named release directory under
   an approved root, independent of the running code. Use the pinned tested
   Node/npm combination, compatible with Next and native `better-sqlite3`;
   check build and native binding on the target OS. Build in isolation with
   no live credentials or writers; production runtime install is
   `npm ci --omit=dev`. Publish the built artifact from that SHA. Do not pull
   over the existing release or start the candidate with production credentials
   as a staging test.
3. **Quiesce and back up in the approved window.** Stop only DiscordAutoBot's
   old Bot/API and any other writers of its shared state. Prevent supervisor
   restarts during the window; do not touch music Bot, Coolify, or unrelated
   sites. Link only verified persistent paths. Keep `.env` and encrypted
   sessions in restricted storage; do not replace them with repository defaults.
   With writers excluded, verify a consistent private backup of current JSON,
   configuration and application state and follow the
   [governance backup runbook](KURO_GOVERNANCE_BACKUP_RUNBOOK.md). Preserve live
   journal and review holds; do not copy, replace, or clear SQLite lock sidecars.
   Treat unknown schema or writer compatibility as a hard stop. Plan schema
   v4 supersedes earlier plans for execution; preserve history without replay.
4. **Cut over exactly one Bot.** Verify the old PID is gone and cannot respawn
   before switching its PM2 app to one candidate instance with the confirmed cwd
   and data links. Verify new PID/SHA and startup from redacted evidence before
   recording supervisor persistence. Keep `SERVER_GOVERNANCE_EXECUTION_ENABLED`
   and `DASHBOARD_WRITE_ENABLED` unset/false; do not register slash commands
   or issue governance mutations as part of the cutover.
5. **Introduce Dashboard/API only in approved scope.** Use its REST-only
   topology and a separate process, with authenticated HTTPS ingress restricted
   to the agreed domain and no unprotected direct backend listener. Verify a
   non-conflicting port/router with Traefik/Coolify owners and preserve unrelated
   routes. Confirm `DASHBOARD_WEB_URL`, `DASHBOARD_API_URL`, exact `DISCORD_REDIRECT_URI`,
   and key presence for `CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `DISCORD_TOKEN` and a
   strong `SESSION_SECRET`. Use an absolute private persistent `DASHBOARD_SESSION_DIR`;
   verify file ownership, TLS, cookies and OAuth routing in isolation. No Supabase
   migration; an unavailable database must not be presented as ready. Explicitly
   approve any later production session/snapshot persistence before enabling
   routes that write those records.
6. **Smoke and rollback.** Initially check PID/SHA, one Gateway connection,
   redacted error/health signals, CPU/RAM/disk, proxy TLS, and read-only access
   controls. Exercise OAuth lifecycle, temp-room/ticket creation and other
   writing smoke cases only in an isolated Guild or a separately approved
   operational exercise. On failure remove only the new Dashboard route/process,
   stop the new Bot/writers, preserve current state and restart only a proven
   compatible prior writer. If compatibility cannot be proven, keep affected
   writers stopped and escalate. Never restore an older transaction journal,
   silently discard a review hold, or claim rollback reverses Discord deletes.

## Operator confirmations needed

Do not repeat the captured REST inventory, file-existence checks, uptime, or
host/PID evidence. Return only the unresolved items as one batch using the
[post-capture commands](KURO_V1_MANUAL_READ_ONLY_EVIDENCE.md#5-收到附件後只補缺項):

1. PM2 launch script and writer overlap: actual Dashboard/EventFlow/music Bot
   association and data mounts, scheduler ownership, ingress/listeners, and
   explicit writer-freeze owner. Sampling alone does not prove exclusion.
2. Effective flag settings for the intended Bot/API launch, alternate state
   paths if any, backup/release filesystem headroom and rollback compatibility.
   Existing path-scoped missing Journal/sidecar evidence need not be repeated.
3. For governance only: TempVoice format/IDs from both known roots, other
   confirmed Ticket bindings if any, owner principal ID and role mapping for
   the noncanonical administrator name. These do not authorize structural work;
   code-only deployment must leave governance OFF.

For the eventual maintenance window, prefill a reviewed operator worksheet:
old PM2 name, cwd, script, interpreter, account and launch config; candidate
SHA and **new** PM2 name/release path; data roots and backup paths; unrelated
processes to leave running; rollback operator and acceptance criteria. Keep the
old release and PM2 entry intact. Only after stopping all verified state writers
and proving the old Bot cannot respawn, stage the backed-up governance bundle
using `node scripts/manage-governance-backup.js create <new-bundle> <state-root> --writers-stopped`
and `node scripts/manage-governance-backup.js verify <new-bundle>` in the compatible
checkout. Verify the protected full-state backup separately. Start only the
candidate app using the reviewed PM2 launch config and verified `cwd`, inspect
its PID/SHA and read-only smoke gates, then decide whether to persist its process
configuration. On failure stop only candidate-owned writers, retain all current
state, and start the unchanged old PM2 entry only after confirming current-data
compatibility and exactly one Bot; otherwise keep affected writers stopped.
Do not run any of those maintenance operations in this review.

The candidate remains locally ready for **review**, not ready for deployment
approval until the live evidence gaps are resolved. Stop here; a future
approval is separate from this read-only review.
