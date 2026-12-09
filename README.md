# Ramo Fitness

A small, local-first workout tracker. Log sets offline, reuse routines, and optionally sync your devices through an encrypted, append-only event stream.

Plain JavaScript in the browser. An independent [Vault Sync](../vault-sync/README.md) using only the Go standard library. No frontend build, npm dependencies, ORM, or sync framework.

## Run locally

Requires **Python 3** for the local static server and a modern browser with IndexedDB, Web Crypto, service workers, and Web Locks.

```sh
npm start
```

Open **http://localhost:8081**. Ramo Fitness works immediately without sync. The generic server lives separately at `~/dev/vault-sync`; see its [README](../vault-sync/README.md) to run it. For local sync, start that server with `-origin http://localhost:8081`, then enter `http://localhost:8080` in the frontend's relay URL field.

Keep the same browser origin: `localhost` and `127.0.0.1`, different ports, and HTTP versus HTTPS each have separate browser storage.

## Workout logging

Home shows your last completed workout above templates. During a workout, hold and drag an exercise’s ⠿ handle to reorder it, or focus the handle and use the arrow keys. Drafts save automatically; resuming a draft reads its latest saved values.

Starting a template prefills each exercise from its most recent completed session, even in a different template. Completed sets supply weight/reps or distance/time in order; extra template sets repeat the last completed set’s values. Exercises without history stay blank, and all new sets start unchecked.

Choose **Weight and reps** or **Distance and time** when creating an exercise. Change the measurements later through **More → Exercise library → Manage → Edit**. Existing indoor cycling and treadmill names retain distance/time defaults until explicitly configured. Distance uses kilometres, time entry uses minutes, and history displays hours, minutes and seconds. Weights accept decimal points or commas, such as 7.5 or 7,5. Editing weight or reps copies both values to later unfinished sets in the exercise; completed sets retain their logged values. Manual entries must be finite, nonnegative numbers; reps must be whole numbers. Invalid values show an inline error and must be corrected before continuing.

Tap an exercise name (or **Last sets**) during a workout to view its last three completed sessions, newest first. The comparison opens without leaving the live workout or stopping rest timers. History details use exercise cards and set tables for weights/reps or distance/time, with notes, RPE and recorded rest times when available. Only completed sets appear in these views.

Template editing provides up/down controls to reorder exercises and a rest duration per exercise (0–3600 seconds; 0 disables rest). Completing a set starts that exercise’s configured rest across its card, defaulting to **60 seconds**. The countdown and progress fill leave other exercises available. **Skip rest** unlocks the card immediately; **+30 seconds** extends the current rest and can be used repeatedly. Timers use saved deadlines, so reloading or returning from the background preserves the remaining time. At zero, the overlay clears automatically. Unchecking the set cancels its timer; finished workouts do not retain live timers.

**Rest alerts** (in the live workout header or Settings) plays a short chime at expiry and vibrates on supported devices. Tap **Enable notifications** to allow system notifications on this device, or **Test alert** to check playback. Sound and notification choices are device-local. Alerts are checked even when viewing another page or a different draft, and delivered timer IDs are remembered to avoid repeats after reloads. Skipping a timer does not alert.

Keep the app open for timely alerts. Browsers can throttle or suspend timers when backgrounded or locked, so alerts may be delayed or missed; closing the app does not schedule a wake-up notification. Recent overdue timers can alert on return, while timers more than five minutes overdue stay silent. There is no push server or server-side notification scheduling. On iPhone/iPad, [notification permission requires opening the installed Home Screen app](https://webkit.org/blog/13878/). Sound, vibration and notification delivery also depend on browser support and device settings; see [browser timer limitations](https://developer.mozilla.org/en-US/docs/Web/API/Window/setTimeout#timeouts_in_inactive_tabs).

**Archive** hides an exercise from the Add picker while retaining its name and existing routines and logs. **Restore** makes it selectable again. New workout items and Strong imports also preserve the exercise name in the log.

Removing the last set offers **Undo** for 30 seconds, including after a reload or switching drafts. Undo restores the most recently removed set with its values and completion status. Finishing with unchecked sets asks for confirmation; unchecked sets remain in the saved record but are excluded from completed-set history and counts.

## Architecture boundary — required

**The server MUST remain application-agnostic.** It provides account authorization, opaque encrypted record storage, generic static hosting, and an optional authenticated HTTPS bridge. All domain models, application store names, importers, provider API clients, personal credentials, token exchange, retry rules and business logic belong in the frontend. Never add application-specific endpoints or environment credentials to the relay server.

This is a permanent design invariant, documented in [AGENTS.md](AGENTS.md) and [vault-sync/server/README.md](../vault-sync/server/README.md). The same server binary must support fitness, health, tasks, or another application through configuration and frontend changes alone.

## Garmin Connect

Create or recover an encrypted sync account, then open **More → Garmin Connect**, paste **your own Personal API key**, and choose **Save key**. Each user supplies their own key; there is no shared server key. Existing `.env` keys are no longer read or automatically migrated. Paste the key into Settings once instead.

The browser stores the key in its local data and encrypts it with other records when syncing. Paired devices recover the key through the encrypted history. Unrelated accounts never share keys or access-token caches. **Remove key** synchronizes that change and keeps imported activities. Old versions remain in the encrypted append-only history; revoke a compromised key at Garmin. Ordinary workout JSON backups exclude integration credentials; recovery kits restore the encrypted account containing them.

Garmin rejected the CORS preflight for `https://fitness.lifeofsems.com` when tested, so browser requests use the generic relay bridge. Enable it with the deployment flag `-fetch-hosts personal.connectapi.garmin.com`. The frontend performs token exchange, token caching in memory, pagination, and imports. The server forwards account-authenticated HTTPS requests transiently; it has no Garmin paths, provider logic, stored keys, token cache, or activity cache. The bridge sees credentials and successful responses in memory while forwarding; encryption protects persisted sync records, not this outbound exchange.

**Sync Garmin** imports the full history on the first successful import, in pages of 100. After that, manual and automatic sync check the last 30 days. Existing imported history is preserved. A JSON backup already containing Garmin activities is treated as seeded history. Automatic sync runs on launch, reconnection, return to the app, and every five minutes while the app is open; turn it off for manual sync only.

Imports preserve activity names, types, dates, durations, distances, calories, and average heart rates when supplied. Exercise sets and workout uploads are not implemented. Stable IDs and import markers prevent duplicates and preserve deletions; partial imports keep successfully saved pages for retry.

API reference: [Garmin Personal API](https://developer.garmin.com/gc-developer-program/personal/personal-api/) and [official endpoint client](https://github.com/garmin/connect-personal-api-python).

## Strong CSV import

Choose **More → Your data → Import Strong CSV**. Select the weight and distance units before opening the file. Defaults are kilograms and kilometres; dates use Europe/Vienna, including daylight saving time. Strong exports do not label units or timezones.

The file is read and parsed entirely in the browser. It is never uploaded to a CSV endpoint or automatically loaded from the server/project. Previously imported data remains intact; `strong_workouts.csv` stays excluded from Git. New deployments should import the JSON backup once or choose the CSV using the file picker.

Imports add completed workouts without replacing Garmin activities, manual logs, routines, or drafts. Matching exercise names reuse library entries. Stable IDs and import markers prevent duplicates and preserve deletions on repeat imports. A malformed file fails before saving records. Weights, reps, timed efforts, distances, RPE, notes and rest timers are retained; rest timers do not increase completed-set counts. Imported records participate in optional encrypted device sync.

## Connect your devices

1. Open **More → Encrypted sync** on your first device.
2. Enter the relay URL and the existing enrollment secret provided by the relay owner, then choose **Create sync account**. At `fitness.lifeofsems.com`, the prefilled URL is `https://sync.lifeofsems.com`. For local or custom hosting, enter the relay URL explicitly.
3. Choose **Save recovery kit / pair device**. This synchronizes first, then downloads `ramo-fitness-recovery-kit.json`.
4. Transfer that file privately to the other device.
5. Open Ramo Fitness there, choose **More → Recover / pair device**, and select the kit.

Recovery replaces the receiving device’s current data after authenticating and decrypting the remote history. Export a JSON backup first if that device already has data you need to keep. Devices with independent sync accounts are not automatically merged.

**The recovery kit contains the encryption key and account bearer token. Anyone holding it can read and append to that account.** Store it privately, outside the relay, and save a newer copy periodically so its trusted checkpoint includes recent history. Without a surviving device or recovery kit, the relay cannot recover your data.

Writes save locally immediately. Sync runs after edits, on reconnection, when returning to the app, and periodically while it is open. **Sync now** provides a manual retry. Offline or failed uploads remain pending across restarts.

The app shell becomes available offline after the first successful online load and service worker installation. Background synchronization while the app is closed is not implemented.

## Proposed passkey support

See [Passkeys, device pairing, and recovery](docs/passkeys-and-recovery.md) for the proposed passwordless authentication, PRF-based encryption-key protection, cross-device pairing, and emergency recovery design. These features are not implemented yet; the instructions above describe the current recovery-kit flow.

## How it works

```text
Device A                                    Device B
IndexedDB                                   IndexedDB
  ├─ materialized workout data                ├─ materialized workout data
  ├─ immutable events                         ├─ immutable events
  └─ pending encrypted envelopes              └─ pending encrypted envelopes
           │                                           │
           └──────────── HTTPS sync ───────────────────┘
                              │
                       Untrusted relay
                 account-scoped opaque records
                    + incremental cursors
```

Every application mutation commits an event and its visible IndexedDB state in one transaction. The client encrypts the **entire event** with AES-256-GCM, a random 96-bit nonce, and the record ID as authenticated associated data. It persists the encrypted envelope before uploading, so retries reuse the exact same bytes.

The record API stores an opaque ID, nonce, ciphertext, and retrieval cursor. Stored records conceal workouts, exercise IDs, device sequences, field names, and deletion operations. The separate optional HTTP bridge sees the upstream requests it forwards in memory. It authenticates account access, deduplicates identical retries, and rejects attempts to change an existing ID.

Each record is a separate immutable file. The relay flushes the file, atomically renames it, and flushes the directory before acknowledging it. It checks for corrupt records and cursor gaps at startup. There is no compaction or automatic history deletion.

### Conflict handling

- Independent field changes merge, including edits to different fields of the same set.
- Same-field conflicts use a total order: **Lamport clock → device ID → event ID**. Wall-clock time does not decide the winner.
- Workout items and sets have stable IDs. Removing a set cannot redirect another device’s edit to the next position.
- Concurrent additions survive. Their order is deterministic.
- Deletions produce tombstones. A deleted parent suppresses child edits until explicitly recreated.
- Each in-progress workout has its own identity. Sessions independently started on different devices remain separate, and Home lets you resume them.
- Browser tabs share an IndexedDB transaction sequence and coordinate replication through Web Locks. Recovery changes the account generation; stale tabs must reload before writing.

This is deterministic resolution, with no conflict-review interface in this version. The immutable log retains the competing events.

### Recovery and integrity

A recovery kit restores the master key and relay credentials. Ramo Fitness downloads and decrypts the log, verifies its trusted checkpoint, replays field registers, and replaces local state in one transaction. A wrong key, changed checkpoint, or failed download leaves existing local data intact.

Clients maintain a SHA-256 chain over the ordered encrypted records. A saved kit’s checkpoint commits to the entire history prefix observed when it was exported. During recovery, Ramo Fitness recomputes that prefix and rejects substitutions, omissions, or reordering. Normal sync checks the last trusted record and requires contiguous retrieval cursors.

A relay can still withhold **unseen** events, stop serving data, or present separate views to devices. Checkpoints do not prove global completeness or detect changes beyond the checkpoint saved in an older kit. There is no cross-device checkpoint gossip or independent witness service.

## Reuse the relay for another app

The event API is application-independent. The relay has no fitness schema, domain queries, event reducer, or application-specific validation. Another frontend can store its own encrypted records through the same API and implement its own local database, event schema, and conflict rules.

Use separate accounts and encryption keys for unrelated applications. The client currently declares Ramo Fitness’s store names and validation rules in `public/events.js`; those belong to the frontend, not the relay. Static hosting serves any assets inside the configured `-web` directory. Host a different frontend by changing `-web` and `-origin`; no server source changes are needed. Hidden paths, escaping symlinks, and directory listings are denied.

## Deployment

For the existing Hetzner host, see the [SSH deployment runbook](deploy/README.md) and the image-based [production Compose manifest](deploy/compose.yaml).

Deploy the frontend at **https://fitness.lifeofsems.com** and the independent relay API at **https://sync.lifeofsems.com**.

This repository builds only the static frontend. No Go binary, relay data, project secrets or CSV files enter its Docker image.

```sh
docker compose up -d --build
```

The frontend binds to host loopback on port 8081 (override with `FITNESS_PORT`). Add [Caddyfile.example](Caddyfile.example) to the host HTTPS reverse proxy configuration and point the fitness DNS record at that host. The container's [Caddyfile](Caddyfile) serves only `public/` contents; TLS terminates at the host proxy. If the proxy runs in Docker, use a shared network and `fitness:8080` instead of host loopback.

Deploy the relay from `~/dev/vault-sync` using its own Compose file and [deployment instructions](../vault-sync/README.md). Configure its exact allowed browser origin as `RELAY_ORIGIN=https://fitness.lifeofsems.com`; proxy `sync.lifeofsems.com` to its loopback port 8080. Leave the bridge disabled unless needed. To support Garmin imports, the operator can set `RELAY_FETCH_HOSTS=personal.connectapi.garmin.com`; personal Garmin keys still belong in each user's frontend Settings.

When moving an existing deployment, stop the previous writer and preserve its entire relay data directory or named volume. The new relay Compose project must use the existing volume name through `RELAY_DATA_VOLUME`. Moving source files does not migrate production data. See the relay README for hostname and recovery-kit migration; existing accounts keep their saved URL. The new default applies to new accounts and does not silently change existing account settings.

Browser data belongs to the frontend origin. If the frontend hostname changes, export a JSON backup and recovery kit from the old origin before switching, then restore on the new origin. Offline local data is not moved by DNS changes.

## API

All event endpoints require `Authorization: Bearer <account-token>` and an `account` query parameter.

| Method | Endpoint | Behavior |
| --- | --- | --- |
| `POST` | `/accounts` | Creates an opaque account and returns its account ID and token; requires the enrollment bearer secret |
| `POST` | `/events?account=…` | Appends `{ "id", "iv", "ciphertext" }`; identical retries return the original record; changed bytes return `409` |
| `GET` | `/events?account=…&cursor=0` | Returns up to 100 records with `cursor` and `hasMore` |
| `GET` | `/events/{id}?account=…` | Retrieves an immutable record, including its cursor |
| `POST` | `/fetch?account=…` | Optional generic HTTPS bridge; requires account authorization and an allowed destination |

A cursor greater than the stored history returns `409`, allowing clients to reject an apparent rollback. The server validates envelope encoding and size, not application events.

## Repository

```text
public/
  index.html              Workout UI
  events.js               Field registers, event validation, encryption, hashing
  storage.js              IndexedDB, migration, sync, recovery
  sync-ui.js              Sync settings, pairing and recovery controls
  garmin.js               Per-user Garmin settings and import controls
  garmin-client.js        Frontend token exchange and upstream API client
  strong.js               Strong CSV parser, additive importer and controls
  sw.js                   Offline application shell
  manifest.webmanifest    Standalone app metadata
tests/
  events.test.js          Conflict-resolution and encryption tests
  garmin.test.js          Activity conversion and duplicate/deletion handling
  garmin-client.test.js   Per-user credentials, token refresh and date filters
  strong.test.js          CSV parsing, dates, units and additive import
  workout.test.js         Measurement types, validation and duration formatting
  rest.test.js            Rest countdown deadlines, extensions and expiry
  rest-alerts.test.js     Sound, permissions, notification delivery and deduplication
  notification-worker.test.js  Notification tap handling
  history.test.js         Previous-session selection and recorded measurement columns
  workout-ui.test.js      Draft switching, archive/restore, undo and finish checks
  browser.mjs             Chromium integration and fault tests
```

The generic server source, Go module, server tests, relay image and data-volume configuration live in the sibling `~/dev/vault-sync` project. Frontend files live exclusively in `public/`.

## Tests

Node.js 22+ runs the JavaScript tests without installing packages:

```sh
npm test
```

For the browser suite, start a separate test relay and headless Chromium in two terminals:

```sh
cd ~/dev/vault-sync
RELAY_ENROLLMENT_SECRET=operator go run ./server -addr 127.0.0.1:18080 \
  -origin http://localhost:18080 -data /tmp/lift-test-relay \
  -web ../workout-tracker/public
```

```sh
chromium --headless --disable-gpu --no-first-run \
  --user-data-dir=/tmp/lift-browser-test --remote-debugging-port=19222 about:blank
```

Then run:

```sh
node tests/browser.mjs
```

To test separate frontend and API origins, run `npm start`, start an API-only relay with `RELAY_ENROLLMENT_SECRET=operator` on port 18080 with `-origin http://localhost:8081`, then run `LIFT_TEST_URL=http://localhost:8081 LIFT_TEST_RELAY_URL=http://localhost:18080 node tests/browser.mjs`.

The browser suite uses `operator` as its default enrollment secret; override with `LIFT_TEST_ENROLLMENT_SECRET` when the test relay uses another secret. Never run it against production accounts.

The suite uses isolated browser contexts and disposable accounts. It covers the existing workout UI, stable IDs, two-device convergence, stale edits, independent sessions, recovery, wrong keys, transaction rollback, lost acknowledgements across restarts, checkpoint tampering, offline reloads, multiple tabs, and migration of the original database. Keep the debugging port local and close the test browser afterward.

## Scope and trust

Accounts are isolated on a shared relay; each account can pair multiple devices. There are no hosted services to configure beyond your relay, and no third-party scripts or runtime packages.

- **Local storage is readable.** IndexedDB contains the materialized data, plaintext events, and the browser’s encryption key. Encryption protects the relay copy, not someone with access to your unlocked browser.
- **Application delivery is trusted.** A compromised server delivering modified JavaScript could steal the key. HTTPS and authenticated ciphertext do not solve that problem.
- **Metadata remains visible.** The relay can observe account access, record IDs, timing, and ciphertext sizes.
- **Authentication is account-wide.** Devices share an account bearer credential separately from the encryption key. Device enrollment and revocation are future work.
- **JSON backups are unencrypted.** Importing one creates replacement events and tombstones that will synchronize; it does not erase the append-only history. Exported recovery kits are also sensitive plaintext files.
- **Garmin imports summaries only.** The browser imports through the optional authenticated HTTP bridge; workout uploads and exercise set imports are not implemented.
- **Snapshots and a history browser are not implemented.** Recovery currently replays the entire log in memory. Events remain stored indefinitely.
