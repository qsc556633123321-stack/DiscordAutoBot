# ADR-001: Kuro AI Starts as a Modular Monolith

## Decision

Kuro AI extends DiscordAutoBot as a modular monolith with layered ports and
composition. Discord, Web, and Desktop use shared Application/Domain contracts.

## Rationale

The VPS capacity, current JSON-first compatibility needs, and governance safety
requirements do not justify distributed services. This preserves tested Discord
boundaries while making future provider, storage, and platform adapters
replaceable.

## Consequences

No standalone AI, vector, queue, or desktop service is introduced merely as a
placeholder. A split requires measured load, an ownership boundary, migration,
observability, and rollback evidence.
