# Three-device playback verification

Use a laptop and two phones. Connect one phone through a different network, and use an authorized track that lasts more than two minutes. Keep a record of browser, device, time and network. Use the deployment origin or a reachable local setup configured for the devices' shared origin.

1. Create a room on the laptop. Join with phone A, authorize audio on both and start a track.
2. Start a stopwatch and capture the host diagnostics every five seconds for 60 seconds. Record device offset, RTT, signed drift and playback rate.
3. Join with phone B during playback and authorize audio. Record its initial position and time to settle.
4. Promote phone A to DJ. Seek forward, pause and resume. Check listener commands are unavailable on phone B.
5. Interrupt phone B's network for three seconds or background its browser, restore it, and record recovery.
6. Add another track and vote to skip. Verify exactly one track advance, cleared votes and shared position.
7. Leave from the host account. Verify the longest-present DJ becomes host. Refresh one device and check resume.
8. Compare maximum and 95th-percentile absolute drift during the 60-second interval with the 150 ms target. Record transient drift separately with the triggering action and time to recover.

| Environment | Devices | Sequence | Drift results |
| --- | --- | --- | --- |
| Physical acceptance run | Laptop and two phones | Pending | Unmeasured |

## Local browser measurements

One headless Chrome instance ran two browser contexts on the same Windows machine with a generated test WAV, a local MongoDB process and a local Socket.IO server. The guest context joined after playback started and its `Date.now()` read five minutes ahead of the host clock. The test read the app's absolute drift meter every five seconds over 60 seconds.

| Context | Samples | Median absolute drift | Maximum absolute drift |
| --- | ---: | ---: | ---: |
| Desktop host | 13 | 13 ms | 56 ms |
| 360 px guest with a clock five minutes ahead | 13 | 8 ms | 11 ms |

These values measure local media timelines in a shared-machine browser test. Acoustic and cross-network synchronization measurements are pending.
