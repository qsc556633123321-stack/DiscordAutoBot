const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..');
const apiDiscord = fs.readFileSync(path.join(root, 'apps/api/discord.js'), 'utf8');
const server = fs.readFileSync(path.join(root, 'apps/api/server.js'), 'utf8');
const preview = fs.readFileSync(path.join(root, 'apps/api/community-preview.js'), 'utf8');

assert.doesNotMatch(apiDiscord, /new\s+Client\s*\(|GatewayIntentBits|\.login\s*\(/);
assert.match(apiDiscord, /Bot \$\{botToken\(\)\}/);
assert.doesNotMatch(preview, /ensureBot/);
assert.match(server, /OAUTH_STATE_COOKIE/);
assert.match(server, /oauthStateMatches/);
assert.match(server, /guild_management_required/);

for (const route of [
  "/api/guilds/:guildId', requireSession, safeJson",
  "/api/guilds/:guildId/channels', requireSession, safeJson",
  "/api/guilds/:guildId/roles', requireSession, safeJson",
  "/api/guilds/:guildId/panels/:channelId', requireSession, safeJson",
  "/api/guilds/:guildId/ai-suggestions', requireSession, safeJson",
  "/api/guilds/:guildId/auto-organize', requireSession, safeJson"
]) assert.match(server, new RegExp(route.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));

console.log('Kuro Dashboard API security boundary tests passed.');
