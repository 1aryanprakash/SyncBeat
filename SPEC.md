# SyncBeat specification

SyncBeat is an original listening-room app built in the existing GitHub checkout. The pasted project brief defines the scope. The attached problem statement is background material.

## Architecture

React owns the interface and the local audio element. Express owns authentication and library access. A single Node process serializes mutations per room and publishes versioned snapshots over authenticated Socket.IO connections. MongoDB persists the source of truth. Cloudinary stores uploaded media. Browser audio uses an authenticated HTTP Range endpoint and follows the server timeline.

## Implementation milestones

| Phase | Priority | Deliverable | Verification gate |
| --- | --- | --- | --- |
| 0 | P0 | Repository inspection and architecture | Review working tree and remote |
| 1 | P0 | npm workspaces, Express, Vite, MongoDB config | Build, health endpoint |
| 2 | P0 | Auth, room membership, search and licensed audio | Real MongoDB REST and Range tests |
| 3 | P0 | Clock sync, playback state, timers and drift | Unit tests and multiple sockets |
| 4 | P0 | Versioned queue, voting, DJ controls and host transfer | Parallel mutations and authorization |
| 5 | P1 | Chat, reactions, history, profile, admin tools, guests and preloading | Integration tests |
| 6 | P0 | Responsive accessible room and discovery interface | Production build, browser checks |
| 7 | P0 | Coverage, API, setup and viva documentation | Repeatable verification |
| 8 | P0 | Render/Vercel setup and physical-device acceptance | Deployment configuration and measured drift |
| Bonus | P2 | Analyser visualization and deterministic recommendations | After P0 and P1 acceptance |

## Core invariants

- Membership, access policy and playback permissions are checked by the server on every mutation.
- Playback is a versioned position and server timestamp. End timers are guarded by version and recovered from MongoDB.
- Default queue order uses descending vote count, ascending addition time and stable ID. A DJ reorder switches the room to manual order until the queue drains, with later additions appended.
- Presence is tracked per user across sockets. Skip votes count only connected eligible users.
- Private media is accessible only while authorized. Each imported track needs verified licence and attribution.
- Synchronization uses six Cristian samples, selecting the median offset from the three fastest samples. Correct by seeking above 500 ms or by changing rate above 60 ms. Target under 150 ms on three physical devices requires recorded measurement.
- Deployment starts with one backend instance. In-memory coordination requires a shared lease and socket adapter before adding replicas.

## Requirement status

| Priority | Requirement | Status |
| --- | --- | --- |
| P0 | Register, log in, logout, persistent JWT sessions, server RBAC and Socket.IO authentication | Implemented and integration tested |
| P0 | Public and private rooms, links and codes, presence, invite-only discovery, settings and moderation | Implemented. Room join, membership, host succession and bans integration tested |
| P0 | Licensed library search, genre and mood filters, preview, attribution and secure Range streaming | Implemented. Range and private-track authorization integration tested. Reviewed 40-track seed pending |
| P0 | Global and private audio uploads, metadata extraction, licence validation and Cloudinary | Implemented. Live Cloudinary verification pending account configuration |
| P0 | Six-sample timing, scheduled playback, versioned commands, server timers and restart recovery | Implemented and integration tested |
| P0 | Drift correction, autoplay, late join, buffering and visibility recovery, host diagnostics | Implemented. Browser flow tested. Three-physical-device run pending |
| P0 | Queue additions, removal, vote toggles, drag sorting, rollback and vote-to-skip | Implemented. Concurrent additions, stale reorder and simultaneous skip votes integration tested |
| P0 | Responsive discovery, authentication, library, room and admin screens | Implemented, with Chrome smoke verification at desktop and 360 px widths |
| P1 | Guest invitations, public discovery and recently joined rooms | Implemented. Late guest join verified in Chrome |
| P1 | Chat, typing, reactions, mute, seven-day chat TTL | Implemented. Chat and reactions verified in integration tests |
| P1 | Listening history, room history, recent listening, deduplicated listening minutes and top tracks | Implemented |
| P1 | Next-track preloading | Implemented with a secondary audio element and scoped ticket |
| P2 | Frequency-domain visualizer and automatic vibe recommendations | Deferred while physical-device and live-media verification are pending |
