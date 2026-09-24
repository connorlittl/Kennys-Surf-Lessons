/**
 * Friends: incoming requests, outgoing requests, accepted friends, and search.
 *
 * The backend requires approval both ways, so this screen has to make the
 * difference legible: a request you sent is *waiting*, not a friendship, and a
 * request waiting on you is the one thing that needs an action. Incoming sits
 * at the top for that reason.
 */
import { useCallback, useState } from 'react';
import {
  View, Text, TextInput, SectionList, RefreshControl, Pressable, ActivityIndicator,
} from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, ApiError } from '@/api/client';
import type { Friend, FriendRequest, SearchResult } from '@/api/types';
import { Avatar, Button, Chip, Eyebrow, Screen, StateView } from '@/components/ui';
import { C, radius, space, text, weight } from '@/design/theme';

type Row =
  | { kind: 'incoming'; req: FriendRequest }
  | { kind: 'outgoing'; req: FriendRequest }
  | { kind: 'friend'; friend: Friend }
  | { kind: 'result'; result: SearchResult };

interface Data {
  incoming: FriendRequest[];
  outgoing: FriendRequest[];
  friends: Friend[];
}

export default function FriendsScreen() {
  const insets = useSafeAreaInsets();
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyIds, setBusyIds] = useState<Set<number>>(new Set());

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);

  const load = useCallback(async (isRefresh = false) => {
    isRefresh ? setRefreshing(true) : setLoading(true);
    try {
      const [friendsRes, requestsRes] = await Promise.all([api.friends(), api.friendRequests()]);
      setData({
        friends: friendsRes.friends,
        incoming: requestsRes.incoming,
        outgoing: requestsRes.outgoing,
      });
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load friends.');
    } finally {
      isRefresh ? setRefreshing(false) : setLoading(false);
    }
  }, []);

  // Requests arrive while the app is backgrounded, so refetch on focus rather
  // than only on mount.
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const mark = (id: number, on: boolean) =>
    setBusyIds((prev) => {
      const next = new Set(prev);
      on ? next.add(id) : next.delete(id);
      return next;
    });

  async function respond(req: FriendRequest, action: 'accept' | 'decline') {
    mark(req.request_id, true);
    try {
      await api.respondToRequest(req.request_id, action);
      await load(true);
      if (query.trim().length >= 2) void runSearch(query);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not respond.');
    } finally {
      mark(req.request_id, false);
    }
  }

  async function addFriend(user: SearchResult) {
    mark(user.id, true);
    try {
      const res = await api.sendFriendRequest(user.id);
      const next: SearchResult['relationship'] = res.auto_accepted ? 'friends' : 'requested';
      setResults((rs) => rs.map((r) => (r.id === user.id ? { ...r, relationship: next } : r)));
      await load(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not send the request.');
    } finally {
      mark(user.id, false);
    }
  }

  async function removeFriend(userId: number) {
    mark(userId, true);
    try {
      await api.removeFriend(userId);
      await load(true);
      setResults((rs) => rs.map((r) => (r.id === userId ? { ...r, relationship: 'none' } : r)));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update.');
    } finally {
      mark(userId, false);
    }
  }

  const runSearch = useCallback(async (q: string) => {
    if (q.trim().length < 2) { setResults([]); return; }
    setSearching(true);
    try {
      const res = await api.searchUsers(q.trim());
      setResults(res.users);
    } catch {
      setResults([]);
    } finally {
      setSearching(false);
    }
  }, []);

  function onQueryChange(q: string) {
    setQuery(q);
    // Debounced so a four-letter name is one request, not four.
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(() => void runSearch(q), 250);
  }

  if (loading && !data) {
    return <Screen><Header /><StateView kind="loading" /></Screen>;
  }
  if (error && !data) {
    return (
      <Screen>
        <Header />
        <StateView kind="error" title="Couldn't load friends" body={error}
          action={{ label: 'Try again', onPress: () => void load() }} />
      </Screen>
    );
  }

  const d = data ?? { incoming: [], outgoing: [], friends: [] };
  const searchMode = query.trim().length >= 2;

  // SectionList counts section headers, so an always-present "Your friends"
  // section with no rows would suppress ListEmptyComponent and leave a blank
  // screen. Only emit sections that actually have rows.
  const nothingYet = !d.incoming.length && !d.outgoing.length && !d.friends.length;

  const sections = searchMode
    ? (results.length
        ? [{ title: searching ? 'Searching…' : `Results · ${results.length}`,
             data: results.map((result): Row => ({ kind: 'result', result })) }]
        : [])
    : nothingYet
      ? []
      : [
          ...(d.incoming.length
            ? [{ title: `Requests · ${d.incoming.length}`,
                 data: d.incoming.map((req): Row => ({ kind: 'incoming', req })) }]
            : []),
          ...(d.outgoing.length
            ? [{ title: 'Waiting on them',
                 data: d.outgoing.map((req): Row => ({ kind: 'outgoing', req })) }]
            : []),
          ...(d.friends.length
            ? [{ title: `Your friends · ${d.friends.length}`,
                 data: d.friends.map((friend): Row => ({ kind: 'friend', friend })) }]
            : []),
        ];

  return (
    <Screen>
      <Header badge={d.incoming.length} />
      <View style={{ paddingHorizontal: space.lg, paddingBottom: space.md }}>
        <TextInput
          value={query}
          onChangeText={onQueryChange}
          placeholder="Search people to add"
          placeholderTextColor={C.faint}
          autoCapitalize="none"
          autoCorrect={false}
          accessibilityLabel="Search people"
          style={{
            backgroundColor: C.panel, borderWidth: 1, borderColor: C.line,
            borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 11,
            color: C.text, fontSize: 15,
          }}
        />
      </View>

      <SectionList
        sections={sections}
        keyExtractor={(row) => rowKey(row)}
        contentContainerStyle={{ paddingBottom: insets.bottom + 90, flexGrow: 1 }}
        stickySectionHeadersEnabled={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} tintColor={C.go} />
        }
        renderSectionHeader={({ section }) => (
          <View style={{ paddingHorizontal: space.lg, paddingTop: space.lg, paddingBottom: space.sm }}>
            <Eyebrow>{section.title}</Eyebrow>
          </View>
        )}
        renderItem={({ item }) => (
          <RowView
            row={item}
            busy={busyIds.has(rowBusyId(item))}
            onAccept={(r) => void respond(r, 'accept')}
            onDecline={(r) => void respond(r, 'decline')}
            onAdd={(u) => void addFriend(u)}
            onRemove={(id) => void removeFriend(id)}
          />
        )}
        ListEmptyComponent={
          searchMode
            ? (searching
                ? <StateView kind="loading" />
                : <StateView kind="empty" title="Nobody by that name"
                    body="Only people who allow their profile to be found show up here." />)
            : <StateView kind="empty" title="No friends yet"
                body="Search for someone above. They'll need to accept before you see each other's plans." />
        }
      />
    </Screen>
  );
}

let debounce: ReturnType<typeof setTimeout> | undefined;

function Header({ badge }: { badge?: number }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={{ paddingTop: insets.top + space.md, paddingHorizontal: space.lg, paddingBottom: space.md }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        <Text style={text.h1}>Friends</Text>
        {badge ? <Chip label={`${badge} waiting`} tone="hot" /> : null}
      </View>
    </View>
  );
}

function rowKey(row: Row): string {
  switch (row.kind) {
    case 'incoming': return `in-${row.req.request_id}`;
    case 'outgoing': return `out-${row.req.request_id}`;
    case 'friend': return `fr-${row.friend.id}`;
    case 'result': return `sr-${row.result.id}`;
  }
}

function rowBusyId(row: Row): number {
  switch (row.kind) {
    case 'incoming':
    case 'outgoing': return row.req.request_id;
    case 'friend': return row.friend.id;
    case 'result': return row.result.id;
  }
}

function RowView({
  row, busy, onAccept, onDecline, onAdd, onRemove,
}: {
  row: Row;
  busy: boolean;
  onAccept: (r: FriendRequest) => void;
  onDecline: (r: FriendRequest) => void;
  onAdd: (u: SearchResult) => void;
  onRemove: (id: number) => void;
}) {
  const person =
    row.kind === 'friend' ? row.friend
    : row.kind === 'result' ? row.result
    : row.req.user;

  const subtitle =
    row.kind === 'friend'
      ? (row.friend.tonight
          ? `Tonight · ${row.friend.tonight.venue_name}`
          : (person.age ? `${person.age}` : ''))
      : row.kind === 'outgoing' ? 'Request sent'
      : row.kind === 'incoming' ? 'Wants to be friends'
      : relationshipLabel(row.result.relationship);

  return (
    <View
      style={{
        flexDirection: 'row', alignItems: 'center', gap: space.md,
        paddingHorizontal: space.lg, paddingVertical: 10,
      }}
    >
      <Avatar name={person.first_name} size={44} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ ...text.body, fontWeight: weight.bold }} numberOfLines={1}>
          {person.first_name}
        </Text>
        {subtitle ? (
          <Text
            style={[text.faint, row.kind === 'friend' && row.friend.tonight ? { color: C.goHi } : null]}
            numberOfLines={1}
          >
            {subtitle}
          </Text>
        ) : null}
      </View>

      {busy ? <ActivityIndicator color={C.go} /> : <Actions
        row={row}
        onAccept={onAccept}
        onDecline={onDecline}
        onAdd={onAdd}
        onRemove={onRemove}
      />}
    </View>
  );
}

function Actions({
  row, onAccept, onDecline, onAdd, onRemove,
}: {
  row: Row;
  onAccept: (r: FriendRequest) => void;
  onDecline: (r: FriendRequest) => void;
  onAdd: (u: SearchResult) => void;
  onRemove: (id: number) => void;
}) {
  if (row.kind === 'incoming') {
    return (
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <Button small label="Accept" onPress={() => onAccept(row.req)} />
        <Button small kind="ghost" label="Decline" onPress={() => onDecline(row.req)} />
      </View>
    );
  }
  if (row.kind === 'outgoing') {
    return <Button small kind="ghost" label="Cancel" onPress={() => onRemove(row.req.user.id)} />;
  }
  if (row.kind === 'friend') {
    return <Button small kind="ghost" label="Remove" onPress={() => onRemove(row.friend.id)} />;
  }

  switch (row.result.relationship) {
    case 'friends':
      return <Chip label="Friends" tone="going" />;
    case 'requested':
      return <Chip label="Requested" />;
    case 'awaiting_you':
      return <Button small label="Respond" onPress={() => onAdd(row.result)} />;
    default:
      return <Button small label="Add" onPress={() => onAdd(row.result)} />;
  }
}

function relationshipLabel(r: SearchResult['relationship']): string {
  switch (r) {
    case 'friends': return 'Already friends';
    case 'requested': return 'Request sent';
    case 'awaiting_you': return 'Waiting on you';
    default: return '';
  }
}
