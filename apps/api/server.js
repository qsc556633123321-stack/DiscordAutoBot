if (require.main === module) require('dotenv').config();

const crypto = require('node:crypto');
const express = require('express');
const next = require('next');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const { dashboardWritesEnabled, getCookieSigningSecret } = require('./dashboardSecurityConfig');
const { createDashboardGovernanceExecution, snowflake } = require('./governance-execution');
const PORT = process.env.API_PORT || process.env.PORT || 4000;
const SERVE_WEB = process.env.DASHBOARD_SERVE_WEB === 'true';
function createDashboardApp({ db = require('./db'), discord = require('./discord'), previewCommunityLayout = require('./community-preview').previewCommunityLayout, fetch = globalThis.fetch, governanceExecution, canExecuteGovernanceWrites = dashboardWritesEnabled } = {}) {
const {
  getBotStatus,
  getGuildChannels,
  getGuildRoles,
  getGuildStructure,
  getManageableGuilds,
  previewAutoOrganize,
  publishPanel,
  sendAnnouncement
} = discord;

const app = express();
const WEB_URL = process.env.DASHBOARD_WEB_URL || 'http://localhost:3000';
const API_URL = process.env.DASHBOARD_API_URL || `http://localhost:${PORT}`;
const SESSION_COOKIE = 'dcos_session';
const OAUTH_STATE_COOKIE = 'dcos_oauth_state';
const pendingStates = new Map();

app.use(cors({ origin: WEB_URL, credentials: true }));
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser(getCookieSigningSecret()));

function getSessionId(req) {
  return req.signedCookies[SESSION_COOKIE] || null;
}

function secureCookieOptions() {
  return { httpOnly: true, sameSite: 'lax', signed: true, secure: process.env.NODE_ENV === 'production' };
}

function oauthStateMatches(expected, received) {
  if (typeof expected !== 'string' || typeof received !== 'string') return false;
  const left = Buffer.from(expected);
  const right = Buffer.from(received);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

async function createSession({ accessToken, refreshToken, expiresIn, user }) {
  const now = new Date().toISOString();
  const session = {
    id: crypto.randomUUID(),
    accessToken,
    refreshToken,
    expiresAt: Date.now() + (Number(expiresIn) || 604800) * 1000,
    user,
    createdAt: now,
    updatedAt: now
  };
  await db.createSession(session);
  return session.id;
}

async function requireSession(req, res, nextMiddleware) {
  try {
    const session = await db.getSession(getSessionId(req));
    if (!session || !Number.isFinite(Number(session.expiresAt)) || Number(session.expiresAt) <= Date.now()) {
      if (session) await db.deleteSession(session.id);
      res.clearCookie(SESSION_COOKIE, secureCookieOptions());
      res.status(401).json({ ok: false, error: 'unauthorized' });
      return;
    }
    req.session = session;
    nextMiddleware();
  } catch (error) {
    nextMiddleware(error);
  }
}

function asyncRoute(handler) {
  return (req, res, nextMiddleware) => {
    Promise.resolve(handler(req, res)).catch(nextMiddleware);
  };
}

function safeJson(handler, fallback) {
  return async (req, res) => {
    try {
      await handler(req, res);
    } catch (error) {
      console.error(`Dashboard API route failed ${req.method} ${req.path}:`, error);
      res.json({
        ok: false,
        error: error.message || 'internal_error',
        ...fallback
      });
    }
  };
}

function getDashboardGuildId(req) {
  return req.query.guildId || req.params.guildId || null;
}

async function requireManageableGuild(req, res, guildId) {
  if (!guildId) {
    res.status(400).json({ ok: false, error: 'guild_id_required' });
    return false;
  }
  const guilds = await getManageableGuilds(req.session.accessToken);
  if (!guilds.some((guild) => guild.id === guildId)) {
    res.status(403).json({ ok: false, error: 'guild_management_required' });
    return false;
  }
  return true;
}

async function requireDashboardWriteAccess(req, res, nextMiddleware) {
  if (!dashboardWritesEnabled()) {
    res.status(403).json({ ok: false, error: 'dashboard_read_only' });
    return;
  }

  try {
    if (!await requireManageableGuild(req, res, req.params.guildId)) return;
    nextMiddleware();
  } catch (error) {
    nextMiddleware(error);
  }
}

app.get('/health', asyncRoute(async (req, res) => {
  res.json({ ok: true, timestamp: Date.now() });
}));

app.get('/auth/discord', (req, res) => {
  const now = Date.now();
  let active = 0;
  for (const [key, entry] of pendingStates) {
    if (entry.expiry <= now) pendingStates.delete(key);
    else if (entry.client === req.ip) active++;
  }
  if (active >= 32 || pendingStates.size >= 4096) return res.sendStatus(429);
  const state = crypto.randomBytes(32).toString('base64url');
  pendingStates.set(state, { expiry: now + 600000, client: req.ip });
  res.cookie(OAUTH_STATE_COOKIE, state, { ...secureCookieOptions(), maxAge: 10 * 60 * 1000 });
  const params = new URLSearchParams({
    client_id: process.env.CLIENT_ID,
    redirect_uri: process.env.DISCORD_REDIRECT_URI || `${API_URL}/auth/discord/callback`,
    response_type: 'code',
    scope: 'identify guilds',
    state
  });
  res.redirect(`https://discord.com/oauth2/authorize?${params.toString()}`);
});

app.get('/auth/discord/callback', asyncRoute(async (req, res) => {
  const expectedState = req.signedCookies[OAUTH_STATE_COOKIE] || null;
  res.clearCookie(OAUTH_STATE_COOKIE, secureCookieOptions());
  if (!oauthStateMatches(expectedState, req.query.state) || !(pendingStates.get(expectedState)?.expiry > Date.now())) {
    res.status(400).json({ ok: false, error: 'oauth_state_invalid' });
    return;
  }
  pendingStates.delete(expectedState);
  const body = new URLSearchParams({
    client_id: process.env.CLIENT_ID,
    client_secret: process.env.DISCORD_CLIENT_SECRET,
    grant_type: 'authorization_code',
    code: req.query.code,
    redirect_uri: process.env.DISCORD_REDIRECT_URI || `${API_URL}/auth/discord/callback`
  });

  const tokenResponse = await fetch('https://discord.com/api/v10/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body
  });
  if (!tokenResponse.ok) throw new Error(`OAuth token failed ${tokenResponse.status}`);
  const token = await tokenResponse.json();

  const userResponse = await fetch('https://discord.com/api/v10/users/@me', {
    headers: { Authorization: `Bearer ${token.access_token}` }
  });
  if (!userResponse.ok) throw new Error(`Discord user fetch failed ${userResponse.status}`);
  const user = await userResponse.json();
  const sessionId = await createSession({
    accessToken: token.access_token,
    refreshToken: token.refresh_token,
    expiresIn: token.expires_in,
    user
  });

  res.cookie(SESSION_COOKIE, sessionId, { ...secureCookieOptions(), maxAge: 7 * 24 * 60 * 60 * 1000 });
  res.redirect(`${WEB_URL}/dashboard`);
}));

app.post('/auth/logout', asyncRoute(async (req, res) => {
  await db.deleteSession(getSessionId(req));
  res.clearCookie(SESSION_COOKIE, secureCookieOptions());
  res.json({ ok: true });
}));

app.get('/api/me', requireSession, (req, res) => {
  try {
    res.json({ ok: true, user: req.session.user || null });
  } catch (error) {
    res.json({ ok: false, error: error.message, user: null });
  }
});

app.get('/api/guilds', requireSession, safeJson(async (req, res) => {
  res.json({ ok: true, guilds: await getManageableGuilds(req.session.accessToken) });
}, { guilds: [] }));

app.get('/api/dashboard', requireSession, safeJson(async (req, res) => {
  const guildId = getDashboardGuildId(req);
  if (guildId && !await requireManageableGuild(req, res, guildId)) return;
  const [bot, guild, suggestions] = await Promise.all([
    getBotStatus().catch((error) => ({ ready: false, guilds: 0, tag: null, error: error.message })),
    guildId ? getGuildStructure(guildId).catch(() => null) : Promise.resolve(null),
    guildId ? db.listAiSuggestions(guildId).catch(() => []) : Promise.resolve([])
  ]);
  res.json({ ok: true, bot, guild, aiSuggestions: suggestions });
}, { bot: { ready: false, guilds: 0 }, guild: null, aiSuggestions: [] }));

app.get('/api/channels', requireSession, safeJson(async (req, res) => {
  const guildId = getDashboardGuildId(req);
  if (!guildId) {
    res.json({ ok: true, categories: [], uncategorized: [] });
    return;
  }
  if (!await requireManageableGuild(req, res, guildId)) return;
  res.json({ ok: true, ...(await getGuildChannels(guildId)) });
}, { categories: [], uncategorized: [] }));

app.get('/api/roles', requireSession, safeJson(async (req, res) => {
  const guildId = getDashboardGuildId(req);
  if (guildId && !await requireManageableGuild(req, res, guildId)) return;
  res.json({ ok: true, roles: guildId ? await getGuildRoles(guildId) : [] });
}, { roles: [] }));

app.get('/api/panels', requireSession, safeJson(async (req, res) => {
  const guildId = getDashboardGuildId(req);
  const channelId = req.query.channelId;
  if (!guildId || !channelId) {
    res.json({ ok: true, panels: [], draft: null });
    return;
  }
  if (!await requireManageableGuild(req, res, guildId)) return;
  res.json({ ok: true, draft: await db.getPanelDraft(guildId, channelId) });
}, { panels: [], draft: null }));

app.get('/api/ai-organize-preview', requireSession, safeJson(async (req, res) => {
  const guildId = getDashboardGuildId(req);
  if (!guildId) {
    res.json({ ok: true, plan: { moves: [], manualReview: [] }, suggestions: [] });
    return;
  }
  if (!await requireManageableGuild(req, res, guildId)) return;
  const [plan, suggestions] = await Promise.all([
    previewAutoOrganize(guildId).catch(() => ({ moves: [], manualReview: [] })),
    db.listAiSuggestions(guildId).catch(() => [])
  ]);
  res.json({ ok: true, plan, suggestions });
}, { plan: { moves: [], manualReview: [] }, suggestions: [] }));

app.get('/api/tickets', requireSession, safeJson(async (req, res) => {
  res.json({ ok: true, tickets: [] });
}, { tickets: [] }));

app.get('/api/logs', requireSession, safeJson(async (req, res) => {
  res.json({ ok: true, logs: [] });
}, { logs: [] }));

app.get('/api/guilds/:guildId', requireSession, safeJson(async (req, res) => {
  if (!await requireManageableGuild(req, res, req.params.guildId)) return;
  res.json({ ok: true, guild: await getGuildStructure(req.params.guildId) });
}, { guild: null }));

app.get('/api/guilds/:guildId/channels', requireSession, safeJson(async (req, res) => {
  if (!await requireManageableGuild(req, res, req.params.guildId)) return;
  res.json({ ok: true, ...(await getGuildChannels(req.params.guildId)) });
}, { categories: [], uncategorized: [] }));

app.get('/api/guilds/:guildId/roles', requireSession, safeJson(async (req, res) => {
  if (!await requireManageableGuild(req, res, req.params.guildId)) return;
  res.json({ ok: true, roles: await getGuildRoles(req.params.guildId) });
}, { roles: [] }));

app.get('/api/guilds/:guildId/community-preview', requireSession, safeJson(async (req, res) => {
  if (!await requireManageableGuild(req, res, req.params.guildId)) return;
  const preview = await previewCommunityLayout(req.params.guildId);
  if (!preview.ok) return res.status(500).json(preview);
  res.json({ ok: true, ...preview.data });
}, { snapshot: null, channelBindings: [], diff: { actions: [] }, reconciliation: { issues: [] } }));

app.get('/api/guilds/:guildId/governance-history', requireSession, safeJson(async (req, res) => {
  if (!await requireManageableGuild(req, res, req.params.guildId)) return;
  res.json({ ok: true, ...(require('./governance-history').getGovernanceHistory(req.params.guildId)) });
}, { plans: [], decisions: [], audit: [] }));

app.post('/api/guilds/:guildId/governance-execution', requireSession, asyncRoute(async (req, res) => {
  if (req.get('origin') !== new URL(WEB_URL).origin || !req.is('application/json')) {
    return res.status(403).json({ ok: false, error: 'governance_origin_rejected' });
  }
  if (!canExecuteGovernanceWrites()) return res.status(403).json({ ok: false, error: 'dashboard_read_only' });
  const guildId = req.params.guildId, actorId = req.session.user?.id;
  const { confirmation, deleteConfirmation } = req.body || {};
  if (!snowflake(guildId) || !snowflake(actorId) || typeof confirmation !== 'string' || confirmation.length > 128 ||
      (deleteConfirmation !== undefined && (typeof deleteConfirmation !== 'string' || deleteConfirmation.length > 128))) {
    return res.status(400).json({ ok: false, error: 'invalid_governance_request' });
  }
  try {
    if (!await requireManageableGuild(req, res, guildId)) return;
    const service = governanceExecution ?? createDashboardGovernanceExecution({ request: discord.discordFetch });
    const receipt = await service.execute({ guildId, actorId, confirmation, deleteConfirmation });
    const code = receipt.finalVerification?.code || null;
    const status = code === 'FEATURE_DISABLED' || code === 'GOVERNANCE_AUTHORIZATION_REQUIRED' ? 403 : receipt.status === 'SUCCEEDED' ? 200 : 409;
    return res.status(status).json({ ok: status === 200, status: receipt.status, transactionId: receipt.transactionId, planFingerprint: receipt.planFingerprint, code });
  } catch (error) {
    const denied = error.code === 'GOVERNANCE_AUTHORIZATION_REQUIRED';
    return res.status(denied ? 403 : 503).json({ ok: false, error: denied ? 'governance_authorization_required' : 'governance_outcome_unconfirmed' });
  }
}));

app.get('/api/bot/status', requireSession, safeJson(async (req, res) => {
  res.json({ ok: true, ...(await getBotStatus()) });
}, { ready: false, tag: null, guilds: 0, uptime: 0 }));

app.get('/api/guilds/:guildId/panels/:channelId', requireSession, safeJson(async (req, res) => {
  if (!await requireManageableGuild(req, res, req.params.guildId)) return;
  res.json({ ok: true, draft: await db.getPanelDraft(req.params.guildId, req.params.channelId) });
}, { draft: null }));

app.put('/api/guilds/:guildId/panels/:channelId', requireSession, requireDashboardWriteAccess, safeJson(async (req, res) => {
  const draft = await db.upsertPanelDraft(req.params.guildId, req.params.channelId, req.body);
  res.json({ ok: true, draft });
}, { draft: null }));

app.post('/api/guilds/:guildId/panels/:channelId/publish', requireSession, requireDashboardWriteAccess, safeJson(async (req, res) => {
  const existing = await db.getPanelDraft(req.params.guildId, req.params.channelId);
  const message = await publishPanel(req.params.guildId, req.params.channelId, {
    ...existing,
    ...req.body,
    messageId: existing?.message_id || existing?.messageId
  });
  const draft = await db.upsertPanelDraft(req.params.guildId, req.params.channelId, {
    ...req.body,
    messageId: message.id
  });
  res.json({ ok: true, messageId: message.id, draft });
}, { messageId: null, draft: null }));

app.post('/api/guilds/:guildId/announcements', requireSession, requireDashboardWriteAccess, safeJson(async (req, res) => {
  const message = await sendAnnouncement(req.params.guildId, req.body.channelId, {
    title: req.body.title || '公告',
    message: req.body.message || ''
  });
  res.json({ ok: true, messageId: message.id });
}, { messageId: null }));

app.get('/api/guilds/:guildId/ai-suggestions', requireSession, safeJson(async (req, res) => {
  if (!await requireManageableGuild(req, res, req.params.guildId)) return;
  const suggestions = await db.listAiSuggestions(req.params.guildId);
  res.json({ ok: true, suggestions });
}, { suggestions: [] }));

app.post('/api/guilds/:guildId/auto-organize', requireSession, safeJson(async (req, res) => {
  if (!await requireManageableGuild(req, res, req.params.guildId)) return;
  res.json({ ok: true, previewOnly: true, plan: await previewAutoOrganize(req.params.guildId) });
}, { previewOnly: true, plan: { moves: [], manualReview: [] } }));

app.use((error, req, res, nextMiddleware) => {
  console.error('Dashboard API error:', error);
  res.status(500).json({ ok: false, error: error.message || 'internal_error' });
});

return app;
}

async function start() {
  require('./db').validateDashboardSessionStorage();
  const app = createDashboardApp();
  if (SERVE_WEB) {
    const web = next({ dev: false, dir: 'apps/web' });
    const handle = web.getRequestHandler();
    await web.prepare();
    app.all(/.*/, (req, res) => handle(req, res));
  }

  app.listen(PORT, () => {
    console.log(`Dashboard API running on http://localhost:${PORT}`);
  });
}

module.exports = { createDashboardApp, start };
if (require.main === module) start().catch((error) => {
  console.error('Dashboard API failed to start:', error);
  process.exit(1);
});
