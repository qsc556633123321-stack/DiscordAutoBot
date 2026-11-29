# Kuro AI Security Policy

External content is untrusted. Deterministic authorization controls data access,
Guild isolation, tool risk, confirmation, and irreversible actions; models do
not decide those controls.

Release and operations controls:

1. Verify the REST-only Dashboard/API, OAuth/session controls, and Guild
   authorization through the local aggregate gate and a separately authorized
   live read-only audit. The [final release review](release/MAJOR_RELEASE_FINAL_REVIEW.md)
   tracks local results; it cannot authorize a deployment.
2. Keep governance execution disabled through deployment and smoke tests. Any
   subsequent execution needs separate authorization, fresh verification under
   the lock, and independent confirmation of the exact irreversible targets.
3. Guild administrators and other bots are not constrained by the local writer
   lock. Detected drift or an uncertain write requires review, never automatic
   retry. Category overwrite changes that could propagate require manual maintenance.

Secrets stay server-side and are never logged, committed, rendered, or returned
by APIs. High-risk tools require a bound actor, target, expiry, confirmation,
idempotency record, and audit trail.
