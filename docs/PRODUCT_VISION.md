# Kuro AI Product Vision

Kuro AI is a cross-platform adaptive AI assistant built on the maintained
DiscordAutoBot foundation. Its product promise is continuity: one identity,
policy boundary, memory model, and audit trail across Discord, Web, and a
future Windows companion.

The current repository is **not yet an AI Core**. It has a mature Discord
community and governance foundation, read-only Dashboard work, JSON-first
persistence, and narrow OpenAI-backed Concierge/organizer helpers. Those are
reusable foundations, not evidence of personal memory, learning, agent autonomy,
or a deployed desktop companion.

## Product Principles

- Consent, scope isolation, and deterministic policy checks outrank model output.
- Discord, Web, and Desktop are adapters to one modular-monolith core.
- A model may recommend; an authorization policy decides; a user confirms
  high-risk actions.
- RAG, memory updates, and feedback are not model-weight training.
- Every material decision records the actor, input summary, policy/version,
  external tools, outcome, and redacted failure evidence.

## Current Release Boundary

Major Release 1 is the safe Discord governance and platform foundation. It does
not enable governance execution, deploy Dashboard/API, run a Supabase migration,
or modify Discord. Its delivery state is documented in
[CURRENT_STATE.md](CURRENT_STATE.md).
