# Security Policy

## Reporting a Vulnerability

Please **do not** report security vulnerabilities through public GitHub issues.

Instead, use GitHub's **Private Vulnerability Reporting** ("Report a vulnerability" under the repository's **Security** tab) to share details privately with the maintainers.

Include:
- A clear description of the vulnerability and potential impact
- Steps to reproduce or a minimal proof of concept
- Any suggested remediation

## Privacy & Secret Handling Notes

- Private **Sleep With Me Plus (Supercast)** RSS URLs contain bearer tokens. This application stores them exclusively in the user's browser (`localStorage`) and fetches them directly from Supercast — they must never be logged, proxied, or persisted server-side.
- If you accidentally commit a Supercast feed URL or API key in a PR or fork, rotate/regenerate the token immediately in Supercast or Google AI Studio.
