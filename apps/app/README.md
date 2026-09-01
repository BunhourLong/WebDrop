# @webdrop/app

The WebDrop client — a **bare React Native CLI** app (not Expo managed) targeting
**Android and web**. There is no iOS target.

Expo is present as a *build tool only*: `expo/metro-config` supplies the
`react-native-web` aliasing and the web bundler, so `expo start --web` works
without a hand-rolled webpack config. The project stays bare — `android/` is a
normal RN native project and Expo's native modules are not linked.

## Layout

```
app/                 source
  _styles/           shared style tokens        -> @styles
  boot/              app bootstrap / providers  -> @boot/*
  customs/           font + text customisation  -> @customs/*
  environments/      env constants              -> @environments/*
  components/  navigation/  screens/
  store/  hooks/  lib/  types/  constants/
  services/
    signaling/       socket.io-client wrapper
    webrtc/          peer.ts + peer.native.ts + peer.web.ts
    transfer/        chunker + compression (platform-agnostic)
    storage/         MMKV (native) / localStorage (web)
    supabase/        supabase client
assets/images/                                  -> @images
index.js             native entry  -> App.tsx
index.web.js         web entry     -> App.tsx
```

Bare specifiers resolve from `app/` (e.g. `import x from 'services/...'`), and
`@shared/*` resolves to `packages/shared/src/*`. Aliases are declared twice and
must stay in sync: `tsconfig.json` `paths` (types) and `babel.config.js`
`module-resolver` (runtime).

## Running

From the repo root (or with `-w @webdrop/app`):

```sh
npm run start      # Metro, for Android
npm run android    # build + install the debug APK
npm run web        # expo start --web
```

Android build directly:

```sh
cd apps/app/android && ./gradlew assembleDebug
```

## Environment

Copy `.env.example` to `.env`. The Supabase anon key is public-safe; never put a
service-role key in this package.
