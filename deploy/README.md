# Hetzner deployment

## Current deployment

Fitness updated on 2026-12-09 on the existing Hetzner host `ubuntu-4gb-nbg1-3`. Vault Sync remains on its 2026-11-08 release:

| Component | Container | Image | Host listener |
| --- | --- | --- | --- |
| Fitness | `ramo-fitness-fitness-1` | `ramo-fitness:256685f` | `127.0.0.1:8081` |
| Vault Sync | `vault-sync-relay-1` | `vault-sync:fbeb1852c79b` | `127.0.0.1:8080` |

Both services passed HTTP and container-configuration checks. The relay enforces
the fitness origin, enrollment secret and account authorization, with durable
storage in `vault-sync_data`. The generic HTTP bridge is enabled only for the operator-allowlisted HTTPS host `personal.connectapi.garmin.com`; personal Garmin keys remain in browser data and encrypted records. Enrollment settings
are private to the server; no personal provider credentials were deployed.
The existing Vocaloka API remained healthy after deployment.

The shared Caddy proxy has both hostname routes and automatic HTTPS configured. Cloudflare DNS was moved to DNS-only on 2026-11-08, and valid Let’s Encrypt origin certificates were verified for the blog, www, fitness and sync. Public fitness returned 200 and sync returned 401; CORS accepted the fitness origin and denied unrelated origins. Some recursive DNS caches still returned the previous blog host during verification. Cloudflare proxying can be enabled with Full (strict).

## Operations

The existing Vocaloka host is reached directly with `ssh semirr@178.104.195.88`.
Its public hostname is behind Cloudflare and is not the SSH target. SSH uses the
existing 1Password agent and the server's saved host key.

Deploy the projects independently:

- Fitness: `~/apps/fitness/deploy/compose.yaml`, image `ramo-fitness:<release>`.
- Vault Sync: `~/apps/vault-sync/deploy/compose.yaml`, image `vault-sync:<release>`.

Production manifests use prebuilt images. Build locally and transfer with
`docker save` / `docker load`; no project secrets, personal CSV exports or source
checkout are needed on the server. Image tags identify the source snapshot.

Each deployment keeps its settings in a private `deploy/.env.compose` file.
Fitness requires `FITNESS_IMAGE_TAG` and optionally `FITNESS_PORT` (8081).
Vault Sync requires `RELAY_IMAGE_TAG`, `RELAY_ORIGIN`,
`RELAY_ENROLLMENT_SECRET`, `RELAY_DATA_VOLUME` and optionally `RELAY_PORT` (8080).
Generate the enrollment secret on the server with `openssl rand -hex 32` and
keep the file mode 600. Never place personal provider keys in this file.
The binary defaults to a disabled bridge. This deployment sets `RELAY_FETCH_HOSTS=personal.connectapi.garmin.com` for Garmin imports; no personal provider keys belong in this configuration.

Manage each stack from its remote deployment directory:

```sh
docker compose --env-file .env.compose -f compose.yaml up -d
docker compose --env-file .env.compose -f compose.yaml ps
docker compose --env-file .env.compose -f compose.yaml logs --tail 50
```

Services bind only to host loopback. Fitness listens on 8081; Vault Sync listens
on 8080. Both restart unless explicitly stopped. Vault Sync records persist in
the `vault-sync_data` Docker volume. Keep this volume across deployments, back
it up, and never use `down -v` on the production stack.

The existing Vocaloka Caddy container owns public ports 80 and 443. All three
containers share the external `lifeofsems_proxy` network. Its stable upstream
aliases are `fitness:8080` and `vault-sync:8080`; the public host ports remain
loopback-only. Create the external network before first deployment:

```sh
docker network create lifeofsems_proxy
```

The proxy's main configuration imports `/etc/caddy/sites/*.caddy`. The server's
`/home/semirr/apps/proxy/sites` directory is mounted read-only there, with
[lifeofsems.caddy](lifeofsems.caddy) defining the two routes. Vocaloka's production
Compose also mounts its main Caddyfile read-only, so future Vocaloka releases
preserve the extra routes. Original manifests are backed up on the host in
`/home/semirr/apps/proxy/backups/before-lifeofsems`.

After changing an additional site file, validate and reload without rebuilding:

```sh
docker exec deploy-caddy-1 caddy validate --config /etc/caddy/Caddyfile
docker exec deploy-caddy-1 caddy reload --config /etc/caddy/Caddyfile
```

Cloudflare needs these DNS records in the `lifeofsems.com` zone:

| Type | Name | Target | Proxy | TTL |
| --- | --- | --- | --- | --- |
| A | `fitness` | `178.104.195.88` | Proxied | Auto |
| A | `sync` | `178.104.195.88` | Proxied | Auto |

Use Full (strict) TLS after the origin certificates have issued. Do not switch
to Flexible. Caddy obtains and renews the certificates automatically once DNS
and the HTTP validation path reach this server. Certificate issuance must be
verified before considering HTTPS complete.

The intended public endpoints are `https://fitness.lifeofsems.com` and
`https://sync.lifeofsems.com`. The relay's allowed browser origin is
`https://fitness.lifeofsems.com`. Caddy routing and valid origin TLS are verified; allow cached DNS answers to expire during cutover.

The enrollment requirement and signup-feedback update was verified with Go race tests, unit tests and the full browser suite. New account creation always requires the relay owner's existing enrollment secret. The server refuses startup when that secret is unset or blank. Signup immediately displays progress or an error, including incorrect-secret errors. The existing production secret was preserved.

The template modal release removes an event-propagation blocker so Add, Save, Close and other modal actions reach the application handlers. Unsaved template names and set counts are preserved while choosing or creating exercises. Browser regression tests cover template creation/editing and workout modal actions, alongside the encrypted sync/recovery suite.


## Frontend release — 2026-11-10

Deployed source commit `96c7bde6ae3c` as `ramo-fitness:96c7bde6ae3c`. This includes the home layout update, exercise reordering, cardio measurements, safer draft/input handling, archive/restore, set-removal undo, rest timers and alerts, the mobile input zoom fix, and previous-exercise/history views.

All ten JavaScript test files passed. The release container passed a local smoke test; every public asset then matched its source hash both inside the production container and through public HTTPS. Fitness returned HTTP 200, private project paths returned 404, and unauthenticated relay `/events` returned 401. The fitness container retains its read-only filesystem and loopback-only published port. Vault Sync's image and start time were unchanged.

The previous image `ramo-fitness:2e03513ff941` remains available. The production fitness settings were backed up as `~/apps/fitness/deploy/.env.compose.before-96c7bde6ae3c` before changing only `FITNESS_IMAGE_TAG`. Rest notifications require device permission; sound and notification delivery depend on browser/device settings, and a suspended or closed app cannot guarantee timely alerts.

## App icon release — 2026-11-11

Deployed source commit `e07139492364` as `ramo-fitness:e07139492364`, adding the Ramo Fitness icon, favicon, Apple touch icon, manifest icons and offline caching. All ten JavaScript test files passed. The live HTML, manifest, service worker and four consumed icon files matched local source hashes over public HTTPS. Fitness returned 200, private project paths returned 404, and unauthenticated relay `/events` returned 401. The fitness container retains its read-only filesystem and loopback-only published port; Vault Sync's image and start time were unchanged.

The previous image `ramo-fitness:96c7bde6ae3c` remains available. Production settings were backed up as `~/apps/fitness/deploy/.env.compose.before-e07139492364` before changing only `FITNESS_IMAGE_TAG`.

## Template and workout fixes — 2026-12-09

Deployed source commit `256685f` as `ramo-fitness:256685f`. This adds template exercise reorder controls and per-exercise rest durations, fixes long mobile modal scrolling, supports decimal weights, carries weight/reps edits to later unfinished sets, expires set-removal Undo after 30 seconds, and removes the workout instruction notice and exercise name from the rest overlay. Strength feel levels and exercise explanations remain tracked for later in `TODO.md`.

All ten JavaScript test files passed. Disposable Chromium checks covered small mobile viewports, long exercise picker/history dialogs, template order and rest settings, decimal propagation and the real 30-second Undo timeout. The image passed Caddy configuration validation. All 19 public assets matched local source hashes over production HTTPS; the app returned 200, private project paths returned 404, and unauthenticated relay `/events` returned 401. The fitness container retains its read-only filesystem and loopback-only port. Vault Sync's image and start time were unchanged.

The previous image `ramo-fitness:e07139492364` remains available for rollback. Production fitness settings were backed up as `~/apps/fitness/deploy/.env.compose.before-256685f`; only `FITNESS_IMAGE_TAG` was changed.
