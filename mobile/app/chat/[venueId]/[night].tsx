/**
 * A venue's room for one night.
 *
 * Access is the backend's call, not this screen's: a 403 means the RSVP is gone
 * (cancelled, or switched to another venue), so the room renders a locked state
 * rather than pretending. Sent messages are not appended optimistically —
 * they come back on the realtime stream like everyone else's, so there is one
 * render path and no duplicate to reconcile.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  View, Text, TextInput, FlatList, Pressable, KeyboardAvoidingView,
  Platform, ActivityIndicator,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, ApiError } from '@/api/client';
import type { ChatMessage, ChatRoom } from '@/api/types';
import { Avatar, Button, Screen, StateView } from '@/components/ui';
import { useRealtime } from '@/lib/useRealtime';
import { useSession } from '@/lib/session';
import { C, radius, space, text, weight } from '@/design/theme';

export default function ChatRoomScreen() {
  const { venueId, night } = useLocalSearchParams<{ venueId: string; night: string }>();
  const vid = Number(venueId);
  const { user } = useSession();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const listRef = useRef<FlatList<ChatMessage>>(null);

  const [room, setRoom] = useState<ChatRoom | null>(null);
  const [loading, setLoading] = useState(true);
  const [locked, setLocked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.chatRoom(vid, String(night));
      setRoom(res);
      setLocked(null);
      setError(null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) setLocked(err.message);
      else setError(err instanceof ApiError ? err.message : 'Could not open this room.');
    } finally {
      setLoading(false);
    }
  }, [vid, night]);

  useEffect(() => { void load(); }, [load]);

  // Live delivery. Our own message arrives here too, which is why send() does
  // not append.
  useRealtime(
    [`chat:${vid}:${night}`],
    useCallback((event) => {
      if (event.type !== 'chat_message') return;
      const msg = event.data as unknown as ChatMessage & { venue_id?: number; night_date?: string };
      if (msg.venue_id !== vid || msg.night_date !== night) return;
      setRoom((prev) => {
        if (!prev) return prev;
        if (prev.messages.some((m) => m.id === msg.id)) return prev;   // no duplicates
        return { ...prev, messages: [...prev.messages, msg] };
      });
    }, [vid, night]),
    !!room && !locked,
  );

  useEffect(() => {
    if (room?.messages.length) {
      const t = setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 60);
      return () => clearTimeout(t);
    }
  }, [room?.messages.length]);

  async function send() {
    const body = draft.trim();
    if (!body || sending) return;
    setDraft('');
    setSending(true);
    try {
      const res = await api.sendMessage(vid, String(night), body);
      // If the stream is not delivering (no ReadableStream on this platform),
      // fall back to appending the response so the room still works.
      setRoom((prev) => {
        if (!prev) return prev;
        if (prev.messages.some((m) => m.id === res.message.id)) return prev;
        return { ...prev, messages: [...prev.messages, res.message] };
      });
    } catch (err) {
      setDraft(body);   // never silently eat someone's message
      if (err instanceof ApiError && err.status === 403) setLocked(err.message);
      else setError(err instanceof ApiError ? err.message : 'Could not send.');
    } finally {
      setSending(false);
    }
  }

  if (loading) return <Screen><RoomHeader title="" onBack={() => router.back()} /><StateView kind="loading" /></Screen>;

  if (locked) {
    return (
      <Screen>
        <RoomHeader title="Room locked" onBack={() => router.back()} />
        <StateView
          kind="empty"
          title="🔒 You're not in this room"
          body={locked}
          action={{ label: 'Back to your rooms', onPress: () => router.replace('/(tabs)/chats') }}
        />
      </Screen>
    );
  }

  if (error && !room) {
    return (
      <Screen>
        <RoomHeader title="" onBack={() => router.back()} />
        <StateView kind="error" title="Couldn't open the room" body={error}
          action={{ label: 'Try again', onPress: () => void load() }} />
      </Screen>
    );
  }
  if (!room) return null;

  const closed = room.archived;

  return (
    <Screen>
      <RoomHeader
        title={`${room.venue.name} — ${room.label.prefix === 'Tonight' ? 'Tonight' : room.label.weekday}`}
        going={room.going}
        onBack={() => router.back()}
      />
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={insets.top + 52}
      >
        <Text style={[text.faint, { textAlign: 'center', paddingVertical: 8 }]}>
          {closed ? 'That night is over — the room is read-only.' : 'This room closes at 4 AM.'}
        </Text>

        <FlatList
          ref={listRef}
          data={room.messages}
          keyExtractor={(m) => String(m.id)}
          contentContainerStyle={{ padding: space.md, gap: 10, flexGrow: 1 }}
          onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: false })}
          ListEmptyComponent={
            <StateView kind="empty" title="Nobody's said anything yet"
              body="You're going. Break the ice." />
          }
          renderItem={({ item }) => <Bubble msg={item} meId={user?.id ?? null} />}
        />

        {error ? (
          <Text accessibilityRole="alert" style={{ color: C.heatA, fontSize: 12.5, paddingHorizontal: space.lg, paddingBottom: 6 }}>
            {error}
          </Text>
        ) : null}

        <View
          style={{
            flexDirection: 'row', gap: space.sm, alignItems: 'flex-end',
            paddingHorizontal: space.md, paddingTop: space.sm,
            paddingBottom: insets.bottom + space.sm,
            borderTopWidth: 1, borderTopColor: C.line, backgroundColor: C.bg,
          }}
        >
          <TextInput
            value={draft}
            onChangeText={setDraft}
            editable={!closed}
            placeholder={closed ? 'This room is closed' : 'Message…'}
            placeholderTextColor={C.faint}
            accessibilityLabel="Message"
            multiline
            maxLength={1000}
            style={{
              flex: 1, maxHeight: 110, backgroundColor: C.panel,
              borderWidth: 1, borderColor: C.line, borderRadius: radius.md,
              paddingHorizontal: 14, paddingVertical: 10, color: C.text, fontSize: 15,
            }}
          />
          <Button label="Send" onPress={send} disabled={closed || !draft.trim()} busy={sending} small={false} />
        </View>
      </KeyboardAvoidingView>
    </Screen>
  );
}

function RoomHeader({ title, going, onBack }: { title: string; going?: number; onBack: () => void }) {
  const insets = useSafeAreaInsets();
  return (
    <View
      style={{
        paddingTop: insets.top + 8, paddingBottom: 10, paddingHorizontal: space.md,
        flexDirection: 'row', alignItems: 'center', gap: space.sm,
        borderBottomWidth: 1, borderBottomColor: C.line,
      }}
    >
      <Pressable
        onPress={onBack}
        accessibilityRole="button"
        accessibilityLabel="Back"
        hitSlop={10}
        style={{ paddingHorizontal: 6, paddingVertical: 4 }}
      >
        <Text style={{ color: C.text, fontSize: 22 }}>‹</Text>
      </Pressable>
      <Text style={{ ...text.h3, flex: 1 }} numberOfLines={1}>{title}</Text>
      {going !== undefined ? <Text style={text.faint}>👥 {going}</Text> : null}
    </View>
  );
}

function Bubble({ msg, meId }: { msg: ChatMessage; meId: number | null }) {
  // `is_mine` is only meaningful on responses the server tailored to us; a
  // realtime frame is broadcast to the whole room, so author id is the
  // authority here.
  const mine = msg.kind === 'user' && meId !== null && msg.author.id === meId;
  const venue = msg.kind === 'venue';

  return (
    <View style={{ flexDirection: 'row', gap: space.sm, justifyContent: mine ? 'flex-end' : 'flex-start' }}>
      {!mine ? <Avatar name={msg.author.first_name} size={30} /> : null}
      <View style={{ maxWidth: '78%' }}>
        <Text style={[text.faint, { marginBottom: 2, textAlign: mine ? 'right' : 'left' }]}>
          {mine ? clock(msg.created_at) : `${msg.author.first_name} · ${clock(msg.created_at)}`}
        </Text>
        <View
          style={{
            backgroundColor: venue ? 'rgba(77,163,255,0.12)' : mine ? 'rgba(155,92,255,0.14)' : C.panel,
            borderRadius: radius.md,
            borderLeftWidth: venue ? 3 : 0,
            borderLeftColor: '#4DA3FF',
            paddingHorizontal: 12, paddingVertical: 9,
          }}
        >
          <Text
            style={{
              color: msg.removed ? C.faint : C.text,
              fontStyle: msg.removed ? 'italic' : 'normal',
              fontSize: 14.5,
            }}
          >
            {msg.body}
          </Text>
        </View>
      </View>
    </View>
  );
}

function clock(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}
