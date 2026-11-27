# Kuro AI Security Policy

External content is untrusted. Deterministic authorization controls data access,
Guild isolation, tool risk, confirmation, and irreversible actions; models do
not decide those controls.

Current release blockers:

1. Do not deploy Dashboard/API until its REST-only adapter, OAuth/session
   controls, and Guild authorization pass the aggregate gate and live audit.
2. Keep governance execution disabled until private-channel creation ordering,
   parent/permission postconditions, durable inter-process locking, fail-closed
   governance reads, and rollback external-change protection are addressed.

Secrets stay server-side and are never logged, committed, rendered, or returned
by APIs. High-risk tools require a bound actor, target, expiry, confirmation,
idempotency record, and audit trail.
