# Architecture boundary

The server MUST remain application-agnostic. This is a required invariant for all changes.

- The sibling `../vault-sync/server/` implements account authorization, opaque encrypted record storage, pagination, and generic transport/hosting only.
- Never add domain models, domain store names, reducers, importers, provider API endpoints, token exchange, provider credentials, or provider-specific validation to server code.
- Application behavior and integrations belong in frontend code. Personal API keys belong to the user's browser data and may sync only inside encrypted records. Never load them from server environment variables or project files.
- The optional `/fetch` HTTP bridge must remain generic, account-authenticated, disabled by default, and restricted by an operator-provided HTTPS host allowlist. It must never store or log upstream credentials or responses. Provider hostnames, API paths, authentication, pagination and retry rules are frontend concerns.
- Static hosting serves a configured asset directory, without an application-specific filename list. Never expose project-root imports, secrets, hidden files, directory listings, or symlinks outside that asset directory.
- User CSV files are selected and parsed in the browser. Never auto-import shared server files into a user's account.
- Keep README and `../vault-sync/server/README.md` aligned with this boundary. Verify account isolation, credential confidentiality in persisted relay records, and generic transport restrictions when changing these areas.
