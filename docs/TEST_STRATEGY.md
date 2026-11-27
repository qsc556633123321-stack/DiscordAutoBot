# Kuro AI Test Strategy

Every release uses unit, integration, contract, architecture, permission,
security, regression, and failure-injection tests appropriate to its change.
Fixtures must be deterministic and must not use production Discord for
destructive testing.

AI releases additionally require evaluation datasets for source correctness,
scope isolation, prompt-injection resistance, memory retrieval, tool permission
compliance, latency, and cost. External model prose is not assumed byte-for-byte
deterministic; policy outcomes and mocked-provider contracts are.

The current baseline invokes `npm run test:major-release`, KU HUB suites,
`npm run quality:gate`, migration/legacy checks, and Dashboard build before a
release assertion.
