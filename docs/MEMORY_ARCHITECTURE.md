# Kuro AI Memory Architecture

Future memory scopes are private user, cross-platform user, Guild, Channel,
approved shared knowledge, and system knowledge. Retrieval must always receive
an explicit scope and actor before it can return content.

```mermaid
flowchart LR
  Event --> Candidate --> Consent[Consent and Scope Check] --> Review
  Review --> VersionedMemory[Versioned Memory]
  VersionedMemory --> ScopedRetrieval --> Response
  VersionedMemory --> ExportDelete[View / Edit / Disable / Export / Delete]
```

Each stored candidate needs owner/scope, source, confidence, sensitivity,
retention, review state, timestamps, and version. Sensitive data is excluded
from long-term storage by default. Existing Organizer channel-rule persistence
does not satisfy this architecture.
