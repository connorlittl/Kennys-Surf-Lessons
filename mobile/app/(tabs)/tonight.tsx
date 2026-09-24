/** The home screen: where the crowd is going, ranked. Rally's heat card. */
import { useCallback, useState } from 'react';
import { View, Text, FlatList, RefreshControl, Pressable, ScrollView } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, ApiError } from '@/api/client';
import type { Feed, FeedVenue, NightOption } from '@/api/types';
import { Button, Chip, HeatBar, Screen, StateView } from '@/components/ui';
import { C, heatAt, radius, space, text, weight } from '@/design/theme';

export default function TonightScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [nights, setNights] = useState<NightOption[]>([]);
  const [night, setNight] = useState<string | undefined>();
  const [feed, setFeed] = useState<Feed | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyVenue, setBusyVenue] = useState<number | null>(null);

  const load = useCallback(async (isRefresh = false) => {
    isRefresh ? setRefreshing(true) : setLoading(true);
    try {
      if (!nights.length) {
        const n = await api.nights();
        setNights(n.nights);
        if (!night) setNight(n.tonight);
      }
      const f = await api.feed({ night });
      setFeed(f);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load tonight.');
    } finally {
      isRefresh ? setRefreshing(false) : setLoading(false);
    }
  }, [night, nights.length]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  async function toggleRsvp(v: FeedVenue) {
    if (!feed) return;
    setBusyVenue(v.id);
    try {
      if (v.viewer_going) await api.cancelRsvp(v.id, feed.night_date);
      else await api.rsvp(v.id, feed.night_date);
      await load(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update.');
    } finally {
      setBusyVenue(null);
    }
  }

  const max = feed?.venues[0]?.going ?? 1;

  return (
    <Screen>
      <View style={{ paddingTop: insets.top + space.md, paddingHorizontal: space.lg }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <Text style={{ fontSize: 20, fontWeight: weight.black, color: C.text, letterSpacing: 1.6 }}>RALLY</Text>
          <View style={{ flex: 1 }} />
          <Text style={text.sub}>📍 {feed?.neighborhood?.name ?? 'Pacific Beach'}</Text>
        </View>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: space.sm, paddingHorizontal: space.lg, paddingVertical: space.md }}
        style={{ flexGrow: 0 }}
      >
        {nights.map((n) => {
          const on = n.night_date === (feed?.night_date ?? night);
          return (
            <Pressable
              key={n.night_date}
              onPress={() => setNight(n.night_date)}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              accessibilityLabel={n.label.full}
              style={{
                width: 60, paddingVertical: 8, borderRadius: radius.sm,
                backgroundColor: on ? C.text : C.panel, alignItems: 'center',
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: weight.heavy, color: on ? C.bg : C.sub }}>
                {n.is_tonight ? 'Tonight' : n.weekday}
              </Text>
              <Text style={{ fontSize: 16, fontWeight: weight.heavy, color: on ? C.bg : C.faint }}>
                {n.day}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {feed ? (
        <View style={{ paddingHorizontal: space.lg, paddingBottom: space.sm }}>
          <Text style={text.h2}>Where's everyone going?</Text>
          <Text style={text.sub}>
            {feed.total_going.toLocaleString()} people out in {feed.neighborhood?.name ?? 'your area'}
          </Text>
        </View>
      ) : null}

      {loading && !feed ? <StateView kind="loading" /> : null}
      {error && !feed ? (
        <StateView kind="error" title="Couldn't load tonight" body={error}
          action={{ label: 'Try again', onPress: () => void load() }} />
      ) : null}

      {feed ? (
        <FlatList
          data={feed.venues}
          keyExtractor={(v) => String(v.id)}
          contentContainerStyle={{ paddingBottom: insets.bottom + 90, paddingHorizontal: space.md, gap: space.md }}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} tintColor={C.go} />
          }
          ListEmptyComponent={
            <StateView kind="empty" title="Nobody's called it yet"
              body="Be the first to pick a bar for this night." />
          }
          renderItem={({ item }) => (
            <VenueCard
              v={item}
              intensity={item.going / max}
              busy={busyVenue === item.id}
              onToggle={() => void toggleRsvp(item)}
              onChat={() => router.push(`/chat/${item.id}/${feed.night_date}`)}
            />
          )}
        />
      ) : null}
    </Screen>
  );
}

function VenueCard({
  v, intensity, busy, onToggle, onChat,
}: {
  v: FeedVenue; intensity: number; busy: boolean; onToggle: () => void; onChat: () => void;
}) {
  return (
    <View
      style={{
        backgroundColor: C.panel, borderRadius: radius.xl, padding: space.lg,
        borderWidth: 1, borderColor: v.rank === 1 ? 'rgba(255,120,60,0.35)' : C.line,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: space.md }}>
        <Text style={{ fontSize: 24, fontWeight: weight.black, color: v.rank === 1 ? heatAt(0.3) : C.faint, width: 28 }}>
          {v.rank}
        </Text>
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <Text style={{ ...text.h3 }} numberOfLines={1}>{v.name}</Text>
            {v.verified ? <Chip label="✓" tone="verified" /> : null}
            {v.hot ? <Chip label="🔥 HOT" tone="hot" /> : null}
          </View>
          <Text style={text.faint} numberOfLines={1}>
            {[v.category, v.music, `${v.age_restriction}+`].filter(Boolean).join(' · ')}
          </Text>
        </View>
        <Text style={{ fontSize: 20, fontWeight: weight.black, color: heatAt(intensity) }}>
          {v.going.toLocaleString()}
        </Text>
      </View>

      <View style={{ marginTop: space.md }}><HeatBar intensity={intensity} /></View>

      {v.trending_label ? (
        <Text style={{ color: C.heatB, fontSize: 12.5, fontWeight: weight.semi, marginTop: 6 }}>
          {v.trending_label}
        </Text>
      ) : null}

      {v.friends_going > 0 ? (
        <Text style={{ color: C.goHi, fontSize: 12.5, fontWeight: weight.semi, marginTop: 4 }}>
          {v.friends_going} {v.friends_going === 1 ? 'friend' : 'friends'} going
          {v.friends.length ? ` · ${v.friends.map((f) => f.first_name).join(', ')}` : ''}
        </Text>
      ) : null}

      {v.signature_night ? (
        <View style={{ marginTop: space.sm, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text style={{ fontSize: 13 }}>⭐</Text>
          <Text style={{ color: C.text, fontSize: 13, fontWeight: weight.bold }} numberOfLines={1}>
            {v.signature_night.title}
          </Text>
          {v.signature_night.tagline ? (
            <Text style={[text.faint, { flex: 1 }]} numberOfLines={1}>
              {v.signature_night.tagline}
            </Text>
          ) : null}
        </View>
      ) : null}

      {v.lineup.length ? (
        <Text style={{ color: C.goHi, fontSize: 12.5, fontWeight: weight.semi, marginTop: 4 }}>
          🎧 {v.lineup.map((a) => a.name).join(', ')}
        </Text>
      ) : null}

      {v.promotion ? (
        <View style={{ marginTop: space.sm, backgroundColor: C.panel2, borderRadius: radius.sm, padding: 9 }}>
          <Text style={{ color: C.heatB, fontSize: 12.5, fontWeight: weight.bold }}>💥 {v.promotion.title}</Text>
          {v.promotion.description ? (
            <Text style={[text.faint, { marginTop: 2 }]}>{v.promotion.description}</Text>
          ) : null}
        </View>
      ) : null}

      <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.md }}>
        <Button
          label={v.viewer_going ? "You're Going ✓" : "I'm Going"}
          kind={v.viewer_going ? 'going' : 'primary'}
          onPress={onToggle}
          busy={busy}
          style={{ flex: 1 }}
        />
        {v.viewer_going ? <Button label="💬" kind="ghost" onPress={onChat} /> : null}
      </View>
    </View>
  );
}
