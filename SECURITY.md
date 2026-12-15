# Security Policy

## Report a vulnerability

Use GitHub's private vulnerability reporting for this repo:
https://github.com/Icy1112/siso-tracker-ui/security/advisories/new

Do not open a public issue for a security problem.

## Scope

This repo is a static, framework-free HTML/CSS/JS site with no backend and
no dependencies. A GitHub personal access token for `siso-tracker-data` is
stored in the browser's `localStorage` and sent only to `api.github.com`.
Report any way that token could leak or be read by another origin.

## How vulnerabilities reach us

- Dependabot alerts are on for this repo.
- GitHub secret scanning and push protection are on for this repo.
