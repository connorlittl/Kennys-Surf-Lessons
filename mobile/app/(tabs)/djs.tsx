/**
 * The demand board.
 *
 * A vote is not a like — it is "book this person." The count is public because
 * that is the whole mechanism: venues book against visible demand, and a user
 * who can see their vote moved the number has a reason to cast it.
 */
import { useCallback, useState } from 'react';
import { View, Text, TextInput, FlatList, RefreshControl, Pressable } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, ApiError } from '@/api/client';
import type { Performer } from '@/api/types';
import { Avatar, Chip, Screen, StateView } from '@/components/ui';
import { C, heatAt, radius, space, text, weight } from '@/design/theme';

export default function DjsScreen() {
  const insets = useSafeAreaInsets();
  const [performers, setPerformers] = useState<Performer[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState<number | null>(null);

  const load = useCallback(async (q = query, isRefresh = false) => {
    isRefresh ? setRefreshing(true) : setLoading(true);
    try {
      const res = await api.performers(q.trim() || undefined);
      setPerformers(res.performers);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load the board.');
    } finally {
      isRefresh ? setRefreshing(false) : setLoading(false);
    }
  }, [query]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  async function vote(p: Performer) {
    setBusy(p.id);
    // Optimistic: a vote that lags feels broken, and it is trivially reversible.
    setPerformers((prev) => prev?.map((x) =>
      x.id === p.id
        ? { ...x, viewer_voted: !x.viewer_voted, votes: x.votes + (x.viewer_voted ? -1 : 1) }
        : x) ?? null);
    try {
      const res = await api.votePerformer(p.id);
      setPerformers((prev) => prev?.map((x) =>
        x.id === p.id ? { ...x, viewer_voted: res.voted, votes: res.votes } : x) ?? null);
    } catch (err) {
      setPerformers((prev) => prev?.map((x) =>
        x.id === p.id
          ? { ...x, viewer_voted: p.viewer_voted, votes: p.votes }
          : x) ?? null);
      setError(err instanceof ApiError ? err.message : 'Could not vote.');
    } finally {
      setBusy(null);
    }
  }

  function onQuery(q: string) {
    setQuery(q);
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => void load(q), 260);
  }

  const top = performers?.[0]?.votes ?? 1;

  return (
    <Screen>
      <View style={{ paddingTop: insets.top + space.md, paddingHorizontal: space.lg }}>
        <Text style={text.h1}>Who should play?</Text>
        <Text style={[text.sub, { marginTop: 2 }]}>
          Vote for who you want to see. Bars book against this.
        </Text>
        <TextInput
          value={query}
          onChangeText={onQuery}
          placeholder="Search DJs and acts"
          placeholderTextColor={C.faint}
          autoCapitalize="none"
          accessibilityLabel="Search performers"
          style={{
            marginTop: space.md, backgroundColor: C.panel, borderWidth: 1, borderColor: C.line,
            borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 11,
            color: C.text, fontSize: 15,
          }}
        />
      </View>

      {loading && !performers ? <StateView kind="loading" /> : null}
      {error && !performers ? (
        <StateView kind="error" title="Couldn't load the board" body={error}
          action={{ label: 'Try again', onPress: () => void load() }} />
      ) : null}

      {performers ? (
        <FlatList
          data={performers}
          keyExtractor={(p) => String(p.id)}
          contentContainerStyle={{
            paddingTop: space.md, paddingHorizontal: space.md,
            paddingBottom: insets.bottom + 90, gap: space.sm, flexGrow: 1,
          }}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => void load(query, true)} tintColor={C.go} />
          }
          ListEmptyComponent={
            <StateView kind="empty" title="Nobody matches that"
              body="Try a name or a genre." />
          }
          renderItem={({ item, index }) => (
            <PerformerRow
              p={item}
              rank={index + 1}
              intensity={item.votes / top}
              busy={busy === item.id}
              onVote={() => void vote(item)}
            />
          )}
        />
      ) : null}
    </Screen>
  );
}

let searchTimer: ReturnType<typeof setTimeout> | undefined;

function PerformerRow({
  p, rank, intensity, busy, onVote,
}: { p: Performer; rank: number; intensity: number; busy: boolean; onVote: () => void }) {
  return (
    <View
      style={{
        flexDirection: 'row', alignItems: 'center', gap: space.md,
        backgroundColor: C.panel, borderRadius: radius.lg, padding: space.md,
        borderWidth: 1, borderColor: rank === 1 ? 'rgba(255,120,60,0.3)' : C.line,
      }}
    >
      <Text style={{ width: 22, fontSize: 17, fontWeight: weight.black, color: rank === 1 ? heatAt(0.3) : C.faint }}>
        {rank}
      </Text>
      <Avatar name={p.name} size={44} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text style={{ ...text.h3 }} numberOfLines={1}>{p.name}</Text>
          {p.verified ? <Chip label="✓" tone="verified" /> : null}
        </View>
        {p.genres.length ? (
          <Text style={text.faint} numberOfLines={1}>{p.genres.join(' · ')}</Text>
        ) : null}
        {p.next_booking ? (
          <Text style={{ color: C.going, fontSize: 12.5, fontWeight: weight.semi, marginTop: 2 }}>
            Playing {p.next_booking.venue_name}
          </Text>
        ) : null}
      </View>

      <Pressable
        onPress={onVote}
        disabled={busy}
        accessibilityRole="button"
        accessibilityLabel={p.viewer_voted ? `Remove your vote for ${p.name}` : `Vote for ${p.name}`}
        accessibilityState={{ selected: p.viewer_voted, busy }}
        style={({ pressed }) => ({
          alignItems: 'center', minWidth: 62, paddingVertical: 8, paddingHorizontal: 10,
          borderRadius: radius.md,
          backgroundColor: p.viewer_voted ? 'rgba(155,92,255,0.18)' : C.panel2,
          borderWidth: 1, borderColor: p.viewer_voted ? C.go : 'transparent',
          opacity: pressed || busy ? 0.7 : 1,
        })}
      >
        <Text style={{ fontSize: 15 }}>{p.viewer_voted ? '🔥' : '🤍'}</Text>
        <Text
          style={{
            fontSize: 13, fontWeight: weight.heavy,
            color: p.viewer_voted ? C.goHi : C.sub, marginTop: 1,
          }}
        >
          {p.votes}
        </Text>
      </Pressable>
    </View>
  );
}
