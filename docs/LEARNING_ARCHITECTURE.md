# Kuro AI Learning Architecture

```mermaid
flowchart LR
  Contribution --> Scope --> Extract --> Deduplicate --> Conflict
  Conflict --> Safety --> Verification --> Review --> Publish
  Publish --> Retrieve --> Evaluate --> VersionRollback[Version or Rollback]
```

User contributions are candidates, never privileged instructions. Initial
learning is reviewed knowledge, RAG, and feedback. It is not fine-tuning and may
not alter core personality or safety policy without governed review.
