# Kuro AI System Architecture

```mermaid
flowchart LR
  Discord[Discord Adapter] --> App[Application Use Cases]
  Web[Web/API Adapter] --> App
  Desktop[Future Desktop Adapter] --> App
  App --> Domain[Domain Policies and Models]
  App --> Ports[Ports]
  Composition[Composition] --> Ports
  Infra[Infrastructure: JSON/DB/Discord/LLM] --> Ports
  Domain -. no SDKs .-> Infra
```

Kuro AI remains a modular monolith. Presentation adapts Discord, HTTP, or a
future Desktop client; Application coordinates use cases; Domain holds pure
rules; Infrastructure implements ports; Composition selects dependencies.

Existing Discord governance uses this pattern and remains the baseline. Future
AI Core modules must use the same direction and must not give model providers,
filesystem, database clients, or Discord objects to Domain code.

```mermaid
flowchart LR
  Input --> Identity --> Permission --> Intent
  Intent --> Context[Scoped Context / Memory / Knowledge]
  Context --> Router[Model Router]
  Router --> Plan[Decision and Tool Plan]
  Plan --> Policy[Deterministic Safety Policy]
  Policy --> Response[Response or Authorized Tool]
  Response --> Audit[Redacted Audit and Feedback]
```

This second diagram is a target contract, not an implemented runtime pipeline.
