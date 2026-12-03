# SyncBeat viva guide

## Architecture and authentication

1. **What does MERN stand for?** MongoDB stores records, Express handles HTTP, React renders the browser interface, and Node.js runs the backend.
2. **Why use Socket.IO in addition to REST?** REST handles independent requests and Socket.IO keeps open connections for room updates.
3. **What is an authoritative server?** It validates actions and owns the state that all clients display.
4. **What does bcrypt store?** A salted, work-factor-based password hash.
5. **What does a JWT contain?** Signed claims including the user ID, session ID and expiration.
6. **Where is the JWT checked?** Protected REST middleware and the Socket.IO handshake verify it. Room events recheck session validity.
7. **How does logout work?** It removes the MongoDB session and disconnects its sockets. Stream tickets tied to that session stop working.
8. **How do authentication and authorization differ?** Authentication identifies the account. Authorization checks what the account may do.
9. **Why check permission on the server?** A client can send events outside the visible interface.
10. **How is an admin created?** An operator promotes an existing account with the local admin command.
11. **What are middleware functions?** Express runs them along a request's route for tasks such as parsing, authentication and error handling.
12. **What is a Socket.IO room?** A server-managed group of sockets used as the destination of a broadcast.

## Synchronization and state

13. **What is RTT?** Round-trip time is the elapsed time between sending a ping and receiving its acknowledgement.
14. **What is clock offset?** It is the estimated server time minus the browser's wall-clock time.
15. **How does Cristian's algorithm estimate offset?** Compare the server timestamp with the midpoint of the measured request round trip.
16. **Why take six samples?** Multiple measurements reduce sensitivity to a single delayed packet.
17. **Why use the median of the three fastest samples?** Fast samples usually experienced less queueing, and the median limits the influence of one unusual offset.
18. **How does the client estimate server time between samples?** It anchors estimated server time and advances it using the elapsed monotonic performance clock.
19. **How often does the browser resample?** Every thirty seconds, after reconnect, and when the user returns to the tab.
20. **What is the playback anchor?** The position at a server timestamp, plus whether playback advances from that point.
21. **How do you find the current position?** Add elapsed server time while playing and clamp the result to the track duration.
22. **Why schedule a start in the near future?** A short lead time gives more clients a chance to receive the shared state.
23. **What is drift?** The audio element's actual position minus the expected position.
24. **When does soft correction run?** Above 60 ms and up to 500 ms absolute drift, the player uses 0.97× when ahead or 1.03× when behind.
25. **When does hard correction run?** Above 500 ms absolute drift, a seek moves to the expected position if available.
26. **Why check seekability?** The browser can expose metadata before it gives access to the requested audio time.
27. **How does late joining work?** The client receives a versioned snapshot, estimates server time, loads media and seeks to the current position.
28. **How do clients handle autoplay restrictions?** A visible listening button invokes audio playback under a user gesture.
29. **What happens after buffering?** The player rechecks expected position as media becomes playable.
30. **Why use a server-side track-end timer?** All devices should advance once at the same authoritative point.
31. **How do you stop a stale timer?** Compare the captured playback version with the current room state under the room's serialized operation.
32. **What is measurable in the host diagnostics?** Media timeline drift, estimated offset, RTT and playback rate per reporting socket.

## Queue, media and interface

33. **What causes a race in queue updates?** Two operations may read and write overlapping room state while awaiting I/O.
34. **How does SyncBeat serialize mutations?** Each room code gets a promise chain so operations execute in arrival order for that room.
35. **How are votes represented?** Each queue item contains an array of user IDs. The same user's next vote removes their ID.
36. **How is default queue order calculated?** Descending vote count, ascending creation time and then stable item ID.
37. **What does a queue version do?** It identifies an ordered snapshot, allowing the backend to reject drag results based on older queues.
38. **How is the skip threshold calculated?** Multiply active members by the configured percentage and round up.
39. **How does host succession work?** When the host leaves, choose the longest-present DJ or the longest-present remaining member.
40. **What is a Mongoose schema?** A declaration of document fields, types, validation, relationships and indexes.
41. **How does chat expire?** MongoDB's TTL index periodically deletes messages older than seven days.
42. **What does Cloudinary store?** Uploaded audio and cover images. MongoDB stores their metadata and references.
43. **How is track duration found on upload?** music-metadata parses the audio buffer and returns the duration.
44. **What is an HTTP Range request?** A request for specific bytes, typically answered with 206 and Content-Range. Browsers use it to seek without downloading the whole track.
45. **Why issue stream tickets?** HTML audio can request a scoped URL while the API continues to enforce session and private-room access.
46. **Where does React keep state?** Zustand stores the current session, React hooks keep view state, and room snapshots supply shared data.
47. **How does optimistic queue feedback recover?** React displays the intended order while waiting and falls back to the authoritative snapshot after refusal.
48. **How are several tabs counted?** Presence groups sockets by user ID, and listening heartbeats update one record per user and playback instance.
49. **Why does local volume have no room event?** Volume is a property of the listening device. The local gain control is independent of timeline state.
50. **How is the synchronization target demonstrated?** Run the 60-second three-device test, record actual drift and report late-join and recovery observations.
