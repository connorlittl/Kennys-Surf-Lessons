/**
 * Rate a night you actually went to.
 *
 * Aspect scores rather than one star rating, because "3 stars" tells a manager
 * nothing and "wait times: 1, music: 5" tells them exactly what to fix. The
 * screen says plainly that the venue will not see who answered — people are
 * only honest when that is true and they know it.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  View, Text, TextInput, ScrollView, Pressable, KeyboardAvoidingView, Platform,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, ApiError } from '@/api/client';
import type { FeedbackAspect } from '@/api/types';
import { Button, Screen, StateView } from '@/components/ui';
import { C, radius, space, text, weight } from '@/design/theme';

const ASPECTS: { key: FeedbackAspect; label: string }[] = [
  { key: 'music', label: 'Music' },
  { key: 'wait', label: 'Wait times' },
  { key: 'service', label: 'Service' },
  { key: 'value', label: 'Value' },
  { key: 'crowd', label: 'Crowd' },
  { key: 'space', label: 'Space & comfort' },
];

export default function FeedbackScreen() {
  const { venueId, night, name } = useLocalSearchParams<{ venueId: string; night: string; name?: string }>();
  const vid = Number(venueId);
  const insets = useSafeAreaInsets();
  const router = useRouter();

  const [rating, setRating] = useState(0);
  const [scores, setScores] = useState<Partial<Record<FeedbackAspect, number>>>({});
  const [comment, setComment] = useState('');
  const [loading, setLoading] = useState(true);
  const [blocked, setBlocked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const [editing, setEditing] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.myFeedback(vid, String(night));
      if (res.feedback) {
        setRating(res.feedback.rating);
        setScores(res.feedback.scores);
        setComment(res.feedback.comment ?? '');
        setEditing(true);
      }
      if (!res.can_submit) setBlocked('You can only rate a night you said you were going to.');
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) setBlocked(err.message);
      else setError(err instanceof ApiError ? err.message : 'Could not load.');
    } finally {
      setLoading(false);
    }
  }, [vid, night]);

  useEffect(() => { void load(); }, [load]);

  async function submit() {
    if (!rating) return;
    setSaving(true);
    setError(null);
    try {
      await api.submitFeedback(vid, {
        night_date: String(night),
        rating,
        comment: comment.trim() || undefined,
        scores: scores as Record<string, number>,
      });
      setDone(true);
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) setBlocked(err.message);
      else setError(err instanceof ApiError ? err.message : 'Could not save.');
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <Screen><Header onBack={() => router.back()} /><StateView kind="loading" /></Screen>;

  if (blocked) {
    return (
      <Screen>
        <Header onBack={() => router.back()} />
        <StateView kind="empty" title="Not your night to rate" body={blocked}
          action={{ label: 'Go back', onPress: () => router.back() }} />
      </Screen>
    );
  }

  if (done) {
    return (
      <Screen>
        <Header onBack={() => router.back()} />
        <StateView
          kind="empty"
          title="Thanks — that helps"
          body="The venue sees the scores and your comment, never your name."
          action={{ label: 'Done', onPress: () => router.back() }}
        />
      </Screen>
    );
  }

  return (
    <Screen>
      <Header onBack={() => router.back()} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ padding: space.lg, paddingBottom: insets.bottom + 40 }}>
          <Text style={text.h1}>How was {name ?? 'it'}?</Text>
          <Text style={[text.sub, { marginTop: 4 }]}>{String(night)}</Text>

          <View
            style={{
              marginTop: space.md, backgroundColor: 'rgba(52,224,172,0.10)',
              borderRadius: radius.md, padding: space.md,
            }}
          >
            <Text style={{ color: C.going, fontSize: 12.5, fontWeight: weight.semi, lineHeight: 18 }}>
              🔒 Anonymous. The bar sees the ratings and comments, never who wrote them — and
              nothing at all until at least 3 people have answered.
            </Text>
          </View>

          <Text style={[text.eyebrow, { marginTop: space.xxl, marginBottom: space.sm }]}>Overall</Text>
          <Stars value={rating} onChange={setRating} large />

          <Text style={[text.eyebrow, { marginTop: space.xxl, marginBottom: space.sm }]}>
            What worked, what didn't
          </Text>
          {ASPECTS.map((a) => (
            <View
              key={a.key}
              style={{
                flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
                paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: C.line,
              }}
            >
              <Text style={text.body}>{a.label}</Text>
              <Stars
                value={scores[a.key] ?? 0}
                onChange={(v) => setScores((s) => ({ ...s, [a.key]: v }))}
                label={a.label}
              />
            </View>
          ))}

          <Text style={[text.eyebrow, { marginTop: space.xxl, marginBottom: space.sm }]}>
            Anything else
          </Text>
          <TextInput
            value={comment}
            onChangeText={setComment}
            multiline
            maxLength={1000}
            placeholder="What would have made the night better?"
            placeholderTextColor={C.faint}
            accessibilityLabel="Comment"
            style={{
              backgroundColor: C.panel, borderWidth: 1, borderColor: C.line,
              borderRadius: radius.md, padding: 13, color: C.text, fontSize: 15,
              minHeight: 96, textAlignVertical: 'top',
            }}
          />

          {error ? (
            <Text accessibilityRole="alert" style={{ color: C.heatA, fontSize: 13, marginTop: space.sm }}>
              {error}
            </Text>
          ) : null}

          <Button
            label={editing ? 'Update' : 'Send feedback'}
            onPress={submit}
            busy={saving}
            disabled={!rating}
            style={{ marginTop: space.xl }}
          />
          {!rating ? (
            <Text style={[text.faint, { textAlign: 'center', marginTop: space.sm }]}>
              Pick an overall rating to send.
            </Text>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

function Header({ onBack }: { onBack: () => void }) {
  const insets = useSafeAreaInsets();
  return (
    <View
      style={{
        paddingTop: insets.top + 8, paddingBottom: 10, paddingHorizontal: space.md,
        flexDirection: 'row', alignItems: 'center',
        borderBottomWidth: 1, borderBottomColor: C.line,
      }}
    >
      <Pressable onPress={onBack} accessibilityRole="button" accessibilityLabel="Back" hitSlop={10}>
        <Text style={{ color: C.text, fontSize: 22, paddingHorizontal: 6 }}>‹</Text>
      </Pressable>
      <Text style={[text.h3, { marginLeft: 4 }]}>Rate the night</Text>
    </View>
  );
}

function Stars({
  value, onChange, large, label,
}: { value: number; onChange: (v: number) => void; large?: boolean; label?: string }) {
  const size = large ? 34 : 20;
  return (
    <View style={{ flexDirection: 'row', gap: large ? space.sm : 3 }}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Pressable
          key={n}
          onPress={() => onChange(n)}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={`${label ? `${label}: ` : ''}${n} of 5`}
          accessibilityState={{ selected: value >= n }}
        >
          <Text style={{ fontSize: size, opacity: value >= n ? 1 : 0.22 }}>★</Text>
        </Pressable>
      ))}
    </View>
  );
}
