# Shared packages

This directory is reserved for packages extracted when a feature needs real shared code:

- `contracts`: browser-safe request/response types, enums, and validation.
- `domain`: Node-only business logic and repositories, without imports from Next.js route handlers or React.

Feature 01 creates no empty runtime packages and moves no business logic. Add a package manifest, explicit exports, and consumer tests when extraction starts. Never expose database clients, server credentials, or backend-only dependencies through browser-safe exports.
