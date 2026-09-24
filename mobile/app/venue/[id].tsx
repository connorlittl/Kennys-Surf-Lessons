/**
 * The manager's screen.
 *
 * Ordered by what a manager can act on before doors: tonight's crowd, then the
 * single worst-scoring thing guests named, then what the bar is known for, then
 * who is booked. The feedback section leads with the weakest aspect rather than
 * an average, because an average is a scoreboard and a weakness is a to-do.
 */
import { useCallback, useState } from 'react';
import { View, Text, ScrollView, RefreshControl } from 'react-native';
import { useLocalSearchParams, useRouter, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, ApiError } from '@/api/client';
import type { VenueDashboard as Dashboard } from '@/api/types';
import { Button, Chip, Eyebrow, Panel, Screen, StateView } from '@/components/ui';
import { C, heatAt, radius, space, text, weight } from '@/design/theme';

export default function VenueDashboardScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const vid = Number(id);
  const insets = useSafeAreaInsets();
  const router = useRouter();

  const [data, setData] = useState<Dashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (isRefresh = false) => {
    isRefresh ? setRefreshing(true) : setLoading(true);
    try {
      const res = await api.venueDashboard(vid);
      setData(res);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load the dashboard.');
    } finally {
      isRefresh ? setRefreshing(false) : setLoading(false);
    }
  }, [vid]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  if (loading && !data) return <Screen><StateView kind="loading" /></Screen>;
  if (error && !data) {
    return (
      <Screen>
        <StateView kind="error" title="Couldn't load the dashboard" body={error}
          action={{ label: 'Try again', onPress: () => void load() }} />
      </Screen>
    );
  }
  if (!data) return null;

  const t = data.tonight;
  const fb = data.feedback;

  return (
    <Screen>
      <ScrollView
        contentContainerStyle={{
          padding: space.lg, paddingTop: insets.top + space.lg, paddingBottom: insets.bottom + 40,
        }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} tintColor={C.go} />
        }
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <Text style={text.h1}>{data.venue.name}</Text>
          {data.venue.verified ? <Chip label="✓ VERIFIED" tone="verified" /> : null}
        </View>
        <Text style={[text.sub, { marginTop: 2 }]}>{data.label.full}</Text>

        {/* Tonight */}
        <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.lg }}>
          <Stat label="People going" value={t.going.toLocaleString()} accent
            sub={`${t.parties} parties · avg ${t.avg_party_size}`} />
          <Stat label="Rank" value={t.rank ? `#${t.rank}` : '—'} sub={`of ${t.of} nearby`} />
        </View>
        <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.sm }}>
          <Stat label="Last hour" value={`+${t.growth_last_hour}`} sub={`${t.growth_percent}%`} />
          <Stat
            label="vs last week"
            value={t.growth_vs_last_week === null ? '—' : `${t.growth_vs_last_week > 0 ? '+' : ''}${t.growth_vs_last_week}%`}
            sub={t.last_week ? `${t.last_week} that night` : 'no comparable night'}
          />
        </View>

        {/* Feedback — the reason this screen exists */}
        <View style={{ marginTop: space.xxl, marginBottom: space.sm }}>
          <Eyebrow>What guests said · last 30 days</Eyebrow>
        </View>

        {!fb.enough ? (
          <Panel>
            <Text style={text.body}>
              {fb.responses} of {fb.min_responses} responses
            </Text>
            <Text style={[text.faint, { marginTop: 6, lineHeight: 17 }]}>{fb.message}</Text>
          </Panel>
        ) : (
          <>
            <Panel style={{ borderColor: 'rgba(255,120,60,0.35)' }}>
              <Eyebrow>Fix this first</Eyebrow>
              <Text style={{ ...text.h2, color: heatAt(0.2), marginTop: 4 }}>
                {fb.weakest?.label}
              </Text>
              <Text style={text.sub}>
                {fb.weakest?.avg_score} out of 5 · {fb.responses} responses · avg {fb.avg_rating}★ overall
              </Text>
              {fb.strongest ? (
                <Text style={[text.faint, { marginTop: 8 }]}>
                  Strongest: {fb.strongest.label} ({fb.strongest.avg_score})
                </Text>
              ) : null}
            </Panel>

            <View style={{ marginTop: space.md }}>
              {fb.aspects.map((a) => (
                <View key={a.aspect} style={{ marginBottom: 10 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 }}>
                    <Text style={text.sub}>{a.label}</Text>
                    <Text
                      style={{
                        ...text.sub, fontWeight: weight.bold,
                        color: a.aspect === fb.weakest?.aspect ? C.heatA : C.text,
                      }}
                    >
                      {a.avg_score}
                    </Text>
                  </View>
                  <View style={{ height: 6, backgroundColor: 'rgba(255,255,255,0.07)', borderRadius: radius.pill }}>
                    <View
                      style={{
                        width: `${(a.avg_score / 5) * 100}%`, height: '100%',
                        borderRadius: radius.pill,
                        // Deliberately NOT the heat ramp. Heat means "busy" in
                        // this app, and mapping it onto quality made the best
                        // score the reddest bar — the colour fought the data.
                        // Length carries the score; only the worst is called
                        // out, by colour and by the panel above.
                        backgroundColor: a.aspect === fb.weakest?.aspect ? C.heatA : C.sub,
                      }}
                    />
                  </View>
                </View>
              ))}
            </View>

            {fb.comments.length ? (
              <>
                <View style={{ marginTop: space.lg, marginBottom: space.sm }}>
                  <Eyebrow>In their words · anonymous</Eyebrow>
                </View>
                {fb.comments.slice(0, 6).map((c, i) => (
                  <Panel key={i} style={{ marginBottom: space.sm }}>
                    <Text style={text.faint}>{'★'.repeat(c.rating)}{'☆'.repeat(5 - c.rating)} · {c.night_date}</Text>
                    <Text style={[text.body, { marginTop: 4 }]}>{c.comment}</Text>
                  </Panel>
                ))}
              </>
            ) : null}
          </>
        )}

        {/* Signature nights */}
        <View style={{ marginTop: space.xxl, marginBottom: space.sm }}>
          <Eyebrow>Your signature nights</Eyebrow>
        </View>
        {data.signature_nights.length ? (
          data.signature_nights.map((s) => (
            <Panel key={s.id} style={{ marginBottom: space.sm, opacity: s.active ? 1 : 0.5 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                <Text style={text.h3}>{s.title}</Text>
                {!s.active ? <Chip label="Paused" /> : null}
              </View>
              <Text style={text.sub}>
                {s.weekday_name}s{s.starts_at_local ? ` · ${s.starts_at_local}` : ''}
              </Text>
              {s.tagline ? <Text style={[text.faint, { marginTop: 2 }]}>{s.tagline}</Text> : null}
            </Panel>
          ))
        ) : (
          <Panel>
            <Text style={text.sub}>
              Nothing recurring yet. A weekly thing people plan around — trivia, line dancing,
              fish races — is what gets a bar remembered on a slow Wednesday.
            </Text>
          </Panel>
        )}

        {/* Bookings */}
        <View style={{ marginTop: space.xxl, marginBottom: space.sm }}>
          <Eyebrow>Bookings</Eyebrow>
        </View>
        {data.bookings.length ? (
          data.bookings.map((b) => (
            <Panel key={b.id} style={{ marginBottom: space.sm }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <Text style={text.h3}>{b.performer_name}</Text>
                <Chip
                  label={b.status === 'confirmed' ? 'Confirmed' : 'Waiting'}
                  tone={b.status === 'confirmed' ? 'going' : 'neutral'}
                />
              </View>
              <Text style={text.sub}>{b.night_date}</Text>
            </Panel>
          ))
        ) : (
          <Panel>
            <Text style={text.sub}>No acts booked. The DJ board shows who people are asking for.</Text>
          </Panel>
        )}
        <Button
          label="See who people want"
          kind="ghost"
          onPress={() => router.push('/(tabs)/djs')}
          style={{ marginTop: space.sm }}
        />

        <Button label="Back" kind="ghost" onPress={() => router.back()} style={{ marginTop: space.xxl }} />
      </ScrollView>
    </Screen>
  );
}

function Stat({ label, value, sub, accent }: { label: string; value: string; sub?: string; accent?: boolean }) {
  return (
    <View
      style={{
        flex: 1, backgroundColor: C.panel, borderRadius: radius.lg,
        borderWidth: 1, borderColor: C.line, padding: space.md,
      }}
    >
      <Text style={text.eyebrow}>{label}</Text>
      <Text style={{ fontSize: 24, fontWeight: weight.black, color: accent ? heatAt(0.35) : C.text, marginTop: 4 }}>
        {value}
      </Text>
      {sub ? <Text style={[text.faint, { marginTop: 2 }]}>{sub}</Text> : null}
    </View>
  );
}
