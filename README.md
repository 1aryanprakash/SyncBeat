# SyncBeat

SyncBeat is a MERN music room app with an authenticated music library, shared queue, room roles and server-authoritative playback. The app estimates server time from six Socket.IO samples, then corrects each device's audio position locally.

## Run locally

1. Install Node.js 22.12 through 24, npm and MongoDB. Start local MongoDB or use an Atlas connection string.
2. Run `npm ci` from this repository.
3. Copy `server/.env.example` to `server/.env`. Leave the provided local `MONGO_URI` or substitute your Atlas connection string. Generate a `JWT_SECRET` with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`.
4. Run `npm run dev`. Open `http://localhost:5173`. Vite proxies REST, audio and Socket.IO to port 5000 in development.
5. Register an account and create a room. Register a second account or open its invitation in a separate browser profile to join as a guest.
6. Configure `CLOUDINARY_URL` for uploads. Add approved recordings through the admin or room-host upload form, or run `npm run seed -- path/to/verified-music.json`. See [MUSIC.md](MUSIC.md).

`npm run build` builds the frontend. `npm start` runs the backend. `npm test` runs unit tests and a multi-client integration test with a temporary real MongoDB database. On the first run, the test helper may download MongoDB. Set `TEST_MONGO_URI` to run against an existing disposable test server. The integration test creates and drops a uniquely named database.

If the API reports that MongoDB is unreachable, open `server/.env` and check that `MONGO_URI` points to the intended instance. For Atlas, confirm that the machine's current public IP is allowed and the database user can reach the cluster. For local MongoDB, confirm the service is running at the configured host and port. After startup, `http://localhost:5000/api/v1/health` should return HTTP 200. If port 5000 is already serving SyncBeat, use that running backend.

For browser QA, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to an installed Chrome or Chromium executable, then run `npm run test:browser` from the repository root. Run live Atlas and Cloudinary checks as described in [TESTING_REPORT.md](TESTING_REPORT.md).

## Accounts and room roles

Create separate test accounts through the registration page using passwords you choose. Host is assigned when creating a room. A host can promote a listener to DJ in the Members panel. Use `npm run admin -- email@example.com` to promote an already registered account on your database. Integration credentials are ephemeral fixtures generated inside the test run.

For a local demo, run `npm run demo -w server`. It creates four database accounts and a private room, then prints the room code and random password once. The script is restricted to a local development database.

| Role | Demo email |
| --- | --- |
| Host | host@syncbeat.test |
| DJ | dj@syncbeat.test |
| Listener | listener@syncbeat.test |
| Admin | admin@syncbeat.test |

## Architecture

```mermaid
flowchart LR
  A[React and HTML Audio] <-->|REST and Socket.IO| B[Express and room manager]
  B <-->|Persist state| C[(MongoDB)]
  B <-->|Audio ranges and uploads| D[Cloudinary or licensed media origin]
  B -->|Versioned state and timestamps| A
```

- `client/src/pages` contains discovery, authentication, room, library, profile and admin views.
- `client/src/sync` estimates server time, consumes snapshots and synchronizes the audio element.
- `server/src` contains Express routes, models, room mutation serialization and Socket.IO handlers.
- `server/scripts` contains catalogue import and admin promotion commands.
- `server/test` contains playback, auth, queue, Range and multi-client tests.

Components use React, Vite, Tailwind CSS, React Router, Axios, Zustand, Lucide, Framer Motion, dnd-kit and React Hot Toast. The backend uses Express, MongoDB, Mongoose, Socket.IO, bcrypt, JWT, Zod, Multer, Cloudinary, music-metadata, Helmet, express-rate-limit and dotenv. The player uses HTML Audio and Web Audio gain.

## Environment

| Setting | Purpose |
| --- | --- |
| `MONGO_URI` | Required MongoDB connection string |
| `MONGO_CONNECT_TIMEOUT_MS` | Time allowed for initial MongoDB connection, defaults to 15000 |
| `JWT_SECRET` | Required signing secret of at least 32 characters |
| `JWT_EXPIRES_IN` | JWT session lifetime, defaults to 1d |
| `PORT` | Server port, defaults to 5000 |
| `CLIENT_URL` | Comma-separated origins for REST and Socket.IO |
| `CLOUDINARY_URL` | Server-side credentials for audio and cover uploads |
| `JAMENDO_CLIENT_ID` | Reserved for a future Jamendo catalogue integration |
| `STREAM_URL_TTL_SEC` | Maximum lifetime of a track-scoped ticket |
| `TRUST_PROXY` | Trusted proxy hop count, defaults to 0 |
| `VITE_API_URL` | Public API base including /api/v1 |
| `VITE_SOCKET_URL` | Public Socket.IO origin |
| `SYNCBEAT_PROXY_TARGET` | Vite development proxy target, defaults to localhost port 5000 |

## Deployment

Deploy one backend service from the repository root using [render.yaml](render.yaml). Set the Atlas connection string, allowed frontend origin and Cloudinary credentials in Render. The health check uses /api/v1/health. The backend accepts WebSocket connections on its HTTPS origin. [Render Blueprints](https://render.com/docs/blueprint-spec), [Render WebSockets](https://render.com/docs/websocket).

Import the repository into Vercel with the repository root as the project root. Set `VITE_API_URL` to the backend origin followed by `/api/v1` and `VITE_SOCKET_URL` to the backend origin. Use the actual Vercel origin in `CLIENT_URL`. [Vite on Vercel](https://vercel.com/docs/frameworks/frontend/vite), [Vercel SPA routing](https://vercel.com/kb/guide/why-is-my-deployed-project-giving-404).

Verify the health endpoint, open an invitation deep link, and run the checks in [SYNC_TEST.md](SYNC_TEST.md) against the deployed environment.

## Verification and limitations

- The repository starts with an empty music catalogue until a reviewed manifest is imported or licensed media is uploaded.
- Room mutation ordering, presence and timers assume one backend instance. Deployment restarts can interrupt connections while clients reconnect.
- The on-screen drift is a comparison of the media timeline to server time. It excludes acoustic output latency specific to the device and its speakers or headphones.
- Live Cloudinary upload and playback were verified with a temporary MongoDB instance. Current Atlas connectivity status, remaining deployment verification, and device testing are recorded in [TESTING_REPORT.md](TESTING_REPORT.md).
- The optional recommendation engine and frequency-bar visualizer are outside the current implementation.

See [API.md](API.md), [SPEC.md](SPEC.md), and [VIVA.md](VIVA.md).

## Team

| Name | Roll number | GitHub | Responsibility |
| --- | --- | --- | --- |
| To be filled by the team | — | — | — |
