import { useCallback, useState } from 'react';
import { View, Text, ScrollView, Pressable } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSession } from '@/lib/session';
import { api } from '@/api/client';
import type { PendingFeedbackNight } from '@/api/types';
import { Avatar, Button, Chip, Eyebrow, Panel, Screen } from '@/components/ui';
import { C, radius, space, text, weight } from '@/design/theme';

export default function ProfileScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user, signOut } = useSession();
  const [pending, setPending] = useState<PendingFeedbackNight[]>([]);
  const [venues, setVenues] = useState<{ id: number; name: string }[]>([]);

  useFocusEffect(useCallback(() => {
    // Both are optional extras — a failure here must not break the profile.
    void api.pendingFeedback().then((r) => setPending(r.nights)).catch(() => setPending([]));
    void api.myVenues().then((r) => setVenues(r.venues)).catch(() => setVenues([]));
  }, []));

  if (!user) return null;

  const p = user.privacy;
  const rows: [string, string][] = [
    ['Profile visibility', p.profile_visibility],
    ['Show me in People Going', p.show_in_people_going ? 'On' : 'Off'],
    ['Who sees my plans', p.rsvp_visibility],
    ['Who can message me', p.who_can_message],
  ];

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: space.lg, paddingTop: insets.top + space.lg, paddingBottom: insets.bottom + 90 }}>
        <Text style={text.h1}>You</Text>

        <View style={{ alignItems: 'center', marginTop: space.xl }}>
          <Avatar name={user.first_name} size={92} ring={C.go} />
          <Text style={{ ...text.h2, marginTop: space.md }}>
            {user.first_name}{user.age ? `, ${user.age}` : ''}
          </Text>
          {user.bio ? <Text style={[text.sub, { marginTop: 4, textAlign: 'center' }]}>{user.bio}</Text> : null}
          {user.interests.length ? (
            <Text style={[text.faint, { marginTop: 4 }]}>{user.interests.join(' · ')}</Text>
          ) : null}
        </View>

        {pending.length ? (
          <>
            <View style={{ marginTop: space.xxl, marginBottom: space.sm }}>
              <Eyebrow>Rate where you went</Eyebrow>
            </View>
            {pending.slice(0, 4).map((n) => (
              <Pressable
                key={`${n.venue_id}-${n.night_date}`}
                accessibilityRole="button"
                accessibilityLabel={`Rate ${n.venue_name} on ${n.night_date}`}
                onPress={() => router.push(
                  `/feedback/${n.venue_id}/${n.night_date}?name=${encodeURIComponent(n.venue_name)}`,
                )}
                style={({ pressed }) => ({
                  backgroundColor: pressed ? C.panel2 : C.panel,
                  borderRadius: radius.lg, borderWidth: 1, borderColor: C.line,
                  padding: space.md, marginBottom: space.sm,
                  flexDirection: 'row', alignItems: 'center', gap: space.md,
                })}
              >
                <Text style={{ fontSize: 20 }}>★</Text>
                <View style={{ flex: 1 }}>
                  <Text style={{ ...text.body, fontWeight: weight.bold }}>{n.venue_name}</Text>
                  <Text style={text.faint}>{n.night_date} · anonymous</Text>
                </View>
                <Text style={{ color: C.faint, fontSize: 18 }}>›</Text>
              </Pressable>
            ))}
          </>
        ) : null}

        {venues.length ? (
          <>
            <View style={{ marginTop: space.xxl, marginBottom: space.sm }}>
              <Eyebrow>Your venues</Eyebrow>
            </View>
            {venues.map((v) => (
              <Pressable
                key={v.id}
                accessibilityRole="button"
                accessibilityLabel={`Open the ${v.name} dashboard`}
                onPress={() => router.push(`/venue/${v.id}`)}
                style={({ pressed }) => ({
                  backgroundColor: pressed ? C.panel2 : C.panel,
                  borderRadius: radius.lg, borderWidth: 1, borderColor: C.line,
                  padding: space.md, marginBottom: space.sm,
                  flexDirection: 'row', alignItems: 'center', gap: space.md,
                })}
              >
                <Text style={{ fontSize: 20 }}>🏪</Text>
                <View style={{ flex: 1 }}>
                  <Text style={{ ...text.body, fontWeight: weight.bold }}>{v.name}</Text>
                  <Text style={text.faint}>Crowd, feedback, bookings</Text>
                </View>
                <Text style={{ color: C.faint, fontSize: 18 }}>›</Text>
              </Pressable>
            ))}
          </>
        ) : null}

        <View style={{ marginTop: space.xxl, marginBottom: space.sm }}><Eyebrow>Privacy</Eyebrow></View>
        <Panel>
          {rows.map(([label, value], i) => (
            <View
              key={label}
              style={{
                flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
                paddingVertical: 11,
                borderTopWidth: i === 0 ? 0 : 1, borderTopColor: C.line,
              }}
            >
              <Text style={text.body}>{label}</Text>
              <Text style={{ ...text.sub, fontWeight: weight.bold }}>{value}</Text>
            </View>
          ))}
        </Panel>
        <Text style={[text.faint, { marginTop: space.sm, lineHeight: 17 }]}>
          Rally never shares your location. Other people only see the venue you chose.
        </Text>

        <Button label="Log out" kind="ghost" onPress={() => void signOut()} style={{ marginTop: space.xxl }} />
      </ScrollView>
    </Screen>
  );
}
