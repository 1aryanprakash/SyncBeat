import { Track } from './models/index.js';
import { fail } from './http.js';
import { assertMember, isDJ, same, sortedQueue } from './rooms.js';

export async function updateQueue(room, user, action, input) {
  const member = assertMember(room, user._id);
  const controller = isDJ(member);
  if (action === 'add') {
    const allowed = member.role === 'HOST' || room.settings.whoCanAdd === 'EVERYONE' || controller && room.settings.whoCanAdd === 'DJS';
    if (!allowed) fail(403, 'QUEUE_FORBIDDEN', 'The host has restricted song additions');
    if (room.queue.length >= 100) fail(409, 'QUEUE_FULL', 'The queue is full');
    const track = await Track.findOne({ _id: input.trackId, isActive: true, $or: [{ roomId: null }, { roomId: room._id }] }).select('_id');
    if (!track) fail(404, 'TRACK_NOT_FOUND', 'Track unavailable');
    room.queue.push({ trackId: track._id, addedBy: user._id });
  } else if (action === 'reorder') {
    if (!controller) fail(403, 'DJ_REQUIRED', 'Only a host or DJ can reorder tracks');
    if (input.version !== room.queueVersion) fail(409, 'STALE_QUEUE', 'The queue changed while you were moving tracks');
    const byId = new Map(room.queue.map((item) => [String(item._id), item]));
    if (new Set(input.ids).size !== byId.size || input.ids.length !== byId.size || input.ids.some((itemId) => !byId.has(itemId))) {
      fail(400, 'INVALID_ORDER', 'Send the complete queue in the new order');
    }
    room.queue = input.ids.map((queueId) => byId.get(queueId));
    room.manualOrder = room.queue.length > 0;
  } else {
    const item = room.queue.id(input.itemId);
    if (!item) fail(404, 'QUEUE_ITEM_NOT_FOUND', 'This song is no longer queued');
    if (action === 'vote') {
      if (item.votes.some((voter) => same(voter, user._id))) item.votes.pull(user._id);
      else item.votes.push(user._id);
    } else {
      if (!controller && !same(item.addedBy, user._id)) fail(403, 'QUEUE_FORBIDDEN', 'You can remove songs you added');
      room.queue.pull(item._id);
    }
  }
  if (!room.queue.length) room.manualOrder = false;
  room.queue = sortedQueue(room);
  room.queueVersion += 1;
}
