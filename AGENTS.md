# ATLAS project instructions

- Keep all project work local in this ATLAS folder. Do not upload, publish, or set up a GitHub remote unless the user explicitly asks.
- Before changing backend behavior, read `docs/BACKEND_CONTRACT.md` and check the change against its security invariants and known gaps.
- Keep the payment path provider-neutral. The agent may propose; only the backend authorization boundary may authorize a payment side effect.
- Keep local simulation as the default. Never collect or store a UPI PIN, real payment credential, or provider secret in the frontend, agent context, logs, or repository.
- For each backend change, update the backend contract or known-gaps list when the architecture or guarantees change, and run focused checks for affected allow and deny paths when practical.
- Be explicit about what is implemented, what remains a prototype assumption, and what depends on provider onboarding.
