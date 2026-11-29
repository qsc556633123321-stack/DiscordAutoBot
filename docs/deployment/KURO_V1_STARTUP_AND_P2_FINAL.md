# Kuro V1 Startup Safety and Final P2 Procedure

**Gate A NO-GO pending the replacement's P1 and a separately authorized P2.**
The staged `afaa4da1b972c7c03c4b239be28a132bc4772b8a` remains untouched and
must not start. No VPS, Discord or production state operation was performed in
this review. Dashboard/API and all Guild governance remain out of scope.

## Startup audit

| Path | Exposure and treatment |
| --- | --- |
| Registry / TempVoice | `ClientReady` repaired and rewrote the registry, then cleaned existing rooms. Stale closing rooms can be deleted immediately, and empty active rooms can be scheduled for deletion. Cleanup can touch control panels, LFG and logging. |
| Voice Hub / LFG | Startup restores can create missing text channels, send/edit/delete messages and write JSON. A read in these legacy modules may create the default file. |
| Voice activity | Startup seeded sessions from the initial cache and installed interval/shutdown flushes. With startup recovery off, genuine post-ready changes still persist lazily when they first dirty the statistics. |
| Ticket | No startup restore found. Existing commands/panels can create private channels with overwrites and close/delete them; these are business events, not startup recovery. |
| Other business events | Member joins/role sync, voice transitions, message automation and channel deletion may mutate Discord and state. discord.js can deliver queued events after Ready. The observation launch blocks both current and legacy business-event dispatch, including interaction/panel entrypoints, after Ready as well. |
| Governance | No automatic execution or journal recovery is wired at startup. Both Governance flags must remain off and Dashboard writes off. Discord review writes, plan compile, audit-writing verification and confirmation also now deny writes when Governance is off. |

`KURO_STARTUP_RECOVERY_ENABLED` requires exact `true`; absence, false and
malformed values skip the full recovery chain. `KURO_OBSERVATION_ONLY=true`
overrides even a recovery opt-in. Observation accepts Gateway login, Ready and
error handling, **not** normal Bot service. A separately approved scope change
would be required to enable ordinary business events. Normal mode still
dispatches business events after the first Ready; no events are replayed by
this code. An already occupied voice room is not seeded by disabled startup;
new eligible changes still record and flush. This is not a claim that the
old opt-in recovery is transactionally safe or approved for production.

## Existing evidence and escalation conditions

Retain P1 for the old candidate as historical proof; repeat only P1 for the new
SHA in a separate directory. Retain the existing verified tools at
`/root/kuro-v1-p2-ops-v1.0.0` for backup, and do not reuse their PM2 ecosystem
file: it points to the old candidate. The replacement includes a new
observation ecosystem generator. The backup helper and Governance validator
have not changed. Do not upload tools or rerun A1-A5 without a specific reason.

Old PID 1092, daemon PID 1080, root PM2 home `/root/.pm2`, and live SHA
`45e0d4005131836862bb69a1340763e2983e9b80` are evidence, not permanently valid
process identities. If PID/service identity changed, stop and identify only
what changed. The two shared roots are `/opt/DiscordAutoBot/src/data` and
`/opt/DiscordAutoBot/src/legacy/data`. `lsof`, mount inspection and cron/timers
showed no obvious extra writer, but are not exclusion. Name the responsible
operator and exclude alternate host processes, API, workers, schedulers and
remote deployment hooks. Do not stop unrelated Docker/Coolify/site processes.

`pm2 stop discord-bot` suppresses that app's normal restart policy but is not
a resurrection fence: `pm2-root.service` is enabled with Restart=on-failure
and can start PM2 from its saved lists. Both `dump.pm2` and `dump.pm2.bak` must
exclude this Bot before it stops. Block external Bot-specific deployment,
`restart`, `start`, `save` and other dump writers for the maintenance window.
If that exclusivity cannot be guaranteed at operator level, do not edit the
dumps or stop the Bot. Do not mask/stop/restart PM2 or systemd services, save the
whole daemon list to implement the fence, or reboot to test startup.

## P2 commands (only under separate maintenance authorization)

Use the existing root shell and vetted launch record. First confirm the exact
private old Bot restart definition can be recreated if a daemon restart loses
the stopped registration. The allowlisted launch JSON is not that full recipe.
Keep both old and newly staged code inert and ensure old startup writes are
acceptable under the approved R1 restore scope. Do not enter a downtime window
if R1 cannot safely put the old Bot back.

The replacement P1 block records the approved replacement SHA in
`/root/kuro-v1-p2-records/staged-observation-sha`; this is not a moving Git ref.
Before stopping, privately verify the current PM2 version and the unit's
`ExecStart`, drop-ins, `EnvironmentFile` and launcher settings resolve to the
two known dump paths. Do not print unit environment values. The helper rejects
different dump paths in the current daemon and invocation environments; it
cannot certify the next systemd start or exclude another root process. Require
exclusive control of all relevant PM2 administration and external launch paths,
and stop if the unit cannot be ruled out as an alternate resurrection route.
The fence copies the original
dumps privately (they may contain secrets), removes only the verified Bot entry,
and verifies untouched records and file permissions. An unexpected entry or any
partial failure is a hard stop. Leave old running; do not blindly copy a full
dump back or attempt to repair unknown locks. The helper prints each renamed
filename; on failure compare both live files privately to the recorded copies
before retrying. A nonzero exit is not evidence neither file changed.

```bash
bash <<'P2_FENCE_STOP'
set -euo pipefail
umask 077
export PM2_HOME=/root/.pm2
REC=/root/kuro-v1-p2-records
LIVE=/opt/DiscordAutoBot-releases/45e0d4005131836862bb69a1340763e2983e9b80
SHA=$(<"$REC/staged-observation-sha")
[[ "$SHA" =~ ^[a-f0-9]{40}$ && "$SHA" != afaa4da1b972c7c03c4b239be28a132bc4772b8a && "$SHA" != "${LIVE##*/}" ]]
NEXT="/opt/DiscordAutoBot-releases/$SHA"
test "$(git -C "$NEXT" rev-parse HEAD)" = "$SHA"
git -C "$NEXT" diff --quiet HEAD --
test ! -e "$NEXT/.env" && test ! -L "$NEXT/.env"
test "$(id -u)" = 0
test "$(systemctl show pm2-root.service -p MainPID --value)" = 1080
test "$(<"$PM2_HOME/pm2.pid")" = 1080 && test -S "$PM2_HOME/rpc.sock"
test "$(readlink -e /proc/1092/cwd)" = "$LIVE"
test "$(ps -o ppid= -p 1092 | tr -d '[:space:]')" = 1080
test "$(pm2 pid discord-bot)" = 1092
(cd /root/kuro-v1-p2-ops-v1.0.0 && sha256sum --quiet --strict -c SHA256SUMS)
test "$(stat -c '%u:%g:%a' /root/kuro-v1-backups)" = 0:0:700
NEEDED=$(du -s -B1 --apparent-size -L -- /opt/DiscordAutoBot/src/data /opt/DiscordAutoBot/src/legacy/data | awk '{n += $1} END {printf "%.0f\n", 2*n+1073741824}')
FREE=$(df -B1 --output=avail /root/kuro-v1-backups | awk 'NR == 2 {print $1}')
[[ "$NEEDED" =~ ^[0-9]+$ && "$FREE" =~ ^[0-9]+$ && "$FREE" -ge "$NEEDED" ]]
read -r -p 'Authorized P2, safe R1, exclusive dump administration and writer fence confirmed? APPROVED-P2: ' OK </dev/tty
test "$OK" = APPROVED-P2
env -u NODE_OPTIONS -u NODE_PATH /usr/bin/node \
  "$NEXT/scripts/deployment/kuro-v1-pm2-resurrection-fence.cjs" --approved-exclusive-p2
test "$(systemctl show pm2-root.service -p MainPID --value)" = 1080
test "$(pm2 pid discord-bot)" = 1092
pm2 stop discord-bot
test ! -e /proc/1092
test -S "$PM2_HOME/rpc.sock" && test "$(<"$PM2_HOME/pm2.pid")" = 1080
STOPPED=$(pm2 pid discord-bot)
[[ -z "$STOPPED" || "$STOPPED" = 0 ]]
printf 'P2 old Bot stopped; no new Bot or API started. Reconfirm every writer before capture.\n'
P2_FENCE_STOP
```

Run the capture only after the stopped process check and an independent recheck
of **all** writers. Named rollback owner records the private backup location
and manifest digest; no production-state archive leaves the approved storage.

```bash
bash <<'P2_BACKUP'
set -euo pipefail
umask 077
export PM2_HOME=/root/.pm2
LIVE=/opt/DiscordAutoBot-releases/45e0d4005131836862bb69a1340763e2983e9b80
OPS=/root/kuro-v1-p2-ops-v1.0.0
LAUNCH=/root/kuro-v1-p2-records/confirmed-pm2-launch.json
PARENT=/root/kuro-v1-backups
MAIN=/opt/DiscordAutoBot/src/data
LEGACY=/opt/DiscordAutoBot/src/legacy/data
TOOL="$OPS/scripts/deployment/kuro-v1-state-backup.cjs"
test ! -e /proc/1092
test -S "$PM2_HOME/rpc.sock" && test "$(<"$PM2_HOME/pm2.pid")" = 1080
STOPPED=$(pm2 pid discord-bot)
[[ -z "$STOPPED" || "$STOPPED" = 0 ]]
printf '%s  %s\n' 11b7389044f1861f170a29348143ea18cb4c9214cd4d833d00ea465ad45e7bf0 "$LAUNCH" | sha256sum -c -
test "$(stat -c '%u:%g:%a' "$PARENT")" = 0:0:700
for d in "$MAIN" "$LEGACY"; do
  rc=0; open=$(lsof -nP -t +D "$d" 2>&1) || rc=$?
  [[ "$rc" = 1 && -z "$open" ]]
done
read -r -p 'Exclusive writer window still verified? WRITERS-STOPPED: ' OK </dev/tty
test "$OK" = WRITERS-STOPPED
env -u NODE_OPTIONS -u NODE_PATH /usr/bin/node "$TOOL" capture "$LIVE" \
  45e0d4005131836862bb69a1340763e2983e9b80 "$MAIN" "$LEGACY" "$LAUNCH" "$PARENT" --writers-stopped
printf 'Record folder and manifestSha256 independently in the private maintenance record.\n'
read -r -p 'Verified capture folder: ' FOLDER </dev/tty
read -r -p 'Independently recorded manifestSha256: ' HASH </dev/tty
[[ "$FOLDER" =~ ^/root/kuro-v1-backups/kuro-v1-backup-[[:alnum:]]+$ && "$HASH" =~ ^[a-f0-9]{64}$ ]]
env -u NODE_OPTIONS -u NODE_PATH /usr/bin/node "$TOOL" verify "$FOLDER" "$HASH"
env -u NODE_OPTIONS -u NODE_PATH /usr/bin/node "$TOOL" drill "$FOLDER" "$HASH"
printf 'P2 capture and isolated restore passed; stop here. Do not run P3.\n'
P2_BACKUP
```

**Stops:** any drift in service/PID/config, active or uncertain writer, lock
artifact or pending Journal, unresolved startup/rollback authority, or failed
manifest/restore. Preserve existing bytes. If interrupted after old Bot stops,
only the pre-approved R1 may restart it, after proving the candidate never ran
and the current data remain compatible. Do not restore older JSON/Journal or
resurrect a full dump. If the original stopped PM2 entry still exists, the
approved old launch can use that entry; otherwise recreate only that Bot using
the reviewed private recipe. Before starting any writer in either direction,
verify both resolved PM2 dumps cannot resurrect the incoming writer's
counterpart. In particular, after any future candidate persistence, both dumps
must exclude the candidate before restoring the old Bot; this P2 helper is
not a post-P5 rollback tool. Never persist the observation launch or both
entries. P2 PASS would not
grant P3 approval or enable normal business events, Dashboard or Governance.
