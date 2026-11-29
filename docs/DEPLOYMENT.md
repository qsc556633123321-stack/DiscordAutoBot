# Kuro AI Deployment Policy

Deployment is a separate, manually approved milestone. GitHub delivery and
local tests do not deploy Vultr.

Before any read-only Dashboard/API rollout, an administrator must verify the
active Bot process, release path, PM2 topology, backups, session/cookie/OAuth
configuration, reverse proxy, data preservation, and rollback command. The API
must use a topology that cannot start a second Gateway bot. No Supabase migration
or Governance execution is included in this rollout.

Rollback means stop all active writers before switching binaries, retain the
live transaction journal, and restore the known compatible single-bot process.
Never overwrite a live SQLite lock database or sidecar, or replace newer
transaction evidence with an older JSON backup. If journal compatibility or
identity cannot be established, stop and review; do not resume execution.
Rollback does not undo Discord deletions or external changes. See the
[final release review](release/MAJOR_RELEASE_FINAL_REVIEW.md) and existing
KU HUB rollout runbooks under `docs/deployment/` for the operational checklist.
