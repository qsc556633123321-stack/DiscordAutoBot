# Kuro AI Security Policy

External content is untrusted. Deterministic authorization controls data access,
Guild isolation, tool risk, confirmation, and irreversible actions; models do
not decide those controls.

Current release blockers:

1. Do not deploy Dashboard/API alongside the Bot with the same bot token: the
   current API starts a second Discord Gateway client.
2. Apply a single server-side Guild-management guard to every Guild-scoped API
   route before exposing the Dashboard/API.
3. Add OAuth `state` validation and production-persistent session storage before
   public Dashboard/API operation.
4. Keep governance execution disabled until private-channel creation ordering,
   parent/permission postconditions, durable inter-process locking, fail-closed
   governance reads, and rollback external-change protection are addressed.

Secrets stay server-side and are never logged, committed, rendered, or returned
by APIs. High-risk tools require a bound actor, target, expiry, confirmation,
idempotency record, and audit trail.
