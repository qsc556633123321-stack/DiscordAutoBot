# Kuro AI Current State

Current repository evidence:

- Discord governance has deterministic inventory, preview, review decisions,
  immutable plan compilation, transaction/receipt models, and locally tested
  execution safety. Discord and Dashboard use the same approved-plan executor;
  execution is disabled by default.
- KU HUB has JSON-first repositories, read-only snapshots, reconciliation,
  Dashboard preview, and Supabase query/migration preparation. No production
  Supabase migration is known to have run.
- Existing "memory" is a guild channel-rule feature for Organizer; it is not
  personal, semantic, consent-aware Kuro memory.
- Existing AI integrations are narrow OpenAI-assisted text/organization helpers
  with fallbacks; there is no provider router, RAG, learning pipeline, or agent
  tool registry.
- Dashboard/API uses a REST-only Discord adapter, durable sessions, OAuth
  `state`, and server-side Guild and Administrator checks. Local HTTP tests
  cover the saved-plan workflow, approval, execution receipts and reconciliation.
  A separately authorized live read-only audit is still required before deployment.

Use the [V1.0 final release review](release/MAJOR_RELEASE_FINAL_REVIEW.md) for
the authoritative local outcome and remaining deployment requirements.
