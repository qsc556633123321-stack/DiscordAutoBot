# Kuro AI Deployment Policy

Deployment is a separate, manually approved milestone. GitHub delivery and
local tests do not deploy Vultr.

Before any read-only Dashboard/API rollout, an administrator must verify the
active Bot process, release path, PM2 topology, backups, session/cookie/OAuth
configuration, reverse proxy, data preservation, and rollback command. The API
must use a topology that cannot start a second Gateway bot. No Supabase migration
or Governance execution is included in this rollout.

Rollback means stop the new release, restore the known single-bot process, and
restore verified configuration/data backups. It must not claim to undo Discord
deletions or external changes. See existing KU HUB rollout runbooks under
`docs/deployment/` for the operational checklist.
