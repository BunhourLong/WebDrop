# Report 2: changes needed after the Firestore build (SP4)

What Report 2 says versus what was built, by section. Decision numbers
(D1–D15) are those in `firebase/README.md`.

## Throughout

- **Supabase is replaced by Firebase** (Cloud Firestore + Firebase Auth). No
  Supabase code remains.
- **Spark (free) plan, no Cloud Functions** (D1). All server-side logic is
  Security Rules; any text that assumes server code (triggers, scheduled
  cleanup, server-side validation beyond rules) needs rewording.
- **Region:** Firestore Native mode in `asia-southeast1` (D2).
- **Environments:** `demo-webdrop` (local emulators), `webdrop-dev`,
  `webdrop-prod` (D3).

## §6.2 / Table 14: data model

- **All data under `users/{uid}`**: `users/{uid}`,
  `devices/{deviceUuid}`, `devices/{deviceUuid}/pairings/{peerUuid}` (one doc
  per successfully paired device; replaces `trustedPairs`, Oct 16),
  `transfers/{transferId}`. Device and pair docs store their own UUID.
  Full field tables in `firebase/README.md`.
- **New field `HistoryRecord.uploadedAt`**: server time of the upload,
  written with `serverTimestamp()` and enforced `== request.time` (D9).
- **Timestamps** are Firestore `Timestamp`s in the database and epoch ms in
  the app (Table 18 unchanged); event times come from the device clock (D8).
  `finishedAt` may be at most 5 minutes past server time.
- **Not stored:** `HistoryRecord.synced` (derived from pending writes),
  `FileDescriptor.fileId`, `FileDescriptor.compressed`.
- **100-file cap per transfer** (`MAX_FILES_PER_OFFER`, D6).
- **Transfers are write-once** (D10): a rewrite may only change `uploadedAt`.
- **Owner deletes at every level** (D11): needed for clearing history, UC-9
  forget, and account deletion.
- **Validation split (D7, new):** the rules validate every document field and
  the `files` list as a whole (1–100 entries, `fileCount == files.size()`),
  but **not each file's contents**. Rules have no loops and a 1,000-expression
  budget per request; measured on the emulator, full per-file checks fit only
  10 files, a sha256 check alone 73, and no check 170. Per-file contents
  (keys, name length, integer size, MIME length, lowercase 64-hex sha256) are
  enforced by the shared zod schema before every write. Any claim that the
  server rejects a malformed file entry must change.
- **Formats:** UUIDs lowercase v4; `sha256` 64 lowercase hex (D15); labels
  1–40 chars with no leading/trailing whitespace, trimmed by the client (D14).
- **Query limits:** every list query has `limit` ≤ 100; rules deny others
  (D13). Listing `users` is denied.
- **Indexes:** no composite indexes; `transfers.files` is exempt from
  indexing.

## Table 19: interfaces

`CloudGateway` (packages/client):

| Operation | Change |
|---|---|
| `upsertDevice(identity)` | **New** (D4). One idempotent merge write, always with the local `createdAt`. |
| `uploadTransfer(record)` | Returns `false` for guests with no request (U4.2); `permission-denied` on an existing id returns `true` (D10). |
| `fetchTransfers(opts)` | **Signature changed** from `fetchTransfers(since)` to `fetchTransfers({ limit?, startAfterFinishedAt? })`: newest first, default 50, max 100, cursor on `finishedAt`. |
| `upsertPair(pair, deviceUuid)` | Merge write with the local `pairedAt`. |
| `upsertPairs(pairs, deviceUuid)` | **New** (D5). Guest pairs on sign-in, batches of ≤ 500. |
| `deletePair(peerUuid, deviceUuid)` | UC-9. |
| `onSynced(recordId, h)` | Fires once when the record reaches the server; returns an unsubscribe. |
| `deleteAllUserData()` | **New**. Used only by `deleteAccount`; pages of 100, deepest first, idempotent. |
| `ensureUserAccount()` | **New, not in the spec either.** Creates `users/{uid}` if missing, so a failed sign-up write is repaired on the next sign-in. |

`SessionManager` (packages/client):

| Operation | Change |
|---|---|
| `signUp`, `signIn` | Then ensure the users doc, upsert the device, upload guest pairs (D5). Errors are a `SessionError` with a code and a message fit for the UI (e.g. wrong password). |
| `signOut`, `isSignedIn`, `currentSession` | As in Table 19. |
| `start()` | **New.** On app start, restores the session and refreshes the device doc (D4). |
| `deleteAccount(password)` | **New** (D12). Refuse offline → re-authenticate → flush pending writes → `deleteAllUserData` → delete the Auth user last → clear the local cache and sign out. Returns `clearGuestData()` for the UI to offer. Safe to re-run after an interruption. |

**Architecture note (new):** `CloudGateway` and `SessionManager` are
implemented once, against two small interfaces (`FirestorePort`,
`AuthPort`). The web app implements them with the `firebase` SDK and the
Android app with React Native Firebase.

**Integration points (new):** `useRoom` accepts optional hooks so new trusted
pairs (`upsertPair`) and renames (`upsertDevice`) reach the cloud.
`HistoryLogger.record()` (transfer history) and UC-9 forget aren't built yet;
their cloud calls are documented as TODOs in the code.

## Table 27 / Table 28: tests

**Rules (emulator, `firebase/tests/rules.test.ts`)**

| Id | Covers |
|---|---|
| R1 | Unauthenticated: every read and write denied |
| R2 | User A can't touch user B's documents at any level |
| R3 | `users`: valid create; wrong email, extra field, untrimmed name denied; only `displayName` updatable |
| R4 | `devices`: UUID doc id, platform, label bounds, merge update keeps `createdAt` |
| R5 | `pairings` (paired devices): create, stored `peerUuid` == doc id, `lastUsedAt` update, `pairedAt` immutable, delete |
| R6 | `transfers` create: 1 and 100 files allowed; 0, 101, `fileCount` mismatch, bad outcome/direction, negative or fractional `totalBytes`, `finishedAt` before `startedAt` or 10 min ahead, client `uploadedAt`, extra field denied. Per-file cases documented as client-side (D7). |
| R7 | Re-upload: only `uploadedAt` may change |
| R8 | List: `limit(100)` allowed, `limit(101)` and no limit denied |
| R9 | Owner delete at every level |

**Client data layer (web against the emulators, `apps/web/src/services/firebase/cloud.emulator.test.ts`)**

| Id | Covers |
|---|---|
| U4.2 | Guest upload returns `false`; no request made |
| U4.3 | 3-file transfer is one document matching the record |
| U4.4 | **Changed:** a 10-char sha256 is rejected by the client schema (`packages/shared`), not by the rules (D7) |
| U4.5 | Wrong password: clear error, still a guest; sign-out makes a guest |
| U4.6 | Offline write: `onSynced` silent, then fires exactly once after reconnecting |
| D10 | Same record twice: `true` both times, one document |
| D5 | Sign-in uploads 3 guest pairs, no guest history |
| DEL-1 | `deleteAccount` leaves nothing and removes the Auth user |
| DEL-2 | Interrupted after the first batch; a second run finishes |
| DEL-3 | Offline: refused before deleting anything |
| Paging | 120 transfers as 50 / 50 / 20, newest first, no duplicates |

**Also new:** schema and mapper unit tests (`packages/shared`), gateway and
session unit tests with in-memory fakes (`packages/client`), Android tests
with mocked React Native Firebase (`apps/app`), and emulator tests for the
seed and purge scripts. Android on a real device is a manual checklist in
`firebase/README.md`.

## Other changes from the report

- **Admin script `purge-user`** (new): dry run by default; deletes all of
  `users/{uid}` and the Auth user with `--yes`.
- **Emulator seed** (new): two demo users with devices, pairs and ~3 days of
  history.
- **Rules are generated** from a template and the shared constants, so the
  client schema and the rules share one set of limits.
- **Android connectivity:** no network-state check (it would need a new
  native dependency); `deleteAccount` still refuses offline because
  re-authentication needs the network.
- **No account screens yet:** the session API is ready; the UI is not part
  of SP4.
