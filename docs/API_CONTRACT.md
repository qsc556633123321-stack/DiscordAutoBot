# Kuro AI API Contract

All future APIs use versioned JSON DTOs, authenticated sessions, server-side
authorization, input validation, request/correlation IDs, and redacted errors.
Clients never connect directly to production storage or provider credentials.

Guild-scoped API contracts must verify the authenticated actor has the required
Discord Guild permission server-side. A client-supplied Guild ID is an address,
not authorization.

AI and tool contracts will define request scope, actor identity, allowed
knowledge/memory scopes, model policy, tool risk, confirmation requirements,
idempotency key, and audit policy. Streaming/WebSocket support is deferred until
the authenticated REST contract is stable.
