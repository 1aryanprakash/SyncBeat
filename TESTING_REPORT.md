# SyncBeat testing report

## Scope and environment

Testing on 4 December 2026 used the existing MERN and Socket.IO application, Windows, Node.js 24.14.0, npm workspaces, and installed Chrome in headless mode. Automated HTTP tests used an isolated real MongoDB process. The running development services were checked on ports 5000 and 5173. Authenticated pings to the configured Atlas and Cloudinary accounts initially succeeded. A later Atlas probe timed out while the running API returned HTTP 503. QA data was scoped to disposable databases and fixtures.

The original SyncBeat brief and problem statement informed the acceptance criteria, including the 150 ms synchronization target across physical devices. There was no team contract in the checkout.

## Results

| Case | Expected | Observed or coverage | Status |
| --- | --- | --- | --- |
| Development startup and health | API serves healthy requests when MongoDB is reachable | Running API returned HTTP 200 during the initial Atlas check and HTTP 503 during a later Atlas outage. Vite returned HTTP 200 | Application behavior passed. Atlas intermittent |
| MongoDB startup failure | Safe actionable failure with nonzero exit | Invoked the actual startup process against a closed local port and verified diagnostic and exit status | Pass |
| Account registration and sessions | Unique account, bcrypt password, valid login, invalid credentials rejected | Supertest exercised signup, duplicate email, login, expiration, malformed token, protected routes and logout | Pass |
| Roles and request safety | Requests follow administrator, host, DJ and listener permissions | API and Socket.IO tests verified role enforcement, CORS, invalid IDs, bans, rate limits and queue restrictions | Pass |
| Upload validation | Reject invalid audio, mismatched cover and oversized audio. Recover from provider failure | Verified 415, 413, 503, and isolated Cloudinary failure rollback | Pass |
| Room lifecycle and queue | Room isolation, host handoff, automatic cleanup, consistent concurrent changes | Verified socket room switching, host transfer, bans, empty room expiry, concurrent joins and queue edits, stale reorder and skip votes | Pass |
| Streaming and library | Private tracks require membership, signed tickets support seeking, search filters catalogue | Verified 206 bytes and Content-Range using a controlled origin, search, and ticket revocation after logout | Pass |
| Playback logic | One authoritative track state, seek and exact-once track advance | Verified playback transitions, late joining, server timer recovery, skew and drift correction thresholds | Pass |
| Browser playback and responsiveness | Three independent browser contexts stay consistent during playback and controls | Verified registration, protected routes, library preview, room playback, pause, forward and backward seeking, local mute, late joins, reconnect, chat history, refresh, queue advance and logout | Pass with local audio |
| Live media upload | Original WAV and artwork pass through the admin form to Cloudinary, MongoDB, library and player | Final live run verified HTTP 201, persisted metadata, private media IDs, byte-range HTTP 206, immediate library availability, preview, and synchronized room playback in three contexts | Pass with isolated local MongoDB |

## Bugs found and addressed

- Startup used a five-second MongoDB deadline and read dotenv from the launch directory. It now loads the server-specific environment, allows a configurable initial connection deadline and gives a sanitized diagnostic for connection, DNS and authentication problems.
- The upload UI had a loading state but no transfer progress. It now shows progress, and the API detects audio from file bytes, checks cover signatures and sizes, stores Cloudinary asset IDs privately, and performs cleanup using the IDs assigned before upload.
- Cloudinary reported request timeout 499 on a 3.2 MB original WAV in this environment. The application now gives uploads up to 120 seconds per asset. Browser verification uses a smaller original WAV to keep the live test independent of large transfer timing.
- Concurrent attempts to switch rooms could leave a socket subscribed to an old room. Room switches now serialize per socket, and a queued command verifies the current room before mutating it.
- An older unauthorized response could clear a newer client session. Session restoration and error handling now check that the request still belongs to the active token.
- The dependency audit flagged the Node WebSocket version selected for Engine.IO's client. The lockfile resolves patched `ws` 8.23.1, the Engine.IO client resolves that version at runtime, and the final `npm audit` reported zero advisories. [GitHub advisory](https://github.com/advisories/GHSA-37g9-w4hg-h9qr).

## Three-context measurements

The successful local Chromium run took 13 samples per context at one-second intervals after seeking and reconnecting. The mobile viewport's browser clock was five minutes ahead. These are media timeline readings on one machine.

| Chromium context | Local audio median / maximum | Cloudinary audio median / maximum |
| --- | ---: | ---: |
| Desktop host, 1440 px | 2 / 5 ms | 3 / 5 ms |
| Mobile guest, 360 px | 4 / 4 ms | 13 / 21 ms |
| Tablet guest, 768 px | 9 / 10 ms | 14 / 16 ms |

## Live media and database

The live form test used a generated 50-second WAV and existing project artwork. It verified that Cloudinary returned both assets, the app saved duration and metadata in the isolated MongoDB instance, and the signed route returned the requested 32 bytes with HTTP 206 and Content-Range. Three Chromium contexts played the upload in a room, including the guests who joined after playback began. Seeking, mute, reconnect and subsequent queue advance passed. The test runner removed the Cloudinary fixtures and its temporary database.

Atlas DNS resolved for all three configured replica hosts, but TCP connections to all three timed out during the later probe. Mongoose could not select a primary, and the development API returned HTTP 503. The final live Cloudinary run used a temporary MongoDB process. Check this machine's network access to the configured Atlas endpoints and the Atlas project IP access list before repeating the combined Atlas and Cloudinary run. [Atlas connection troubleshooting](https://www.mongodb.com/docs/atlas/troubleshoot-connection/).

The production build passed, and 11 automated Node tests passed. There is no lint script in the repository.

## How to upload a licensed song

1. Sign in at `http://localhost:5173/login` with an **administrator** account, then open `http://localhost:5173/admin` and find **Global library upload**. An operator can grant admin access to an existing account with `npm run admin -- email@example.com` on the intended database.
2. Select a supported audio file up to 25 MB, such as MP3, M4A, WAV or FLAC. JPEG, PNG and WebP cover art is optional and limited to 5 MB.
3. Enter **Genre**, **Source**, **Licence** and **Attribution**. Enter **Title** and **Artist** when the audio does not contain them. **Album** and **Moods** are optional. For an externally licensed recording, enter the HTTPS **Source URL** and **Licence URL**.
4. Select **Upload track**. After the transfer and provider save, expect a success toast. Find the track at `http://localhost:5173/library` and use the preview button, or add it from the room queue and start room playback.
5. A **room host** may upload a track for just one room at `http://localhost:5173/room/<CODE>` from **Room settings** → **Private library upload**. The track appears in that room's song picker. Site-wide library uploads require an administrator.

## Reproducing browser verification

From the repository root set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to an installed Chrome or Chromium executable and run `npm run test:browser`. The default run uses a temporary MongoDB process and generated WAV audio. Set `SYNCBEAT_QA_MONGO=1` to test with the configured MongoDB using a new database, and `SYNCBEAT_QA_CLOUDINARY=1` to exercise the live Cloudinary upload. The browser runner only cleans up the database and media IDs generated by that run. Unset both flags for the local suite.

For manual checks, follow [SYNC_TEST.md](SYNC_TEST.md) on a laptop and two phones across at least two networks. Upload an approved MP3 and a cover in both the admin and private room flows. Exercise browser autoplay, forward and backward seeks, track failure recovery, host handoff after a prolonged disconnection, and keyboard navigation. Verify remaining admin management actions on a disposable account and room. The app has queue skip and auto-advance controls. A previous-track transport control is absent.

## Commit summary

- `bb562c9` diagnoses MongoDB startup failures safely.
- `a185368` hardens session responses and room membership.
- `22e28d9` validates uploads, improves Cloudinary failure handling and shows transfer progress.
- `295723a` adds broader API and Chromium coverage and pins the patched WebSocket library.

## Readiness

The application passed the local API and browser suites, including a real media upload and playback. Production sign-off requires restoring and verifying Atlas connectivity, running the combined Atlas and Cloudinary suite, checking the deployed app, and measuring drift across three physical devices. MP3 and room-private upload validation are included in the manual acceptance checklist.
