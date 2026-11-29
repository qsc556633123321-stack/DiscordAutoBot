# Kuro V1.0 Bot-Only Cutover Preparation

**Historical procedure. Do not run these launch or stop blocks.** The
[final startup and P2 safety procedure](KURO_V1_STARTUP_AND_P2_FINAL.md)
supersedes them. The original candidate may mutate on login; P3-P5 and
post-persistence rollback are not authorized by either document.

**Preparation only.** Candidate `afaa4da1b972c7c03c4b239be28a132bc4772b8a`;
live `45e0d4005131836862bb69a1340763e2983e9b80`. Gate A is still NO-GO;
Gate B is separate. No VPS or Discord action is authorized by this document.
Use the [production review](KURO_V1_PRODUCTION_DEPLOYMENT_REVIEW.md) for captured evidence.

**P1 PASS (operator-reported).** Detached candidate SHA verified;
`npm ci --omit=dev` added 206 packages and reported zero vulnerabilities;
in-memory `better-sqlite3` and tracked tree checks passed. Final marker:
`P1 staged only: afaa4da1b972c7c03c4b239be28a132bc4772b8a; Bot/API not started.`
Do not rerun P1. P2 is prepared but not authorized; P3 remains blocked.

## P2 handoff package

`git ls-tree` at `afaa4da` confirms neither deployment tool is in the
candidate. Local `kuro-v1-p2-ops-v1.0.0.tar.gz` SHA-256:
`8a096c9c85fbe0986621215a6b14fd5a95be2f103b7d74b31a22dbed295b7951`.
The bundle contains a version marker, both tools, the validator from the
pinned candidate commit at its expected relative module path, and
`SHA256SUMS`. Its extracted bytes were checked locally. Transfer via the
existing approved SSH/SFTP method into a new private location, verify the
archive hash obtained independently from this record before unpacking, then
verify every bundled file and the version marker. Never install the tools in
the staged release or transfer production state to this workspace.

## Ownership and launch

| Owner | Evidence and treatment |
| --- | --- |
| Current `discord-bot`, PM2 root fork | Confirmed live writer. TempVoice, create-entry registry, Voice Hub, LFG and other Bot state use the two shared roots. Stop this app only in the approved window. |
| Candidate `discord-bot-kuro-v1` | Future writer only. Fork 1, fixed `/usr/bin/node` and SHA cwd/script; no watch or automatic restart. Do not start with the old app present or a writer unaccounted for. |
| Dashboard/API | Not in scope; live absence not proven by a missing PID. Sessions and Community Preview may write independently of Governance. No new API, proxy or Dashboard process. |
| Coolify, EventFlow, music Bot, schedulers/old writers | Eight inspected Docker containers showed no writable overlap at capture; the host samples do not prove no writer. Owner must exclude scheduled/external writers, alternate paths and respawn. Do not stop unrelated services. |

Live links resolve to `/opt/DiscordAutoBot/src/data` and
`/opt/DiscordAutoBot/src/legacy/data`, root-owned `0755` on ext4. Live release
`.env` is root-owned `0600`. Keep old code, credentials and state paths intact.
The [candidate definition](../../scripts/deployment/kuro-v1.ecosystem.config.cjs)
contains no credentials and explicitly sets all three write/execution flags
to the string `false`. Exact PM2 7.0.1 config parsing and environment merge
passed locally without starting a daemon: `env` overrides the launcher shell;
the candidate's default dotenv does not override existing process keys. Do
not use an alternate `--env`, a reused process name, `--update-env`, or another
preload. Run the future PM2 invocation from a clean shell without token or
preload variables; load the existing Bot token only from the verified private
release `.env`. Verify actual child flags by allowlist without dumping env.

**Startup hard stop:** No startup call was found to the Governance executor,
transaction recovery or command registration. But the existing `ClientReady`
calls registry repair, TempVoice cleanup, Voice Hub and LFG recovery and voice
activity initialization. These can write local JSON, send/edit/delete messages,
and may create channels or delete tracked temporary rooms. OFF flags do not
disable them. Review current target bindings and temp-room state against the
latest approved inventory immediately before a future launch. If structural or
other unapproved writes cannot be ruled out, **do not start this SHA**. Do not
delete state, change permissions, or disable features as an unapproved workaround.

The new isolated startup characterization tests load the unchanged candidate
modules with in-memory state and fake Discord transport. They reproduce:
TempVoice deleting stale closing rooms and scheduling deletion of empty active
rooms; Voice Hub creating a missing channel, sending a message and saving
state; and LFG recreating its channel, publishing a message and updating JSON.
Existing targets can still incur message edits/deletes, and live state is not
proven safe. Proposed repair for a separately approved candidate change:
gate all `ClientReady` recovery entrypoints and deferred timers **before any
state reader or side-effecting call**, default OFF for the approved cutover,
and separately preserve/test post-ready authorized event behavior. The new
candidate must fail closed on absent, false, or malformed flags, observe zero
JSON writes/Discord mutations/timers in disabled startup against these fixtures,
and preserve intentional recovery under explicit opt-in. Keep the existing
tests as characterization; add new entrypoint and no-network startup regression
tests, retest governance defaults and impacted voice/LFG/registry behavior,
pin a **new** SHA and re-stage that SHA separately. No source repair or P3
authorization is implied by this P2 preparation.

## P1: Candidate staging, no Bot start

After VPS staging writes are separately authorized, create a new detached
SHA directory under `/opt/DiscordAutoBot-releases`. Never `pull`, `reset`, or
`clean` the active checkout. Install from the pinned lock with
`npm ci --omit=dev` and a clean environment (no live `.env`/NPM credentials),
probe `better-sqlite3` using `:memory:`, and verify exact SHA plus clean tracked
files. Do not link live roots, start anything, or register commands. Reserve
build capacity separately and stop on conflicts, a pre-existing directory, ABI
failure or constrained host resources. On failure leave the stage inert for
investigation; live app/state are untouched and no service rollback is needed.
Operations tools and this definition are separate artifacts; the pinned Git
SHA does not include these new preparation files. Transfer only after approval,
into an operations directory outside the release; verify their independent hashes.

```bash
bash <<'P1'
set -euo pipefail
umask 077
SHA=afaa4da1b972c7c03c4b239be28a132bc4772b8a
ROOT=/opt/DiscordAutoBot-releases
NEXT="$ROOT/$SHA"
test -d "$ROOT" && test ! -L "$ROOT"
test ! -e "$NEXT" && test ! -L "$NEXT"
test "$(/usr/bin/node --version)" = v22.22.2
test -x /usr/bin/npm
git clone --no-checkout -- https://github.com/qsc556633123321-stack/DiscordAutoBot.git "$NEXT"
git -C "$NEXT" checkout --detach "$SHA"
test "$(git -C "$NEXT" rev-parse HEAD)" = "$SHA"
cd "$NEXT"
test ! -e .env && test ! -L .env
test ! -L src/data && test ! -L src/legacy/data
mkdir -m 700 .stage-home
env -i PATH=/usr/bin:/bin HOME="$NEXT/.stage-home" /usr/bin/npm ci --omit=dev --no-fund
env -i PATH=/usr/bin:/bin HOME="$NEXT/.stage-home" /usr/bin/node -e '
  const DB=require("better-sqlite3"), db=new DB(":memory:");
  try { if(db.prepare("select 1 as ok").get().ok!==1) process.exitCode=1; }
  finally { db.close(); }
'
git diff --quiet HEAD --
test ! -e .env && test ! -L .env
printf 'P1 staged only: %s; Bot/API not started.\n' "$SHA"
P1
```

## P2: Maintenance, backup and isolated restore

Obtain a named operator, exact old PM2 launch definition (keep a protected
copy outside Git), candidate definition and flags, verified spare space, and
permission bounded to affected writers. Fence independent restart/resurrect,
cron/deployment triggers and alternate writers through P5 or R1. If fencing
would touch unrelated services, stop and revise the plan; never stop a whole
PM2 daemon, Coolify, Docker or the host to perform this cutover.

In the approved window only, `pm2 stop discord-bot` as the verified PM2 user,
then verify the old PID is gone and cannot respawn, no other token holder or
writer exists. Neither a stopped status nor an empty `lsof` sample is proof
by itself. Do not start the candidate yet. Create an approved owner-only backup
parent outside live roots and the release. Prepare a private JSON launch record
with **only** `name`, `cwd`, `script`, `interpreter`, `exec_mode: "fork"`,
`instances: 1`, `user`, `autorestart` (boolean), and `persistence`
(`"confirmed-enabled"`/`"confirmed-disabled"`) from reviewed evidence. This
record is not the secret-bearing PM2 dump or a full restart definition.

```bash
# Only after writer exclusion is verified and maintenance is authorized.
LIVE=/opt/DiscordAutoBot-releases/45e0d4005131836862bb69a1340763e2983e9b80
OPS=/absolute/reviewed/ops-checkout
TOOL="$OPS/scripts/deployment/kuro-v1-state-backup.cjs"
node "$TOOL" capture "$LIVE" 45e0d4005131836862bb69a1340763e2983e9b80 \
  /opt/DiscordAutoBot/src/data /opt/DiscordAutoBot/src/legacy/data \
  /absolute/private/confirmed-pm2-launch.json /absolute/private/backup-parent --writers-stopped
# Record the returned manifest SHA in the protected change record, independently of the folder.
node "$TOOL" verify /absolute/private/backup-parent/kuro-v1-backup-REPORTED MANIFEST_SHA256
node "$TOOL" drill /absolute/private/backup-parent/kuro-v1-backup-REPORTED MANIFEST_SHA256
```

The helper copies both complete directory trees, `.env`, exact live SHA and
allowlisted launch metadata, plus Governance JSON if present. Secret config
and state stay in private files; no live restore mode exists. It checks hashes
and directory contents, candidate Governance document validators and JSON root
compatibility, not every legacy business record. It rejects symlinks within a
tree, SQLite/lock artifacts, unknown Journal states and pending transactions;
it also refuses unrecognized TempVoice nesting or tracked release changes outside
the shared data paths. It does not open SQLite or clear locks. If rejected, leave all evidence intact,
do not use a partial output folder, and get a separately reviewed procedure.
Validate an isolated drill from the verified bytes. Review existing startup
state (including TempVoice, Voice Hub, LFG and alternate bindings); no live
startup simulation through Discord. **Success:** quiescent verified backup and
drill, mutually exclusive start plan, compatible data, startup write audit and
reviewed rollback. **Stop:** any missing proof. **Rollback:** if abort before
candidate start, consider old startup only under R1 and approved scope.

## P3: Switch exactly one Bot

Only with separate deployment approval and all P2 holds cleared. In the *new*
release only, move the checkout's data defaults aside (do not delete them),
link `src/data` and `src/legacy/data` to the exact two known shared roots, and
install a private copy of the verified release `.env` to a previously absent
path. Recheck link resolution, root ownership, flags and no active old Bot.
Use the reviewed PM2 ecosystem definition and only `discord-bot-kuro-v1`, with
the existing verified PM2 home. No Dashboard. **Success:** one new PID with
verified cwd, SHA and effective OFF flags, no old writer. **Stop/R1:** candidate
fails to start, unexpected respawn, flag mismatch, or an unapproved side effect.

## P4: Smoke and data integrity

Verify ready, steady PID, no token/permissions errors, no unexpected startup
routine writes, links unchanged, no empty-template files replacing live JSON,
and Gate B still OFF. Compare private backup hashes with current state only to
classify expected vs unexpected changes, not to restore automatically. Check
existing TempVoice/Ticket health passively; active probes that create rooms,
tickets or messages need explicit authorization or an isolated Guild. Check
unrelated workloads and listeners remain unchanged. **Stop/R1:** unknown
write, data/visibility loss, repeat errors, parallel Bot, or service impact.

## P5: Acceptance and PM2 persistence

Only after P4 and operator acceptance, review the entire process list of the
target PM2 daemon and keep the old release and protected launch definition.
PM2 7.0.1's dump includes non-module registrations, including a stopped entry;
do not `pm2 save` with both Bot entries registered. After approval remove only
the old PM2 registration (not its files) once rollback recreation is verified,
and save only with the intended single Bot and unchanged unrelated app entries.
Check the saved names offline without displaying env, and secure dump permissions.
No `pm2 startup`, daemon-wide restart, `resurrect` or VPS reboot here. Keep the
candidate's `autorestart: false`; a future automatic restart policy is separate.
**Stop/R1:** persistence would change unrelated apps or leave two Bot entries.

## R1: Restore the app, not older data

Stop only candidate-owned writers; verify their exit and fence respawn. Keep
the current data links, both releases, lock artifacts and latest Journal intact.
Review whether the old code can consume current state and whether its own
startup writes are acceptable. If yes, start only the old approved definition
under the same verified PM2 identity and scope, then perform P4 checks. If not,
keep affected writers stopped and escalate. Do not resurrect a full dump, alter
unrelated processes, overwrite JSON, or replace a newer journal with backup bytes.
Discord deletions or external mutations are not undone by restoring the app.

## Verification boundary

Local: PM2 config merge (no daemon), dotenv precedence, backup/hash/drill with
isolated fixtures, lock/tamper/overlap/attestation negative tests. VPS target
ABI, candidate launch rules, actual writer fence, startup bindings/risks,
fresh backup/drill, one-Bot switch, production smoke and persistence remain
separate approved checks. No production access or data was used in these tests.
