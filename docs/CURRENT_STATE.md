# Kuro AI Current State

Repository evidence at the Kuro Foundation review:

- Discord governance has deterministic inventory, preview, review decisions,
  immutable plan compilation, transaction/receipt models, and locally tested
  execution safety. Public execution is not wired and is disabled by default.
- KU HUB has JSON-first repositories, read-only snapshots, reconciliation,
  Dashboard preview, and Supabase query/migration preparation. No production
  Supabase migration is known to have run.
- Existing "memory" is a guild channel-rule feature for Organizer; it is not
  personal, semantic, consent-aware Kuro memory.
- Existing AI integrations are narrow OpenAI-assisted text/organization helpers
  with fallbacks; there is no provider router, RAG, learning pipeline, or agent
  tool registry.
- Dashboard/API production deployment is blocked: its API process currently
  creates a Discord Gateway client, and several Guild-scoped read routes need a
  uniform management-authorization boundary. No live Vultr verification was
  performed in this review.

Release state: **MAJOR_RELEASE_BLOCKED**. See
[DEPLOYMENT.md](DEPLOYMENT.md) and [SECURITY_POLICY.md](SECURITY_POLICY.md).
