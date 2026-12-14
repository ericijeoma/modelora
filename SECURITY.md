# Security policy

## Reporting a vulnerability

Please report security problems privately, through GitHub: on this repository's **Security** tab,
choose **Report a vulnerability**. Do not open a public issue for a vulnerability.

Include what you found, how to reproduce it, and what it lets someone do. You will get an answer
within seven days. Please give the owner a reasonable time to fix it before you disclose it.

## What is in scope

- The live site and its API: https://modelora-umber.vercel.app (pages, `/api/v1/*`, including the
  contact form's `POST /api/v1/contact`).
- The code in this repository: the hourly job, the viewer, the viewer API, the workflows.

Out of scope: denial-of-service tests against the live site, social engineering, and findings in
third-party services (GitHub, Vercel, Turso, Groq, cron-job.org, healthchecks.io), which should go
to them.

## How the system is protected

- **The contact form** emails the message as plain text and stores nothing. It is limited in
  size, checked against a schema, guarded by a hidden field for robots, and limited to a few
  messages per address. The maintainer's address and the email key stay on the server.

- **Two tokens.** The public side holds only a read-only database token, and it may query only the
  `published_*` tables. The read-write token is a GitHub Actions secret, used by the hourly job
  alone.
- **Headers.** The site sends a strict Content-Security-Policy: scripts from its own origin only,
  no inline script, no `eval`, no framing. It also sends `nosniff`, a strict referrer policy and
  HSTS (`vercel.json`).
- **Untrusted input is validated before use:**
  - every feed item, model reply, stored row and API request goes through a zod schema;
  - model text also passes a safety filter (`rules/safety.json`) and is only ever shown as text;
  - a request path is checked before it reaches a file or a query.
- **Secrets** come from the environment and are never logged (they are redacted), committed or
  printed. gitleaks scans the whole history on every push.
- **Supply chain.** Dependencies are pinned in `pnpm-lock.yaml` and installed with
  `--frozen-lockfile`. `pnpm audit --audit-level high` runs in CI. Every GitHub Action is pinned
  to a commit hash.

The threat model is in `docs/PRODUCTION_READINESS_REPORT.md` (U-29).
