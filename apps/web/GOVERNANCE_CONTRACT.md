# B4 Dashboard: Governance History

The Community Preview uses authenticated, uncached GET requests scoped to the
selected guild. It adds no governance mutation requests or execution controls.

- `GET /api/guilds/:guildId/governance-history` returns saved plans, verification
  audit events, and transaction summaries. Verification pass/fail, fingerprint,
  timestamp, and recorded blockers are historical evidence, not a fresh check
  or authorization to execute.
- Transaction summaries expose `transactionId`, `planFingerprint`, `status`,
  `startedAt`, `finishedAt`, and `requiresReview`. An omitted transaction array
  means summaries are unavailable; an empty array means no summaries were
  returned. Neither is evidence of execution success.
- The existing `community-preview` GET is unchanged. It does not mutate Discord,
  but the backend saves a snapshot as part of that request.

## Backend Contract Requirements

- Access currently uses the API's server-side manageable-guild check
  (Administrator **or** Manage Guild). Administrator-only access requires a
  distinct server-side permission check; the web client cannot enforce it.
- Full receipts require an authorized guild-scoped, redacted read contract
  keyed by transaction ID, with explicit receipt availability and a stable
  schema for final verification, operation/rollback outcomes, and receipt
  identity. Do not infer these from the transaction status or finish time.
- Fresh verification requires a separate contract that distinguishes
  recomputing against fresh state from recording an audit event. A history GET
  must not trigger verification or execution. Any future writes need separate
  authorization and backend safety controls before web controls are added.
