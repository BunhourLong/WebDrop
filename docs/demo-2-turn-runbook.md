# Demo #2: TURN transfer benchmark

Use the same sender, receiver, fixture, app build and direction for all profiles. Record the build ID, date, phone and browser/OS versions, network, signalling URL, TURN region and transport. Keep both devices on the same public IP: the current signalling service assigns rooms by public IP, so cross-network testing needs a separate discovery method or change. Same-room results do not establish cross-NAT or internet-wide performance. Record the selected ICE pair rather than inferring the path from the network.

## Fixture and measurement

```sh
node scripts/generate-benchmark-fixture.mjs /tmp/webdrop-benchmark-50mb.bin
shasum -a 256 /tmp/webdrop-benchmark-50mb.bin
```

The file is exactly **50,000,000 bytes** (50 MB decimal), SHA-256 `de8220fed81d3a51f9256a0caad62d581e80e7e28306710cc2b18422a403c4e1`. The generator refuses to overwrite an existing file. Copy that exact file to the sender; check its hash there. Use unique receiver filenames or remove prior outputs before each trial so an old file cannot be mistaken for the new one. Avoid background traffic; keep power, Wi-Fi, browser and devices awake. Record deviations and failures; do not silently discard trials.

Start timing when the receiver accepts the offer. Stop when the receiver's new file is available to open after its save or download completes. Check Download/WebDrop on Android and the browser's download destination on web. Verify the resulting 50,000,000-byte file's SHA-256 against the fixture after stopping the clock. Include any manual save time consistently. Compute goodput as `400 / elapsed seconds` Mbit/s. The target is **60 seconds or less per trial** on the agreed demo network.

## Profiles and six-trial sheet

Use a fresh transfer between trials, reset the destination, and confirm the selected pair using WebRTC diagnostics (for Chrome, `chrome://webrtc-internals`, selected candidate pair and candidate types). Record the candidate types and transport. Cloudflare's TURN usage analytics can corroborate relay use. Run three trials per direction for **each** profile and record any failure and its reason. Report the successful count and the median elapsed time for successful trials.

| Profile | Setup and required evidence |
| --- | --- |
| Baseline | Existing deployment/build and its ordinary ICE configuration, before enabling TURN changes; record selected pair. This measures the starting experience, not a guaranteed path type. |
| Direct | Staging build with TURN available, normal ICE policy, direct connectivity available. Selected pair must have no `relay` candidate; otherwise record path mismatch. |
| Forced relay | Start the web build with `VITE_FORCE_TURN_RELAY=true` or set `FORCE_TURN_RELAY: true` in `apps/app/app/environments/environment.ts` for a native debug build. Verify at least one selected candidate is `relay`. |
| Automatic fallback | Use the default ICE policy on an isolated network where signalling and TURN remain reachable. First confirm that pairing works and a transfer fails with TURN disabled. Enable TURN and repeat. Verify a selected `relay` pair and a matching checksum in both directions. Restore network rules afterward. |

If a profile cannot be configured, or selected-pair evidence is unavailable, mark it **not run / unverified**, not a pass. Use six rows per profile:

| Direction | Trial | Selected local/remote types + transport | Seconds to available file | SHA-256 match | Goodput Mbit/s | Outcome / notes |
| --- | ---: | --- | ---: | --- | ---: | --- |
| Android → web | 1 | | | | | |
| Android → web | 2 | | | | | |
| Android → web | 3 | | | | | |
| Web → Android | 1 | | | | | |
| Web → Android | 2 | | | | | |
| Web → Android | 3 | | | | | |

## Cloudflare TURN setup and staging checklist

TURN is Cloudflare Realtime TURN (managed). The signalling server asks Cloudflare for short-lived ICE servers on each `turn:credentials` request; clients add them to their ICE servers.

1. In the Cloudflare dashboard's Realtime TURN section, create a TURN key. Keep its key ID and API token in a password manager, never in a client, the repo, logs or this sheet.
2. On Render, set `CLOUDFLARE_TURN_KEY_ID` and `CLOUDFLARE_TURN_API_TOKEN` on the signalling service (both or neither; empty = STUN only). Optionally set `TURN_CREDENTIAL_TTL_MS` (default one hour, sent to Cloudflare as whole seconds). Redeploy.
3. Add a spend alert on the Cloudflare account. Relayed traffic is billed per GB; the server only limits requests per socket (10 per minute).
4. Deploy signalling and the clients to an authorized staging environment. Configure HTTPS/WSS and the web origin in `CORS_ORIGINS`. Point web's `VITE_SIGNALLING_URL` and Android's `SIGNALLING_URL` at the same staging endpoint. Set `CLIENT_IP_HEADER` or `TRUST_PROXY_HOPS` for the trusted proxy topology so peers on the same public IP join the same room.
5. Verify before timing: `/health` and pairing work, a joined device's `turn:credentials` acknowledgement returns non-empty `iceServers` and an `expiresAt` (epoch milliseconds), and a forced-relay transfer shows a selected `relay` candidate pair in both directions. Do not print returned credentials in demo evidence. Test UDP and, if used, TCP/TLS separately; do not combine transports without labeling them.
6. Confirm both receiver save paths and independent SHA-256 verification, enough free storage, test-network controls and permission to use the network. Remove controlled blocks after testing. Do not claim benchmark results until the six physical trials per profile are recorded.

## Historical results (local coturn, before Cloudflare)

These were measured locally before the move to Cloudflare; where TURN was used, it was a locally built coturn instance. Rerun the profiles above against Cloudflare TURN for demo acceptance.

### Local baseline

Two isolated Chrome 158 sessions on the same arm64 Mac ran commit `dc29ba0` over loopback. All six 50 MB downloads matched the fixture checksum, and both peers reported a direct path. These timings are a local baseline. Use the physical device matrix for demo acceptance.

| Direction | Trial 1 | Trial 2 | Trial 3 |
| --- | ---: | ---: | ---: |
| Chrome A → Chrome B | 10.12 s | 10.30 s | 10.41 s |
| Chrome B → Chrome A | 9.71 s | 9.62 s | 9.71 s |

### Local TURN verification

Two Chrome sessions on the same Mac transferred the fixture with a locally built coturn instance and STUN disabled. Both peers' selected ICE paths and local history agreed, and every completed file matched the checksum. The fallback test filtered out direct candidates in both sessions while keeping the default ICE policy. With TURN disabled, the control transfer failed in each direction. Separate allocation checks passed over UDP and TCP, and coturn rejected an expired credential.

| Profile | Chrome A → B (seconds) | Chrome B → A (seconds) | Completed |
| --- | --- | --- | ---: |
| Direct with TURN available | 9.56, 9.65, 9.56 | 9.96, 9.89, 9.98 | 6/6 |
| Forced relay | 18.13, 9.65, 20.61 | 19.40, 22.44, 18.63 | 6/6 |
| Automatic fallback, rerun | 19.12, 9.87, 2.89 | 10.34, 2.05, 10.38 | 6/6 |

The initial fallback run completed two transfers in 9.66 and 9.73 seconds, then the third trial timed out at 60 seconds. The full rerun used a separate local signalling instance. The cause of that timeout was not established. Public TURN, TLS and the physical-device benchmark remain to be verified for demo acceptance.

### Android emulator verification

The Android debug build and Chrome paired through local signalling with relay-only ICE enabled on both clients. A 16 KB file transferred in both directions with matching checksums, and the transfer history recorded the relay path. Android recorded the 50 MB transfer as complete over TURN, but the file was unavailable in Downloads by the benchmark deadline. The emulator reported a memory allocation failure during file handling. The 50 MB benchmark requires the receiver to save and open the file within 60 seconds.
