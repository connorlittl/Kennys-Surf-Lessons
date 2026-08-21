// In-process pub/sub over Server-Sent Events.
//
// The interface is deliberately two functions — publish(topic, event) and
// subscribe(res, topics) — so swapping the in-memory map for Redis pub/sub
// when a second app server appears is a change to this file only.
// See docs/04-api-architecture.md#scaling-path.
import { SECURITY_HEADERS } from './lib/http.js';

/** topic → Set<client> */
const topics = new Map();
let nextClientId = 1;

export function subscribe(res, topicList, { onClose } = {}) {
  const client = { id: nextClientId++, res, topics: new Set(topicList) };

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
    ...SECURITY_HEADERS,
  });
  res.write(`retry: 3000\n\n`);
  writeEvent(res, 'connected', { topics: [...client.topics] });

  for (const topic of client.topics) {
    if (!topics.has(topic)) topics.set(topic, new Set());
    topics.get(topic).add(client);
  }

  // Proxies drop idle connections; a comment line every 25s keeps it warm.
  const heartbeat = setInterval(() => {
    try { res.write(': ping\n\n'); } catch { cleanup(); }
  }, 25_000);
  heartbeat.unref?.();

  const cleanup = () => {
    clearInterval(heartbeat);
    for (const topic of client.topics) {
      const set = topics.get(topic);
      if (!set) continue;
      set.delete(client);
      if (!set.size) topics.delete(topic);
    }
    onClose?.();
  };

  res.on('close', cleanup);
  res.on('error', cleanup);
  return client;
}

/**
 * Fan out to every subscriber of a topic.
 * `filter(client)` lets callers drop a recipient at send time — that is how a
 * block still applies to a message already in flight.
 */
export function publish(topic, type, data, filter) {
  const set = topics.get(topic);
  if (!set) return 0;
  let delivered = 0;
  for (const client of set) {
    if (filter && !filter(client)) continue;
    try { writeEvent(client.res, type, data); delivered++; } catch { set.delete(client); }
  }
  return delivered;
}

export function subscriberCount(topic) {
  return topics.get(topic)?.size ?? 0;
}

export function closeAll() {
  for (const set of topics.values()) {
    for (const client of set) { try { client.res.end(); } catch { /* already gone */ } }
  }
  topics.clear();
}

// Topic naming — authorisation for each is enforced in routes/stream.js.
export const T = {
  neighborhood: (id, night) => `neighborhood:${id}:${night}`,
  venue: (id, night) => `venue:${id}:${night}`,
  chat: (venueId, night) => `chat:${venueId}:${night}`,
  user: (id) => `user:${id}`,
};

function writeEvent(res, type, data) {
  res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
}
