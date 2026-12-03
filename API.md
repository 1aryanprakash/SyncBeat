# SyncBeat API

Base path is `/api/v1`. Supply `Authorization: Bearer <token>` for protected REST requests. Set `auth: { token }` when creating a Socket.IO client. Response bodies use `{ success: true, data, message }` or `{ success: false, error: { code, message, details } }`. The stream returns audio bytes and HTTP range headers.

## HTTP endpoints

| Method and path | Access | Input or result |
| --- | --- | --- |
| GET /health | Public | MongoDB readiness |
| POST /auth/register | Public | name, email, password. Returns token and user |
| POST /auth/login | Public | email, password. Returns token and user |
| GET /auth/me | Session | Current user |
| POST /auth/logout | Session | Revoke current session and associated sockets |
| GET /rooms/public | Public | Paginated active public rooms and listener counts |
| POST /rooms | Account | name, visibility PUBLIC or PRIVATE, optional coverUrl. Returns code |
| POST /rooms/:code/guest | Invitation | name. Returns guest token and user |
| POST /rooms/:code/join | Session with code | Record membership and return snapshot |
| POST /rooms/:code/leave | Member | Leave and trigger host succession when needed |
| GET /rooms/:code | Member | Authoritative snapshot |
| PATCH /rooms/:code/settings | Host | Optional name, coverUrl, visibility, whoCanAdd EVERYONE, DJS or HOST, skipThresholdPct 1–100 |
| GET /rooms/:code/history | Member | Paginated playback history |
| POST /rooms/:code/tracks | Host | Multipart private-library audio upload |
| GET /tracks | Session | Search, genre, mood, optional room code in room, and pagination |
| GET /tracks/:id/ticket | Session and track access | Scoped path and expiresInMs |
| GET /tracks/:id/stream | Signed ticket | Pass ticket in query. Supports a single HTTP byte range |
| GET /users/me/stats | Session | Listening minutes, history, top tracks, recent rooms |
| GET /admin/stats | Admin | User, track and active-room counts |
| GET /admin/users | Admin | Paginated users |
| PATCH /admin/users/:id | Admin | disabled boolean |
| GET /admin/rooms | Admin | Paginated rooms |
| DELETE /admin/rooms/:code | Admin | Close the room |
| GET /admin/tracks | Admin | Paginated global catalogue |
| POST /admin/tracks | Admin | Multipart global-library audio upload |
| PATCH /admin/tracks/:id | Admin | Optional isActive, licence, licenceUrl, attribution |
| DELETE /admin/tracks/:id | Admin | Deactivate the global track |

Lists accept `page`, `limit`, and supported `search` and `sort` options. List responses include items, page, limit, total and totalPages. Uploads accept audio and optional cover files, plus title, artist, album, genre, comma-separated moods, source, sourceUrl, licence, licenceUrl and attribution. Supported external sources require source and licence URLs. Audio files are limited to 25 MB and covers to 5 MB.

## Socket.IO

All requests use acknowledgements with `success` and either `data` or `error`. Except join and time sampling, events below require room membership.

| Client sends | Payload | Permission |
| --- | --- | --- |
| time:ping | t0 timestamp | Connected socket |
| room:join | code | Authenticated account or guest with code |
| room:leave | empty | Member |
| room:close | empty | Host |
| playback:command | action PLAY, PAUSE, SEEK or SKIP. positionMs required for SEEK | Host or DJ |
| queue:add | trackId | Room add policy |
| queue:vote | itemId | Member |
| queue:remove | itemId | Owner, host or DJ |
| queue:reorder | ids in full order, version | Host or DJ |
| skip:vote | playId of the currently playing queue entry | Member |
| member:manage | userId and action DJ, LISTENER, MUTE, UNMUTE, KICK, BAN or TRANSFER | Host |
| chat:message | text up to 500 characters | Unmuted member |
| chat:typing | typing boolean | Unmuted member |
| reaction | emoji from room palette | Unmuted member |
| client:drift | driftMs, offsetMs, rttMs, rate, optional playId | Member |

| Server sends | Payload |
| --- | --- |
| time:pong | t0 and serverNow |
| room:snapshot | Playback with populated track, versioned queue, members, skip progress and revision |
| playback:state | trackId, isPlaying, positionMs, updatedAtServer, version, playId and addedBy |
| queue:updated | queue and version |
| skip:progress | voters, votes, needed and active |
| member:joined, member:left, member:roleChanged | code and revision, followed by current snapshot |
| room:settingsUpdated, room:closed | code and revision |
| room:evicted | code and message |
| chat:message, chat:typing | Message or typing user, name and typing status |
| reaction | emoji and userId |
| client:drift | Device metrics and name, sent to the current host |

The join acknowledgement also contains up to 50 recent chat messages. `STALE_QUEUE` returns HTTP-style conflict semantics in the event error and tells the client to restore the authoritative order.

Import [SyncBeat.postman_collection.json](SyncBeat.postman_collection.json) into Postman. Configure collection variables for the base URL, room code and account tokens.
