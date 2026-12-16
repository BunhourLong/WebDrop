# Firebase (SP4)

Cloud Firestore + Firebase Auth for WebDrop: every device signs in
anonymously on start (no account needed, D16), so its device, trusted pairs,
pairing history and transfer history go to the cloud; local storage stays as
the screens' cache (D18). Email sign-in is for later and should link the
anonymous account. This folder holds the Security Rules, indexes, the
emulator seed, the admin purge script and their tests. The client side lives
in `packages/client/src/cloud` (logic) and each app's `services/firebase`
(SDK wiring).

```
firebase.json                    (repo root) rules + indexes paths, emulators
.firebaserc                      (repo root) default demo-webdrop, dev, prod
firebase/
  rules/firestore.rules.template the rules you edit
  rules/firestore.rules          generated from the template; deployed
  firestore.indexes.json         indexes and field overrides
  emulators.env                  emulator addresses for the seed (no secrets)
  scripts/
    generate-rules.ts            template + shared constants -> firestore.rules
    seed-emulator.ts             demo data for the emulators
    purge-user.ts                admin: delete one user's everything
    with-emulators.ts            runs a command under the emulators (see Windows)
    admin.ts                     Admin SDK helpers
  tests/                         rules R1-R9, seed and purge tests
packages/shared/src/firestore/   constants, paths, zod schemas, mappers
packages/shared/tests/firestore/ their tests + testData (sample records)
packages/client/src/cloud/       CloudGateway, SessionManager, ports, data selector
packages/client/tests/cloud/     their tests + fakes (in-memory Firebase)
apps/web/src/services/firebase/  web SDK ports + emulator tests
apps/app/app/services/firebase/  React Native Firebase ports + jest tests
```

## Data model

Everything a user owns lives under `users/{uid}`, so one rule (`isOwner(uid)`)
covers access and one recursive delete removes an account. A user has exactly
two subcollections:

```
users/{uid}
├── devices/{deviceUuid}
│   └── pairings/{peerUuid}     one doc per device it paired with
└── transfers/{transferId}
```

Any field not
listed is rejected, and every field is required unless marked optional.
UUIDs are lowercase v4. Timestamps are Firestore `Timestamp`s in the database
and epoch milliseconds in the app; the shared mappers convert.

`Platform` = `android | ios | windows | macos | linux`,
`Direction` = `sent | received`,
`Outcome` = `completed | declined | cancelled | failed`.

**`users/{uid}`** (UserAccount). Update may change `displayName` only.

| Field | Type | Rule |
|---|---|---|
| doc id | string | `== request.auth.uid` |
| email | string or null | `== request.auth.token.email`; null for an anonymous user (no email in the token) |
| displayName | string or null | null, or 1–40 chars, no leading/trailing whitespace; the client sets it to the device label on start, sign-in and rename (null only until then) |
| createdAt | timestamp | immutable |

**`users/{uid}/devices/{deviceUuid}`** (DeviceIdentity)

| Field | Type | Rule |
|---|---|---|
| doc id | string | UUID v4 |
| deviceUuid | string | `==` the doc id (stored so the doc reads on its own) |
| label | string | 1–40, no leading/trailing whitespace |
| platform | string | `Platform` |
| createdAt | timestamp | on update must equal the stored value |
| lastSeenAt | timestamp | |

**`users/{uid}/devices/{deviceUuid}/pairings/{peerUuid}`** (TrustedPair). A
device this one paired with. Written on a **successful** pairing only (failed
or declined attempts stay in the device's local history); removing the paired
device in Settings deletes the doc.

| Field | Type | Rule |
|---|---|---|
| doc id | string | the peer's UUID v4 (one pair per peer) |
| peerUuid | string | `==` the doc id (stored so the doc reads on its own) |
| peerLabel | string | 1–40, no leading/trailing whitespace |
| peerPlatform | string | `Platform` |
| pairedAt | timestamp | on update must equal the stored value |
| lastUsedAt | timestamp | |

**`users/{uid}/transfers/{transferId}`** (HistoryRecord). Write-once.

| Field | Type | Rule |
|---|---|---|
| doc id | string | UUID v4 (= offerId) |
| deviceUuid, peerUuid | string | UUID v4 |
| direction | string | `Direction` |
| peerLabel | string | 1–40 |
| outcome | string | `Outcome` |
| fileCount | int | `== files.size()` |
| totalBytes | int | ≥ 0 |
| relayed | bool | |
| startedAt | timestamp | ≤ finishedAt |
| finishedAt | timestamp | ≤ server time + 5 minutes (rejects broken clocks) |
| uploadedAt | timestamp | `== request.time` (server time) |
| files | list of maps | 1–100 entries; each `{name, sizeBytes, mimeType}`, plus `sha256` when `outcome` is `completed` |

Each file: `name` 1–255 chars, `sizeBytes` int ≥ 0, `mimeType` 0–255 chars
(browsers give `""` for unknown types), `sha256` 64 lowercase hex, present
only on a completed transfer (D19). **The rules
check the list, not each file** (see D7 below); the shared zod schema checks
every file before any write.

Not stored: `HistoryRecord.synced` (from `hasPendingWrites`),
`FileDescriptor.fileId`, `FileDescriptor.compressed`.

**Why documents, not tables:** every read is "this user's X", newest first,
which is one collection query; a transfer is read and written as a whole, so
its files sit inside it (one read per history row, one write per transfer,
which matters on the free plan's daily quotas). Nothing is shared between
users, so there is nothing to join.

**Indexes** (`firestore.indexes.json`): no composite indexes, because the
only ordered query is History's, which sorts on one field (`finishedAt`) and
Firestore indexes single fields automatically. `transfers.files` is exempt
from indexing: nothing queries inside it, and a 100-file list would otherwise
create hundreds of index entries per transfer (cost, write latency and the
per-document index-entry limit).

## Decisions

| | |
|---|---|
| D1 | Spark (free) plan only; the Security Rules are the whole server side, no Cloud Functions. |
| D2 | Production database: Firestore Native mode in `asia-southeast1` (Singapore). Permanent. |
| D3 | `demo-webdrop` for the emulators; `.firebaserc` aliases `dev` and `prod`. |
| D4 | `CloudGateway.upsertDevice` is one merge write that always sends the local `createdAt`, so create and update are the same idempotent write. Called after sign-up, sign-in, on start with a session, and after a rename. |
| D5 | On sign-in (anonymous included), the device's local trusted pairs are uploaded in one batch. Pairing attempts are never uploaded (D17). |
| D6 | `MAX_FILES_PER_OFFER = 100`: the shared schema and the rules enforce it; the transfer-offer schema and `sendFiles` will too (SP3 TODO). |
| D7 | Rules can't loop and evaluate at most 1,000 expressions per request. Measured on the emulator: 10 files fit with every per-file check, 73 with a sha256 regex only, 170 with none. So the rules check `files` as a whole (1–100, `fileCount`), and per-file contents are enforced by the shared zod schema only. The cap stays 100. |
| D8 | `Timestamp` in Firestore, ms in the app; event times come from the device clock. |
| D9 | `uploadedAt` is `serverTimestamp()`, enforced as `== request.time`. |
| D10 | Transfers are write-once; a rewrite may only move `uploadedAt`. A denied rewrite of an existing id counts as already synced. |
| D11 | The owner may delete their own documents at every level. |
| D12 | Account deletion runs on the client (`SessionManager.deleteAccount`), with `purge-user` as the admin fallback. |
| D13 | Every list query has `limit` ≤ 100 (the rules deny others); History pages on `finishedAt`. |
| D14 | Clients trim labels and names; the rules reject leading/trailing whitespace. |
| D15 | `sha256` is stored lowercase; the mapper lowercases. |
| D16 | (Oct 15, the user) No guest mode: `SessionManager.start()` signs in anonymously when there is no session, then syncs like a sign-in. A users doc then has `email: null` (rules: `token.get('email', null)`). Needs **Anonymous** enabled in the console. Signing in with email later switches uid; linking the anonymous account (`linkWithCredential`) is the to-do when a sign-in screen lands. |
| D17 | (Oct 16, replaces `trustedPairs` and the per-attempt pairing log) A device's `pairings/{peerUuid}` holds one doc per paired device, written by `roomHooks.onTrusted` on a successful pairing and deleted by `onForgotten` when it is removed. Pairing attempts (failed, declined, cancelled) stay in local history only. Device and pair docs also store their own UUID (`deviceUuid` / `peerUuid`, equal to the doc id). |
| D18 | (Oct 15) Local storage is a cache: screens read it; `start()` and sign-in pull this device's paired devices (newer `lastUsedAt` wins) into it. One page (`QUERY_LIMIT_MAX`). |
| D19 | Transfer history: `useTransfers` logs every finished transfer locally, then `roomHooks.onHistory` uploads it to `transfers/{offerId}`. Engine outcomes map to `Outcome` as follows. Done → completed, declined or unanswered (expired) → declined, cancelled → cancelled, any error → failed. Only completed transfers carry file checksums. `relayed` is true when WebDrop observes a TURN candidate in the selected ICE pair. |

Limits live in `packages/shared/src/firestore/constants.ts`. The rules are
generated from them, so change a limit there, then run
`npm run firebase:rules:generate`.

## Running it

Needs Java 21+ (the Firestore emulator; Java 24 works) and the repo's
`npm install`. All from the repo root.

| Command | Does |
|---|---|
| `npm run firebase:emulators` | Auth (`:9099`) + Firestore (`:8080`) emulators, UI on http://127.0.0.1:4001 (4000 is the signalling server) |
| `npm run firebase:emulators:stop` | stops a Firestore emulator left running (Windows, see below) |
| `npm run firebase:seed` | fills the running emulators with demo data (clears them first) |
| `npm run firebase:test` | starts the emulators, runs the rules/seed/purge tests and the web cloud tests, stops them |
| `npm run firebase:rules:generate` | rebuilds `rules/firestore.rules` from the template |
| `npm run firebase:rules:check` | fails if `firestore.rules` is out of date |
| `npm run firebase:deploy:dev` / `:prod` | checks the rules, then deploys rules + indexes only. Never run by scripts or CI. |

`npm test` doesn't need the emulators; `npm run firebase:test` does.

**Seed data:** `alice@webdrop.test` and `bob@webdrop.test`, password
`password123` (emulator only), each with two devices, three trusted pairs and
15 transfers over the last ~3 days covering every outcome and direction, one
relayed, one with 100 files. The seed refuses to run unless both emulator
hosts are set and the project is a `demo-` project.

**Apps against the emulators**

- Web: in `apps/web/.env`, `VITE_USE_FIREBASE_EMULATORS=true`, then
  `npm run firebase:emulators` and `npm run web`.
- Android: set `USE_FIREBASE_EMULATORS: true` in
  `apps/app/app/environments/environment.ts` (debug builds only). The Android
  emulator reaches your computer as `10.0.2.2`; a real phone needs your
  computer's LAN IP in `FIREBASE_EMULATOR_HOST`. The native Firebase app still
  needs a `google-services.json` to start.

**Purge a user** (when in-app deletion couldn't finish):

```sh
# dry run: prints what would be deleted
GOOGLE_APPLICATION_CREDENTIALS=~/keys/webdrop-dev-admin.json \
  npm run purge-user -w @webdrop/firebase -- --project webdrop-dev --email someone@example.com
# then add --yes to delete (all of users/{uid}, then the Auth user)
```

The key is a service account from Firebase console > Project settings >
Service accounts. Keep it outside the repo and never put it in an app.
Against the emulators, set `FIRESTORE_EMULATOR_HOST` and
`FIREBASE_AUTH_EMULATOR_HOST` instead.

**Windows:** `firebase emulators:exec` leaves the Firestore emulator's Java
process running, and the next start fails with "port taken".
`npm run firebase:test` cleans up after itself; after `firebase:emulators`
with Ctrl+C, run `npm run firebase:emulators:stop`. Only the `demo-webdrop`
emulator is ever stopped.

## Manual setup checklist

For the project owner, once. The code is ready; these need a person with the
Google account.

1. Create two projects in the [Firebase console](https://console.firebase.google.com),
   `webdrop-dev` and `webdrop-prod`, on the **Spark** plan (no billing).
2. In each: **Build > Firestore Database > Create database**, Standard edition,
   location **`asia-southeast1`** (permanent), production mode.
3. **Build > Authentication > Sign-in method**: enable **Anonymous** (every device signs in this way, D16), **Email/Password**, **Google** and **Apple**.
4. Register the **web app** (Project settings > Add app > Web) and copy its
   config into `apps/web/.env` (see `apps/web/.env.example`).
5. Register the **Android app** with package name **`com.webdrop`**. Add its
   debug (and release) SHA-1 under **Project settings > Your apps > Android**,
   and after enabling **Google** re-download `google-services.json` into
   `apps/app/android/app/` (gitignored) so it contains the web and Android
   OAuth clients; rebuild (`npm run android`).
6. Register the **iOS app** with bundle ID **`com.bunhourlong.webdrop`**. After
   enabling **Google**, re-download `GoogleService-Info.plist` into
   `apps/app/ios/WebDrop/` (gitignored). It must contain `CLIENT_ID` and
   `REVERSED_CLIENT_ID`; add `WEB_CLIENT_ID` with the Web OAuth client ID if
   the plist lacks it (the app configures `webClientId: 'autoDetect'`, which
   reads that key on iOS). Add the plist's `REVERSED_CLIENT_ID` value as a
   `CFBundleURLSchemes` entry under `CFBundleURLTypes` in
   `apps/app/ios/WebDrop/Info.plist`, then run `cd apps/app/ios && pod install`.
7. **Apple Developer**: enable **Sign In with Apple** for the App ID
   `com.bunhourlong.webdrop` and include it in the provisioning profile. The
   entitlement is in `apps/app/ios/WebDrop/WebDrop.entitlements` (wired via
   `CODE_SIGN_ENTITLEMENTS`). In Firebase **Authentication > Sign-in method >
   Apple**, enable the provider and complete the team/key setup it asks for.
8. `npx firebase login`.
9. Replace the placeholder ids in `.firebaserc` (`webdrop-dev`,
   `webdrop-prod`) with the real project ids from Project settings.
10. `npm run firebase:deploy:dev`. Check **Firestore > Rules** starts with
    `// GENERATED` and **Indexes > Single field** lists the `transfers.files`
    exemption.

## Manual device checklist (Android)

Not covered by automated tests (they mock the native modules). The Google
sign-in items need the provider setup above, a rebuilt native app, and the
account screens (task 03).

- [ ] With `google-services.json`: `npm run android` builds and the app starts.
- [ ] Without it: the app builds and runs as a guest.
- [ ] Sign up: `users/{uid}` and `devices/{uuid}` appear in the console; local
      trusted pairs appear under the device.
- [ ] Rename the device: its `label` updates in the console.
- [ ] Pair with another device while signed in: a `devices/{uuid}/pairings/{peerUuid}` doc appears; removing the device in Settings deletes it; a failed PIN writes nothing.
- [ ] Airplane mode, then a cloud write, then back online: the write lands.
- [ ] Delete account in airplane mode: refused, nothing deleted.
- [ ] Delete account online: everything under `users/{uid}` and the Auth user
      are gone.
- [ ] `USE_FIREBASE_EMULATORS: true` on the Android emulator: data shows in
      the emulator UI.
- [ ] Sign in with Google as a guest: the uid stays the same (the anonymous
      account is linked), `users/{uid}` keeps its data, and local trusted
      pairs survive.
- [ ] Cancel the Google account picker: no error banner; the device stays a
      guest.
- [ ] Sign out, then sign in with Google again: the account picker appears.
- [ ] From a non-guest session, sign in with a different Google account: the
      session switches to that account.
- [ ] On an emulator without Google Play Services: Google sign-in shows the
      "missing or out of date" message instead of crashing.

## Manual device checklist (iOS)

Needs a signed build whose provisioning profile includes the Sign in with
Apple capability, plus the plist and URL scheme from the manual setup
checklist. The sign-in items also need the account screens (task 03).

- [ ] With `GoogleService-Info.plist` and `pod install`: `npm run ios` builds
      and the app starts.
- [ ] Sign in with Google as a guest: the uid stays the same, and local
      trusted pairs survive.
- [ ] Sign in with Apple as a guest: the uid stays the same, and local trusted
      pairs survive.
- [ ] Cancel either provider sheet: no error banner; the device stays a guest.
- [ ] Sign out, then sign in with Google again: the account picker appears.
- [ ] From a non-guest session, sign in with a different Google or Apple
      account: the session switches to that account.

## Known limitations

- **No server-side cleanup.** Spark has no Cloud Functions, so nothing runs on
  the server when an account is deleted. `deleteAccount` deletes everything
  from the client (transfers, each device's pairs, devices, the users doc,
  then the Auth user last) and can be re-run after an interruption.
  `purge-user` covers what a client can't: an account whose app is gone, or
  pairs under a device document that was never written (a client can't list a
  parent-less subcollection).
- **Per-file contents aren't checked by the rules** (D7). A tampered client
  could store a malformed file entry, but only in its owner's own history.
- **History paging uses only `finishedAt`** as the cursor, so two transfers
  finishing in the same millisecond at a page boundary could be skipped.
- **Android has no connectivity check** without a new native dependency.
  `deleteAccount` still refuses offline before touching data, because its
  re-authentication needs the network.
- **Web bundle:** with Firebase added, the production bundle is about 940 kB
  (≈280 kB gzipped), and the SDK is loaded even when no config is set.
  Loading it only when configured is a possible later optimisation.
- **No account UI yet.** `SessionManager` (sign up, sign in, sign out,
  delete account) and the native `AuthPort` (including Google and Apple
  sign-in) are ready but no screen calls them yet, so for now only a
  restored session or the tests exercise the cloud path.
- **iOS:** put `GoogleService-Info.plist` (gitignored) in
  `apps/app/ios/WebDrop/`, then `pod install`. A build phase copies it into the
  app when present; without it `FirebaseApp.configure()` is skipped and the
  app runs as a guest, like Android without `google-services.json`. Google
  Sign-In also needs `REVERSED_CLIENT_ID` as a URL scheme in `Info.plist` and
  `WEB_CLIENT_ID` in the plist (see Manual setup checklist). The Sign in with
  Apple entitlement needs a provisioning profile with that capability. The
  Podfile uses static frameworks with `$RNFirebaseDisableSPM` (Firebase from
  CocoaPods).
- **SDK versions:** `firebase` 12 and `@firebase/rules-unit-testing` 5, because
  13 / 6 require Node ≥ 24.12 and the team is on Node 22.
