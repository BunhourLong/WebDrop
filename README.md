# WebDrop

Peer-to-peer file transfer between **Android** and the **web**, over WebRTC data
channels, with a small socket.io service handling room/PIN pairing and SDP+ICE
relay.

An npm-workspaces monorepo. The client is a **bare React Native CLI** app (not
Expo managed); Expo is present only as build tooling so `react-native-web` works
without a hand-rolled webpack config. Android and web are the targets;
`apps/app/ios` is kept so the team can also test on iPhone.

> **Status: scaffold.** The structure, the socket contract and every type
> signature are in place and typecheck; most function bodies are stubs that
> `throw new Error('... not implemented')`. See [Stubs](#stubs).

## Layout

```
webdrop/
├── apps/
│   ├── app/          bare RN CLI client — Android + web
│   └── signalling/   Node + TypeScript socket.io server
└── packages/
    └── shared/       socket event contract (types + zod schemas)
```

`packages/shared` is the single source of truth for everything that crosses the
wire. Both sides import it, so changing an event breaks compilation on the
client and the server together instead of failing at runtime.

## Requirements

| | |
|---|---|
| Node | >= 22.11 |
| JDK | 21 |
| Android SDK | platform 37, build-tools 37.0.0, NDK 27.1.12297006 |
| iOS (optional) | Xcode + CocoaPods; then `cd apps/app/ios && pod install` |

## Setup

```sh
npm install                                   # hoists to the root node_modules

cp apps/app/.env.example        apps/app/.env
cp apps/signalling/.env.example apps/signalling/.env

echo "sdk.dir=$HOME/Library/Android/sdk" > apps/app/android/local.properties
```

## Scripts

Run from the repo root:

| Command | Does |
|---|---|
| `npm start` | Metro, for Android |
| `npm run android` | build + install the debug APK |
| `npm run ios` | build + run on the iOS simulator (after `pod install`) |
| `npm run web` | `expo start --web` |
| `npm run signalling` | signalling server, watch mode (`:4000`) |
| `npm run signalling:start` | signalling server, once |
| `npm run typecheck` | `tsc --noEmit` across all three workspaces |
| `npm run lint` / `npm test` | eslint / jest, in `apps/app` |

Android directly: `cd apps/app/android && ./gradlew assembleDebug`

## apps/app

```
app/                 source
  _styles/           style tokens               -> @styles
  boot/              bootstrap / providers      -> @boot/*
  customs/           font + text customisation  -> @customs/*
  environments/      env constants              -> @environments/*
  navigation/        bottom tabs (react-navigation), same on Android + web
  screens/<Name>/    <Name>Container.tsx (params, data, effects) renders <Name>Screen.tsx (props only)
  components/        BubbleTabBar (Android, bottom) / WebNavBar (web, top)
  store/  hooks/  lib/  types/  constants/
  services/
    signaling/       socket.io-client wrapper
    webrtc/          peer.ts + peer.native.ts + peer.web.ts
    transfer/        chunker + compression (platform-agnostic)
    storage/         MMKV (native) / localStorage (web)
    supabase/        supabase client
assets/images/                                  -> @images
index.js             native entry -> App.tsx
index.web.js         web entry    -> App.tsx
```

Bare specifiers resolve from `app/` (`import x from 'services/...'`), and
`@shared/*` resolves to `packages/shared/src/*`.

**Aliases are declared twice and must stay in sync** — `tsconfig.json` `paths`
for types, `babel.config.js` `module-resolver` for runtime.

Files named `*.native.ts` / `*.web.ts` are picked by Metro per platform; the
matching extensionless file holds the interface both implement.

## apps/signalling

```
src/
  config/env.ts               typed env loader (zod)
  sockets/index.ts            io init + connection handler
  sockets/types.ts            typed AppServer / AppSocket
  sockets/handlers/           room · signaling · pairing
  services/room.service.ts    pure logic, never imports socket.io
  services/pairing.service.ts PIN via node:crypto, TTL, single-use
  store/memory.store.ts       in-memory Maps behind a swappable interface
  utils/                      pino logger, validate/ack helpers
  app.ts                      express: GET /health + CORS only
  server.ts                   http.createServer + attach io
```

Handlers only touch socket/io: zod-validate the payload, call a service, emit.
Services hold the logic and are unit-testable with no server running. No DB,
Redis or auth library — the store is in memory behind an interface.

The service runs through `tsx` (dev and start); there is no `dist` build step.

## Stubs

Function bodies throw `... not implemented`, but the signatures are final and
every stub names the dependency it needs in its own doc comment:

```sh
grep -rn "npm i -w" apps/app/app
```

| Dependency | Needed by | |
|---|---|---|
| `@supabase/supabase-js` | `services/supabase/client.ts` | JS only |
| `react-native-webrtc` | `services/webrtc/peer.native.ts` | **native** — rebuild after |
| `react-native-mmkv` | `services/storage/storage.native.ts` | **native** — rebuild after |

The signalling handlers are **not** stubbed — the room/PIN/relay flow is wired
end to end and calls into the stubbed services.

## Known issue: React Native 0.87 vs Expo SDK

No published Expo SDK targets RN 0.87 yet (SDK 57 targets RN 0.86.3), so
`npx install-expo-modules` cannot run. The consequences are deliberate and
marked in-file:

- **`patches/react-native+0.87.1.patch`** restores `react-native/rn-get-polyfills`,
  which RN 0.87 removed and `@expo/metro-config@57` still requires. It re-exports
  `@react-native/js-polyfills` — exactly what RN's own Metro config uses.
  Applied automatically by `postinstall`.
- **`apps/app/react-native.config.js`** excludes `expo` from Android
  autolinking. Expo is build tooling here; linking its native module would need
  `expo-module-gradle-plugin`, which only `install-expo-modules` installs.
- **`assetRegistryPath`** in `apps/app/metro.config.js` points images at
  `react-native/asset-registry`. RN 0.87 dropped `@react-native/assets-registry`,
  which Expo still uses, so any bundled `.png` failed to resolve on Android.

Separately (monorepo, not RN 0.87): Expo's Metro serves from the repo root, so
`MainApplication.kt` sets `jsMainModulePath = "apps/app/index"`, the same URL
`expo start --web` uses. Keep it.

When an Expo SDK supports RN 0.87: run `npx install-expo-modules`, then delete
the patch, the `postinstall` hook, the `getPolyfills` and `assetRegistryPath`
shims in `apps/app/metro.config.js`, and `apps/app/react-native.config.js`.

## Environment

Only `.env.example` files are committed. The Supabase **anon** key is
public-safe by design (it ships in the client bundle); a service-role key must
never go in `apps/app`.
