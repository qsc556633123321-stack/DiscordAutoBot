# Kuro V1.0 正式環境唯讀取證

在既有、已授權的 VPS 終端機執行。以下只採集證據，不是部署命令。不要開啟 shell tracing，不要將輸出重導至正式目錄，不要啟動 Bot 或呼叫 PM2 CLI（daemon 不在時可能啟動）。權限不足就回報該項未驗證。執行後，在安全管道回傳必要輸出，先遮罩公網 IP、私有網域、帳戶名稱及任何私密名稱；保留 Port、SHA、版本、容量、權限模式與要用來比對的 Discord ID。不要交付 `.env`、程序環境、日誌、憑證、原始交易或完整 `docker inspect`。

## 1. 主機、容量、服務與網路

```bash
uname -m
grep '^PRETTY_NAME=' /etc/os-release
nproc
uptime
free -m
df -hP -l
df -iP -l
node --version
npm --version
ps -eo pid,ppid,user,comm,%cpu,rss --sort=-rss | head -n 35
ps -eo pid,ppid,user,comm | grep -Ei 'node|pm2|traefik|coolify|docker|nginx|caddy|java|lavalink'
ss -lntup -n
if [ -S /var/run/docker.sock ]; then
  docker --host unix:///var/run/docker.sock ps --format '{{.Names}}\t{{.Image}}\t{{.Ports}}'
fi
```

用既有監控核對 DiscordAutoBot、音樂 Bot、Dashboard/API 的程序與入口。只回傳 PM2 app 名稱、PID、實例數、狀態、script path、cwd，以及 Traefik/Coolify 的路由、公開/私有 Port 與 HTTPS 狀態；不要輸出整份 supervisor 或 proxy 設定。若 Dashboard 未部署，註明判定依據；不能由程序名稱辨識用途時，回報未知。

## 2. 現行 Bot、資料與 Journal

將下方 `BOT_PID` 改成已由既有監控確認的 **DiscordAutoBot** PID，不能以音樂 Bot 或 PM2 daemon PID 代替。若程序已變更、路徑不明或 `readlink` 失敗，停止這一段。以下在同一個 Bash 終端執行：

```bash
BOT_PID=12345
if BOT_ROOT=$(readlink -e "/proc/$BOT_PID/cwd") && NODE_BIN=$(readlink -e "/proc/$BOT_PID/exe") &&
   { [ "${NODE_BIN##*/}" = node ] || [ "${NODE_BIN##*/}" = nodejs ]; }; then
  printf 'Bot cwd: %s\nNode executable: %s\n' "$BOT_ROOT" "$NODE_BIN"
  env -u NODE_OPTIONS -u NODE_PATH "$NODE_BIN" --version
  GIT_OPTIONAL_LOCKS=0 git -C "$BOT_ROOT" rev-parse HEAD
  GIT_OPTIONAL_LOCKS=0 git -C "$BOT_ROOT" status --short --untracked-files=no
  for p in "$BOT_ROOT/.env" "$BOT_ROOT/src/data" "$BOT_ROOT/src/legacy/data"; do
    if [ -e "$p" ]; then
      realpath -e -- "$p"
      stat -Lc '%a %U:%G %F %s %n' -- "$p"
      findmnt -T "$p" -n -o TARGET,FSTYPE
    else
      printf 'not found: %s\n' "$p"
    fi
  done
else
  unset BOT_ROOT NODE_BIN
  printf 'PID/cwd/executable not verified; stop this section.\n' >&2
fi
```

確認實際資料目錄。若 Governance 或 Dashboard Session 用非預設位置，用操作紀錄確認後手動指定路徑；不要 `source .env`。下面範例中的 `STATE_DIR` 可替換，必須是已確認的目錄。若 Dashboard 已上線，另對它的已確認 session 目錄執行 `stat -Lc '%a %U:%G %F %n' -- <目錄>`，不要列出或讀取 session 檔案。

```bash
STATE_DIR="$BOT_ROOT/src/data"
if [ -d "$STATE_DIR" ] && [ -n "$NODE_BIN" ]; then
  realpath -e -- "$STATE_DIR"
  findmnt -T "$STATE_DIR" -n -o TARGET,FSTYPE
  find -H "$STATE_DIR" -maxdepth 1 \( -name 'server-governance-*' -o -name 'community-snapshots.json' -o -name 'onboarding-flows.json' \) -printf '%y %m %u:%g %s %f\n'
  env -u NODE_OPTIONS -u NODE_PATH "$NODE_BIN" - "$STATE_DIR" "$BOT_PID" "$BOT_ROOT/.env" <<'NODE'
const fs = require('node:fs');
const path = require('node:path');
const root = process.argv[2];
const flags = ['SERVER_GOVERNANCE_ENABLED', 'SERVER_GOVERNANCE_EXECUTION_ENABLED', 'DASHBOARD_WRITE_ENABLED'];
let proc = null, dotenv = null;
try { proc = fs.readFileSync(`/proc/${process.argv[3]}/environ`, 'utf8').split('\0'); } catch {}
try {
  const file = process.argv[4];
  if (fs.statSync(file).size <= 1024 * 1024) dotenv = require('node:util').parseEnv(fs.readFileSync(file, 'utf8'));
} catch {}
for (const key of flags) {
  const env = proc?.find(row => row.startsWith(`${key}=`));
  const source = env ? 'launch-environment' : dotenv && Object.hasOwn(dotenv, key) ? 'dotenv-file' : 'unverified';
  const value = env ? env.slice(key.length + 1) : dotenv?.[key];
  console.log(JSON.stringify({ flag: key, source, result: source === 'unverified' ? 'unverified' : value === 'true' ? 'enabled' : 'not-true' }));
}
const record = v => v && typeof v === 'object' && !Array.isArray(v);
const states = new Set(['PENDING', 'VERIFYING', 'LOCKED', 'EXECUTING', 'ROLLING_BACK', 'SUCCEEDED', 'ABORTED', 'ROLLED_BACK', 'PARTIAL_ROLLBACK', 'INTERRUPTED_REQUIRES_REVIEW', 'REVIEWED_DO_NOT_REPLAY', 'ACTIVE', 'SUPERSEDED']);
for (const [name, rowsKey] of [['approved-plans','plans'], ['review-decisions','decisions'], ['execution-transactions','transactions']]) {
  const file = path.join(root, `server-governance-${name}.json`);
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > 32 * 1024 * 1024) throw Error();
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!record(value) || !Number.isSafeInteger(value.schemaVersion) || !record(value.guilds)) throw Error();
    const out = { file: path.basename(file), rootSchema: value.schemaVersion, guilds: Object.keys(value.guilds).length,
      counts: {}, planSchemas: {}, heldLocks: 0, pendingWrites: 0, unexpectedShape: false };
    for (const g of Object.values(value.guilds)) {
      if (!record(g)) { out.unexpectedShape = true; continue; }
      if (g.lock != null) out.heldLocks++;
      const data = g[rowsKey];
      const rows = Array.isArray(data) ? data : rowsKey === 'decisions' && record(data) ? Object.values(data) : null;
      if (!rows) { out.unexpectedShape = true; continue; }
      for (const row of rows) {
        if (!record(row)) { out.unexpectedShape = true; continue; }
        if (row.pendingWrite != null) out.pendingWrites++;
        const status = row.status ?? row.storageStatus;
        const key = states.has(status) ? status : rowsKey === 'decisions' ? 'decision' : 'other';
        out.counts[key] = (out.counts[key] || 0) + 1;
        if (rowsKey === 'plans') {
          const v = Number.isSafeInteger(row.plan?.schemaVersion) ? row.plan.schemaVersion : 'unknown';
          out.planSchemas[v] = (out.planSchemas[v] || 0) + 1;
        }
      }
    }
    console.log(JSON.stringify(out));
  } catch (error) {
    console.log(JSON.stringify({ file: path.basename(file), result: error.code === 'ENOENT' ? 'missing' : 'unreadable-or-unexpected-shape' }));
  }
}
NODE
fi
```

SQLite sidecar 只記錄檔案中繼資料：不呼叫 `sqlite3`、不開鎖、不跑 recovery；即使沒有 lock 檔也不能推論沒有 writer。請用現行部署紀錄確認哪些 Bot、Dashboard 或排程會寫上述目錄。旗標只回傳來源與真偽；若 Dashboard 是獨立程序，請從它的已核對啟動設定回傳同樣的旗標狀態，以及 OAuth/Session 設定是否存在，不要回傳值。狀態掃描是現場觀察，並非快照、備份或一致性驗證。

## 3. Discord Guild：只用現有 Bot 的 REST GET

Guild ID：Discord「使用者設定 → 進階 → 開發者模式」，右鍵點選**目標伺服器圖示**，選「複製伺服器 ID」。不是頻道 ID、Bot ID 或 OAuth Client ID。用上一節確認的 `BOT_ROOT`、`BOT_PID` 和 `NODE_BIN`。`BOT_ENV_FILE` 僅在實際部署使用另一個已授權的 dotenv 檔時指定；不要下載或傳送該檔。指令只在記憶體內使用已部署的 `DISCORD_TOKEN`，優先使用該 Bot 啟動環境，其次才用確認過的 dotenv。若取不到，輸出狀態後停止；不要貼 Token 或另建 Bot。

```bash
GUILD_ID='貼上伺服器 ID'
BOT_ENV_FILE="$BOT_ROOT/.env"
if [ -n "$NODE_BIN" ] && [ -d "$BOT_ROOT" ]; then
  env -u NODE_OPTIONS -u NODE_PATH "$NODE_BIN" - "$GUILD_ID" "$BOT_PID" "$BOT_ROOT" "$BOT_ENV_FILE" <<'NODE'
const fs = require('node:fs');
const path = require('node:path');
const { parseEnv } = require('node:util');
const [guildId, pid, cwd, envFile] = process.argv.slice(2);
const snowflake = value => typeof value === 'string' && /^\d{17,20}$/.test(value);
const record = v => v && typeof v === 'object' && !Array.isArray(v);
const safeRead = (file, limit) => {
  const st = fs.statSync(file);
  if (!st.isFile() || st.size > limit) throw Error();
  const result = fs.readFileSync(file, 'utf8');
  if (result.length > limit) throw Error();
  return result;
};
async function main() {
  if (!snowflake(guildId) || !/^\d+$/.test(pid) || fs.realpathSync(`/proc/${pid}/cwd`) !== fs.realpathSync(cwd)) throw Error('invalid-audit-scope');
  const proc = () => {
    try { return safeRead(`/proc/${pid}/environ`, 1024 * 1024).split('\0').find(s => s.startsWith('DISCORD_TOKEN='))?.slice('DISCORD_TOKEN='.length); }
    catch { return null; }
  };
  let token = proc();
  if (!token) {
    try { token = parseEnv(safeRead(envFile, 1024 * 1024)).DISCORD_TOKEN; }
    catch { throw Error('bot-credential-unavailable'); }
  }
  if (!token || /\s/.test(token)) throw Error('bot-credential-unavailable');
  const get = async (label, route) => {
    const response = await fetch(`https://discord.com/api/v10${route}`, { method: 'GET',
      headers: { Authorization: `Bot ${token}` }, redirect: 'error', signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw Error(`${label}-HTTP-${response.status}`);
    return response.json();
  };
  const base = `/guilds/${guildId}`;
  const bot = await get('bot', '/users/@me');
  if (!snowflake(bot.id) || bot.bot !== true) throw Error('unexpected-discord-identity');
  const guild = await get('guild', base);
  if (guild.id !== guildId) throw Error('invalid-audit-scope');
  const roles = await get('roles', `${base}/roles`);
  const member = await get('bot-member', `${base}/members/${bot.id}`);
  const channels = await get('channels', `${base}/channels`);
  if (!Array.isArray(roles) || !Array.isArray(channels) || !Array.isArray(member.roles) || member.user?.id !== bot.id) throw Error('unexpected-discord-response');
  const byRole = new Map(roles.map(r => [r.id, BigInt(r.permissions)]));
  const assigned = new Set(member.roles);
  const guildPermissions = [guildId, ...assigned].reduce((bits, id) => bits | byRole.get(id), 0n);
  const owner = guild.owner_id === bot.id;
  const administrator = (guildPermissions & 8n) !== 0n;
  const apply = (bits, o) => (bits & ~BigInt(o.deny)) | BigInt(o.allow);
  function canView(rows) {
    if (!Array.isArray(rows)) return null;
    if (owner || administrator) return true;
    let bits = guildPermissions;
    const everyone = rows.find(o => o.type === 0 && o.id === guildId);
    if (everyone) bits = apply(bits, everyone);
    let allow = 0n, deny = 0n;
    for (const o of rows) if (o.type === 0 && o.id !== guildId && assigned.has(o.id)) {
      allow |= BigInt(o.allow); deny |= BigInt(o.deny);
    }
    bits = (bits & ~deny) | allow;
    const override = rows.find(o => o.type === 1 && o.id === bot.id);
    return ((override ? apply(bits, override) : bits) & 1024n) !== 0n;
  }
  if (!channels.every(c => snowflake(c.id) && (c.guild_id == null || c.guild_id === guildId))) throw Error('unexpected-discord-response');
  const systemChannelIds = Object.fromEntries(['afk_channel_id','system_channel_id','rules_channel_id','public_updates_channel_id','safety_alerts_channel_id']
    .map(key => [key, snowflake(guild[key]) ? guild[key] : null]));
  let tempVoice;
  try {
    const live = JSON.parse(safeRead(path.join(cwd, 'src/legacy/data/temp-voice.json'), 16 * 1024 * 1024));
    if (!record(live) || (live[guildId] !== undefined && !record(live[guildId]))) throw Error();
    const roomFields = ['voiceChannelId','linkedTextChannelId','textControlChannelId','controlPanelChannelId','activityChannelId'];
    const looksLikeRoom = row => record(row) && ['ownerId','roomName','voiceChannelName', ...roomFields].some(key => Object.hasOwn(row, key));
    const flatCandidates = Object.entries(live).filter(([id, row]) => snowflake(id) && looksLikeRoom(row)).map(([id]) => id);
    const rows = Object.entries(live[guildId] || {});
    const validRows = rows.filter(([id, row]) => snowflake(id) && record(row));
    const linkedIds = new Set(validRows.flatMap(([, row]) => roomFields.map(key => row[key]).filter(snowflake)));
    const shape = flatCandidates.length ? 'possible-flat-legacy' : live[guildId] === undefined ? 'guild-record-not-found'
      : validRows.length !== rows.length || (looksLikeRoom(live[guildId]) && validRows.length === 0) ? 'unexpected-guild-record' : 'nested-guild-record';
    const visibleIds = new Set(channels.map(c => c.id));
    tempVoice = { status: shape, ids: validRows.map(([id]) => id), linkedIds: [...linkedIds],
      possibleFlatGuildChannelIds: flatCandidates.filter(id => visibleIds.has(id)), possibleFlatRecordCount: flatCandidates.length };
  } catch (error) { tempVoice = { status: error.code === 'ENOENT' ? 'known-file-not-found' : 'not-verified', ids: [] }; }
  const ticketTopicMatches = channels.filter(c => typeof c.topic === 'string' && /^Ticket owner: \d{17,20}$/.test(c.topic)).map(c => c.id);
  console.log(JSON.stringify({ guildId, botId: bot.id, botRoles: [...assigned], guildPermissions: String(guildPermissions),
    owner, administrator, hasManageChannels: owner || administrator || Boolean(guildPermissions & 16n),
    hasManageRoles: owner || administrator || Boolean(guildPermissions & (1n << 28n)),
    visibility: owner || administrator ? 'administrator-or-owner; channel list excludes threads' : 'completeness-unverified; channel list excludes threads',
    systemChannelIds, tempVoice, ticketTopicMatches,
    roles: roles.map(({ id, name, position, permissions, managed }) => ({ id, name, position, permissions, managed })),
    channels: channels.map(({ id, name, type, parent_id, position, permission_overwrites }) => ({ id, name, type, parentId: parent_id ?? null, position: position ?? null,
      botCanView: canView(permission_overwrites), overwrites: Array.isArray(permission_overwrites) ? permission_overwrites.map(({ id, type, allow, deny }) => ({ id, type, allow, deny })) : null })) }, null, 2));
}
main().catch(error => {
  const code = /^(invalid-audit-scope|bot-credential-unavailable|unexpected-discord-identity|unexpected-discord-response|(bot|guild|roles|bot-member|channels)-HTTP-\d{3})$/.test(error.message) ? error.message : 'read-only-collection-failed';
  console.error(code);
  process.exitCode = 1;
});
NODE
fi
```

這段不查訊息、不輸出 topic 或會員資料，也不保存任何資料。Ticket topic 比對與預設 TempVoice 路徑只是證據線索；請補充實際正式版本的路徑及其他 Ticket/TempVoice 綁定，無法確認的保留為未知或受保護。`401`、`403`、`404`、`429` 或能見度不足就標記未驗證，不切換其他憑證、不重試繞過權限。**不要操作 Dashboard Community Preview**，它會保存 Snapshot。

回傳前先檢查 Discord 名稱及覆寫中的成員 ID 是否可分享；若需遮罩，對同一個 ID 全程一致，並告知哪些名稱被遮罩，避免把無法確認的匹配判成安全。如果不能分享完整盤點，告知缺漏項目即可，不要填測試值。

## 4. 同一批回傳：資料掛載及其他可能 writer

已有前三段終端記錄時不必重跑，直接附上去敏版本。只補缺少的項目。把 `BACKUP_PARENT` 設為已存在的計畫備份上層目錄；不建立目錄。`lsof` 查不到可能只是未在採樣當下打開檔案，或權限不足，不能當成沒有 writer。Docker 段只查看已存在的本機 daemon，不變更容器。

```bash
BACKUP_PARENT='改為已核准且存在的備份上層目錄'
for p in "$BOT_ROOT" "$BOT_ROOT/src/data" "$BOT_ROOT/src/legacy/data" "$BACKUP_PARENT"; do
  if [ -d "$p" ]; then
    realpath -e -- "$p"
    stat -Lc '%a %U:%G %F %n' -- "$p"
    findmnt -T "$p" -n -o TARGET,FSTYPE
    df -hP -- "$p"
    df -iP -- "$p"
  else
    printf 'unverified directory: %s\n' "$p"
  fi
done
if command -v lsof >/dev/null; then
  for p in "$BOT_ROOT/src/data" "$BOT_ROOT/src/legacy/data"; do
    if target=$(realpath -e -- "$p"); then
      printf 'sample of open files below %s (PID, command, access only)\n' "$target"
      lsof -nP -Fpcat +D "$target"
    fi
  done
fi
if [ -S /var/run/docker.sock ]; then
  docker --host unix:///var/run/docker.sock ps -q | while IFS= read -r container; do
    [ -n "$container" ] || continue
    docker --host unix:///var/run/docker.sock inspect --format '{{.Name}}{{range .Mounts}}{{if .RW}}{{printf "\n  RW mount: %s -> %s" .Source .Destination}}{{end}}{{end}}' "$container"
  done
fi
systemctl list-timers --all --no-pager
```

只回傳和 Bot 資料根目錄（包括它的上層和子目錄）重疊的可寫掛載；另用現有監控／部署清單回報 PM2、Docker/Coolify、EventFlow、音樂 Bot 和排程是否共用該路徑。不要輸出排程的完整命令列、環境值或其他服務設定。附上正式的 PM2 app/script/cwd/執行帳號、實例數及 launch/監管方式；這些是日後執行切換或回滾的必要資訊。

## 5. 收到附件後只補缺項

以下是一組補查，不重跑既有 133 個資源的 REST 匯出、22 檔存在性或已確認路徑。PID 必須由既有監控核對仍屬於 `discord-bot`；備份上層路徑若未知維持空白。`OWNER_GET=1` 只選擇性補查尚未匯出的 Guild owner ID，使用原 Bot 憑證，不回傳任何憑證。不要擷取其他服務環境或直接 dump scheduler/proxy 設定。

```bash
BOT_PID=1092
BACKUP_PARENT=''
OWNER_GET=0
MAIN=/opt/DiscordAutoBot/src/data
LEGACY=/opt/DiscordAutoBot/src/legacy/data
if BOT_ROOT=$(readlink -e "/proc/$BOT_PID/cwd") && NODE_BIN=$(readlink -e "/proc/$BOT_PID/exe") &&
   { [ "${NODE_BIN##*/}" = node ] || [ "${NODE_BIN##*/}" = nodejs ]; }; then
  command -v npm && env -u NODE_OPTIONS -u NODE_PATH npm --version
  nproc
  ss -lntup -n
  ps -eo pid,ppid,user,comm
  for p in "$BOT_ROOT" "$MAIN" "$LEGACY" "$BACKUP_PARENT"; do
    if [ -n "$p" ] && [ -d "$p" ]; then df -hP -- "$p"; df -iP -- "$p"; fi
  done
  for p in "$MAIN" "$LEGACY"; do
    if command -v lsof >/dev/null && [ -d "$p" ]; then lsof -nP -Fpcat +D "$p"; fi
  done
  if [ -S /var/run/docker.sock ]; then
    docker --host unix:///var/run/docker.sock ps -q | while IFS= read -r id; do
      [ -n "$id" ] || continue
      docker --host unix:///var/run/docker.sock inspect --format '{{.Name}}{{range .Mounts}}{{if .RW}}{{printf "\n  RW mount: %s -> %s" .Source .Destination}}{{end}}{{end}}' "$id"
    done
  fi
  systemctl list-timers --all --no-pager
  env -u NODE_OPTIONS -u NODE_PATH "$NODE_BIN" - "$BOT_PID" "$BOT_ROOT" "$MAIN" "$LEGACY" "$OWNER_GET" <<'NODE'
const fs = require('node:fs');
const path = require('node:path');
const { parseEnv } = require('node:util');
const [pid, cwd, main, legacy, owner] = process.argv.slice(2);
const guild = '1124014400202866810';
const id = v => typeof v === 'string' && /^\d{17,20}$/.test(v);
const obj = v => v && typeof v === 'object' && !Array.isArray(v);
function read(file, limit) {
  const stat = fs.statSync(file);
  if (!stat.isFile() || stat.size > limit) throw Error();
  const value = fs.readFileSync(file, 'utf8');
  if (Buffer.byteLength(value) > limit) throw Error();
  return value;
}
async function reconcile() {
  let proc, config;
  try { proc = Object.fromEntries(read(`/proc/${pid}/environ`, 1024 * 1024).split('\0').filter(x => x.includes('=')).map(x => [x.slice(0,x.indexOf('=')), x.slice(x.indexOf('=')+1)])); } catch {}
  try { config = parseEnv(read(path.join(cwd,'.env'), 1024 * 1024)); } catch {}
  const script = proc?.pm_exec_path;
  console.log(JSON.stringify({ pm2ScriptPath: typeof script === 'string' && /^\/[\w./-]+\.js$/.test(script) ? script : 'unverified' }));
  for (const key of ['SERVER_GOVERNANCE_ENABLED','SERVER_GOVERNANCE_EXECUTION_ENABLED','DASHBOARD_WRITE_ENABLED']) {
    const source = proc && Object.hasOwn(proc, key) ? 'launch-env' : config && Object.hasOwn(config,key) ? 'dotenv-file' : 'unverified';
    const value = source === 'launch-env' ? proc[key] : config?.[key];
    console.log(JSON.stringify({ flag:key, source, result: source === 'unverified' ? source : value === 'true' ? 'enabled' : 'not-true' }));
  }
  const fields = ['voiceChannelId','linkedTextChannelId','textControlChannelId','controlPanelChannelId','activityChannelId'];
  for (const root of [main, legacy]) {
    try {
      const parsed = JSON.parse(read(path.join(root,'temp-voice.json'), 16*1024*1024));
      if (!obj(parsed)) throw Error();
      const nested = obj(parsed[guild]) ? Object.entries(parsed[guild]).filter(([key, row]) => id(key) && obj(row)) : [];
      const flat = Object.entries(parsed).filter(([key, row]) => id(key) && obj(row) && ['ownerId', ...fields].some(f => Object.hasOwn(row,f)));
      const linked = rows => [...new Set(rows.flatMap(([,row]) => fields.map(f => row[f]).filter(id)))];
      const shape = flat.length ? 'possible-flat-legacy' : !Object.hasOwn(parsed,guild) ? 'guild-record-not-found'
        : !obj(parsed[guild]) || nested.length !== Object.keys(parsed[guild]).length ? 'unexpected-guild-record' : 'nested-guild-record';
      console.log(JSON.stringify({ root, shape, guildRoomIds:nested.map(([key])=>key), linkedIds:linked(nested),
        possibleFlatIds:flat.map(([key])=>key), possibleFlatLinkedIds:linked(flat) }));
    } catch (e) { console.log(JSON.stringify({ root, tempVoice: e.code === 'ENOENT' ? 'missing' : 'unreadable-or-unexpected' })); }
  }
  if (owner === '1') {
    const token = proc?.DISCORD_TOKEN || config?.DISCORD_TOKEN;
    if (!token || /\s/.test(token)) throw Error();
    const r = await fetch(`https://discord.com/api/v10/guilds/${guild}`, { method:'GET', redirect:'error', signal:AbortSignal.timeout(10000), headers:{ Authorization:`Bot ${token}` } });
    if (!r.ok) { console.log(JSON.stringify({ guildOwnerLookup: `HTTP ${r.status}` })); return; }
    const result = await r.json();
    console.log(JSON.stringify({ guildOwnerId: result.id === guild && id(result.owner_id) ? result.owner_id : 'unverified' }));
  }
}
reconcile().catch(() => { console.error('read-only supplement incomplete'); process.exitCode=1; });
NODE
fi
```

輸出後只保留與兩個資料根有交集的可寫掛載。用既有 UI/監控附上程序與容器用途、Dashboard 是否上線、規劃使用的 route/Port、其他可寫排程、備份/回滾負責人，以及有無替代 Journal、Ticket 或 TempVoice 位置。`lsof` 空白不等於沒有 writer；若切換時無法排除並行寫入，仍為 NO-GO。不要將 owner ID 或不必要的私有頻道資料寫入 Git。
