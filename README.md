# WebDrop

<p align="center">
  <img src=".github/webdrop.svg" width="560" alt="A phone and a browser pair through a PIN room, then files cross the WebRTC data channel">
</p>

Peer-to-peer file transfer between **Android** and the **web**, over WebRTC data
channels, with a small socket.io service handling room/PIN pairing and SDP+ICE
relay.

An npm-workspaces monorepo with two clients: a **bare React Native CLI** app for
Android (`apps/app`) and a plain **React + Vite** web app (`apps/web`). Logic
both need (the signalling client, the room hook, the transfer and peer
contracts) lives once in `packages/client`. `apps/app/ios` is kept so the team
can also test on iPhone.

> **Status:** rooms, PIN pairing, trusted devices, file transfer (send,
> receive, save on native) and transfer history work on both clients. Only
> compression is still a stub; see [Stubs](#stubs).
>
> **Branches:** `webdrop-hour` holds the logic (server, `packages/*`, app
> services). The screens wired to it (Settings, transfer list, TransferDetail)
> live on `test-filetransfer`, a test UI; the real screens are SP3's.

## Layout

```
webdrop/
├── apps/
│   ├── app/          bare RN CLI client — Android (+ iOS for team testing)
│   ├── web/          React + Vite client — browsers
│   └── signalling/   Node + TypeScript socket.io server
├── firebase/         Firestore rules, indexes, emulator seed, admin scripts
└── packages/
    ├── shared/       socket event contract + Firestore schemas (zod)
    └── client/       client logic shared by apps/app and apps/web
```

`packages/shared` is the single source of truth for everything that crosses the
wire. All sides import it, so changing an event breaks compilation on the
clients and the server together instead of failing at runtime.

## Requirements

| | |
|---|---|
| Node | >= 22.12 (Vite 8) |
| JDK | 21 (also runs the Firestore emulator) |
| Android SDK | platform 37, build-tools 37.0.0, NDK 27.1.12297006 |
| iOS (optional) | Xcode + CocoaPods; then `cd apps/app/ios && pod install` |

## Setup

```sh
npm install                                   # hoists to the root node_modules

cp apps/app/.env.example        apps/app/.env
cp apps/signalling/.env.example apps/signalling/.env
cp apps/web/.env.example        apps/web/.env   # Firebase web config; empty = guest only

echo "sdk.dir=$HOME/Library/Android/sdk" > apps/app/android/local.properties
```

## Scripts

Run from the repo root:

| Command | Does |
|---|---|
| `npm start` | Metro, for Android/iOS (`:8081`) |
| `npm run android` | build + install the debug APK |
| `npm run ios` | build + run on the iOS simulator (after `pod install`) |
| `npm run web` | Vite dev server, `http://localhost:19006` |
| `npm run web:build` | production build to `apps/web/dist` |
| `npm run signalling` | signalling server, watch mode (`:4000`) |
| `npm run signalling:start` | signalling server, once |
| `npm run typecheck` | `tsc --noEmit` across every workspace |
| `npm test` | every workspace: jest (app), vitest (web, client, shared), node:test (signalling) |
| `npm run lint` | eslint, in `apps/app` |
| `npm run firebase:emulators` | Firebase Auth + Firestore emulators, UI on `:4001` |
| `npm run firebase:test` | rules, seed, purge and web cloud tests against the emulators |
| `npm run firebase:seed` | demo users and history in the running emulators |

More Firebase scripts (rules, deploy, purge) in [firebase/README.md](firebase/README.md).

For TURN staging and the 50 MB benchmark, see the [Demo #2 runbook](docs/demo-2-turn-runbook.md).

Android directly: `cd apps/app/android && ./gradlew assembleDebug`

## apps/app

Android (and iOS for team testing), plain React Native CLI + Metro.

```
app/                 source
  _styles/           style tokens               -> @styles
  boot/              bootstrap / providers      -> @boot/*
  customs/           font + text customisation  -> @customs/*
  environments/      env constants              -> @environments/*
  navigation/        root native stack: bottom tabs (Home, History, Settings) + pushed screens (TransferDetail)
  screens/<Name>/    <Name>Container.tsx (params, data, effects) renders <Name>Screen.tsx (props only)
  screens/History/   every transfer, newest first; a row pushes screens/TransferDetail
                     (its files: name, size, total)
  screens/Settings/  trusted devices, remove one (UC-9)
  components/        BubbleTabBar, PairingSheet (UC-2 bottom sheet), PinEntry, PressableScale
                     (press scale + haptic), TransferList (offers + progress)
  lib/deviceLabel.ts first device label: phone model on Android, iPhone/iPad on iOS
  store/  hooks/  types/  constants/
  services/
    webrtc/peer.ts   react-native-webrtc implementation of the Peer contract
    storage/         MMKV implementation of the Storage contract
    files/save.ts    received files (react-native-fs): Android Download/WebDrop, iOS Files › On My iPhone › WebDrop
    firebase/        Firestore client (@react-native-firebase)
assets/fonts/        Newsreader + Instrument Sans (APK assets, Xcode folder ref)
assets/images/                                  -> @images
index.js             entry -> App.tsx
```

Bare specifiers resolve from `app/` (`import x from 'services/...'`), and
`@shared/*` resolves to `packages/shared/src/*`.

**Aliases are declared twice and must stay in sync** — `tsconfig.json` `paths`
for types, `babel.config.js` `module-resolver` for runtime.

## apps/web

React 19 + Vite, written for the browser: semantic HTML, one CSS file
(`src/index.css`, the same design tokens as `apps/app/_styles`), fonts from
Google Fonts. Tests are Vitest + Testing Library on jsdom.

```
index.html           page shell + font links
vite.config.ts       dev/preview on :19006 (in the server's CORS_ORIGINS), test env
src/
  main.tsx           entry -> App.tsx
  App.tsx            top navbar + hash routes: #/ Home, #/history, #/history/<deviceUuid>,
                     #/history/transfer/<id>, #/settings (Home stays mounted, hidden, so the room stays joined)
  index.css
  environment.ts     SIGNALLING_URL (VITE_SIGNALLING_URL), ICE_SERVERS (VITE_ICE_SERVERS)
  device.ts          this browser's identity; first label "Chrome on Windows" from the user agent
  useActiveTab.ts    Web Lock: only one tab per browser joins the room
  screens/<Name>/    <Name>Container.tsx + <Name>Screen.tsx, same pattern as apps/app
  screens/History/   transfer history (loadTransfers); a row links to screens/TransferDetail (its files)
  screens/Settings/  trusted devices, remove one (UC-9)
  components/        PairingPanel (UC-2: show / type the PIN, outcome), PinBoxes, HistoryRow,
                     TransferList (offers + progress), QueuedFiles (files waiting to send, × removes),
                     NotificationBell (Home: ended transfers, 99+ badge, clear each; ionicons icon)
  services/
    peer.ts          RTCPeerConnection implementation of the Peer contract
    storage.ts       localStorage implementation of the Storage contract (in memory
                     when localStorage is blocked)
    firebase/        Firestore + Auth (firebase SDK); VITE_FIREBASE_* in .env
```

The dev server must stay on `:19006`: the signalling server only accepts the
origins in its `CORS_ORIGINS`. A deployed web app needs its HTTPS origin added
there.

## packages/client

Platform-agnostic client code, imported as `@webdrop/client` by both apps.
Never imports `react-native` or the DOM.

```
src/
  signaling.client.ts   socket.io-client wrapper (acks, auto re-join, retries DEVICE_IN_USE)
  useRoom.ts            React hook: join the room, live peer list, rename, PIN pairing,
                        trusted peers (forget, markUsed; a removal tells that device,
                        `pairing:forget`), `link` for transfers
  useTrustedPeers.ts    trusted peers, live, for a screen outside the room (Settings)
  useSecondsLeft.ts     countdown to an epoch-ms deadline (PIN expiry)
  device.ts             `webdrop.device`: this install's UUID + label, made once
                        (native gets crypto.getRandomValues from
                        react-native-get-random-values, imported first in index.js)
  trusted.ts            `webdrop.trusted`: trust, remove, touch, merge; onTrustedChange
  history.ts            `webdrop.history`: pairing outcomes (useRoom) and ended
                        transfers (useTransfers, uploaded to users/{uid}/transfers)
  peer.ts               Peer contract (each app implements it)
  storage.ts            Storage contract (each app implements it); readJson drops
                        a corrupt key instead of crashing
  transfer/             framing (chunker), the send/receive engine with
                        back-pressure + progress + SHA-256 while streaming
                        (transfer, @noble/hashes), offers (controller, at most
                        100 files; a lost channel interrupts and resumes with
                        the same device for 10 min), useTransfers
                        (send/accept/decline/cancel/resume, logs history;
                        formatBytes), compression stub
                        (ArrayBuffer only)
  cloud/                CloudGateway + SessionManager over FirestorePort/AuthPort;
                        data selector + React Query hooks (dataSelector.useQuery.ts)
tests/                  vitest, mirroring src/ (tests/cloud/fakes.ts: in-memory Firebase)
```

## apps/signalling

```
src/
  config/env.ts               typed env loader (zod)
  sockets/index.ts            io init + connection handler
  sockets/types.ts            typed AppServer / AppSocket
  sockets/handlers/           room · signaling · pairing · turn
  services/room.service.ts    pure logic, never imports socket.io
  services/pairing.service.ts PIN via node:crypto, TTL, single-use
  services/turn.service.ts    Cloudflare TURN ICE servers (one POST, 2 s timeout)
  store/memory.store.ts       in-memory Maps behind a swappable interface
  utils/                      pino logger, validate/ack helpers, rateLimit
                              (pairing:create-pin, PIN_RATE_LIMIT per window;
                              turn:credentials, 10 per 60 s)
  app.ts                      express: GET /health + CORS only
  server.ts                   http.createServer + attach io
```

Handlers only touch socket/io: zod-validate the payload, call a service, emit.
Services hold the logic and are unit-testable with no server running. No DB,
Redis or auth library — the store is in memory behind an interface.

The service runs through `tsx` (dev and start); there is no `dist` build step.

## Stubs

Only `packages/client/src/transfer/compression.ts` still throws
`... not implemented`. A stub names the dependency it needs in its doc comment:

```sh
grep -rn "npm i -w" apps
```

Both `Peer`s are implemented: web on the browser's `RTCPeerConnection` (no dependency), native
on `react-native-webrtc` (native module: rebuild Android, `pod install` for iOS). Storage is implemented on both apps (MMKV v4 +
`react-native-nitro-modules` on native, `localStorage` on web).

The signalling server is complete: room/PIN/relay flow end to end, one socket
per device UUID in a room (`DEVICE_IN_USE`), PIN requests rate-limited
(`RATE_LIMITED`).

## Firebase

Every device signs in anonymously on start (no account needed), and its
device, trusted pairs and pairing history go to Cloud Firestore (Native mode,
`asia-southeast1`, Spark plan); transfer history follows. Local storage stays
as a cache the screens read, refreshed from the cloud on start.
`packages/client/src/cloud` holds `CloudGateway` and `SessionManager`; each
app's `services/firebase` wires its SDK (`firebase` on web, React Native
Firebase on Android). Without Firebase config, both apps run local-only. Data model, decisions, emulator use and the
one-time console setup: [firebase/README.md](firebase/README.md).

## Environment

Only `.env.example` files are committed. Firebase config (the native
`google-services.json` / `GoogleService-Info.plist`, and the web config object)
is public-safe by design; Firestore security rules guard the data. A
service-account key must never go in a client (`apps/app`, `apps/web`).
