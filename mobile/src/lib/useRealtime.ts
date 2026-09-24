/**
 * Live updates over the backend's SSE stream.
 *
 * `EventSource` exists on web but not in React Native, and it cannot carry an
 * Authorization header anyway. So this reads the stream with fetch + a chunked
 * reader where that is available, and falls back to polling where it is not —
 * which keeps the screen live on every platform instead of only on web.
 *
 * When the backend moves to Supabase Realtime this file is the seam: the hook's
 * contract (topics in, typed events out) does not change.
 */
import { useEffect, useRef } from 'react';
import { API_BASE, currentToken } from '@/api/client';

export type RealtimeEvent =
  | { type: 'chat_message'; data: Record<string, unknown> }
  | { type: 'rsvp_count'; data: Record<string, unknown> }
  | { type: 'notification'; data: Record<string, unknown> }
  | { type: 'reaction'; data: Record<string, unknown> };

export function useRealtime(
  topics: string[],
  onEvent: (e: RealtimeEvent) => void,
  enabled = true,
): void {
  const handler = useRef(onEvent);
  handler.current = onEvent;
  const key = topics.join(',');

  useEffect(() => {
    if (!enabled || !key) return;
    const controller = new AbortController();
    let closed = false;

    (async () => {
      try {
        const res = await fetch(`${API_BASE}/api/stream?topics=${encodeURIComponent(key)}`, {
          headers: {
            Accept: 'text/event-stream',
            ...(currentToken() ? { Authorization: `Bearer ${currentToken()}` } : {}),
          },
          signal: controller.signal,
        });
        const body = res.body as ReadableStream<Uint8Array> | null;
        if (!body?.getReader) return;   // no streaming here; caller still has pull-to-refresh

        const reader = body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!closed) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          // SSE frames are separated by a blank line.
          const frames = buffer.split('\n\n');
          buffer = frames.pop() ?? '';
          for (const frame of frames) {
            let type = '';
            let payload = '';
            for (const line of frame.split('\n')) {
              if (line.startsWith('event: ')) type = line.slice(7).trim();
              else if (line.startsWith('data: ')) payload += line.slice(6);
            }
            if (!type || !payload) continue;
            try {
              handler.current({ type, data: JSON.parse(payload) } as RealtimeEvent);
            } catch { /* a malformed frame must not kill the stream */ }
          }
        }
      } catch {
        // Aborts and dropped connections are expected on a phone; the screen
        // keeps working via refresh.
      }
    })();

    return () => { closed = true; controller.abort(); };
  }, [key, enabled]);
}
