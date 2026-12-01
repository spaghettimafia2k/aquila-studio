# Security Policy

## Reporting a vulnerability

Please report security issues **privately** — do not open a public issue.

1. Go to this repository's **Security** tab.
2. Click **Report a vulnerability** (GitHub private vulnerability reporting).
3. Describe the issue, the affected version or commit, and steps to reproduce.

You should get a first response within a few days. Please give us a reasonable
time to fix the issue before any public disclosure.

## Scope

Aquila Studio is a static, client-only web app (no backend, no accounts). Audio and
projects stay in the browser's local storage. Relevant reports include XSS or code
execution in the app, service-worker / cache poisoning, CSP bypasses, and supply-chain
issues in the build or deploy workflow.

## Supported versions

Only the latest deployment on the `main` branch is supported.
