# Kuro AI Data Model

Existing JSON-first governance/community data remains authoritative until a
tested, approved migration changes that fact. Discord Snowflakes stay strings.
Supabase migrations and adapters are readiness work, not proof of production
database adoption.

```mermaid
erDiagram
  GUILD ||--o{ GOVERNANCE_PLAN : owns
  GUILD ||--o{ AUDIT_EVENT : records
  USER ||--o{ IDENTITY : links
  USER ||--o{ MEMORY : owns
  GUILD ||--o{ KNOWLEDGE_DOCUMENT : scopes
  GOVERNANCE_PLAN ||--o{ GOVERNANCE_TRANSACTION : executes
```

The User/Identity/Memory/Knowledge rows are future requirements. They must be
introduced per implemented capability with retention, sensitivity, tenant
isolation, backup, and restore tests; they are not tables to create preemptively.
