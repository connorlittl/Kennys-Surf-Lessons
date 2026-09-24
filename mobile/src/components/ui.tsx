/** Shared primitives. Every visual value comes from the Rally theme. */
import React from 'react';
import {
  View, Text, Pressable, ActivityIndicator, StyleSheet,
  type ViewStyle, type StyleProp,
} from 'react-native';
import { C, radius, space, text, weight, heatAt } from '@/design/theme';

export function Screen({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[s.screen, style]}>{children}</View>;
}

export function Panel({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[s.panel, style]}>{children}</View>;
}

export function Eyebrow({ children }: { children: React.ReactNode }) {
  return <Text style={text.eyebrow}>{children}</Text>;
}

/** Rally's avatar: initial on a colour derived from the name, never random. */
const AVATAR_COLORS = ['#FF4531', '#FF9A2E', '#9B5CFF', '#34E0AC', '#4CC9FF', '#FF6FB5', '#FFD24A', '#7C83FF'];

export function colorFor(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length]!;
}

export function Avatar({ name, size = 40, ring }: { name: string; size?: number; ring?: string }) {
  return (
    <View
      accessible
      accessibilityLabel={name}
      style={{
        width: size, height: size, borderRadius: size / 2,
        backgroundColor: colorFor(name),
        alignItems: 'center', justifyContent: 'center',
        ...(ring ? { borderWidth: 2, borderColor: ring } : {}),
      }}
    >
      <Text style={{ color: C.bg, fontWeight: weight.heavy, fontSize: size * 0.38 }}>
        {(name || '?').trim().charAt(0).toUpperCase()}
      </Text>
    </View>
  );
}

type BtnKind = 'primary' | 'ghost' | 'going' | 'danger';

export function Button({
  label, onPress, kind = 'primary', small, disabled, busy, style,
}: {
  label: string;
  onPress: () => void;
  kind?: BtnKind;
  small?: boolean;
  disabled?: boolean;
  busy?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const palette: Record<BtnKind, { bg: string; fg: string; border?: string }> = {
    primary: { bg: C.go, fg: '#fff' },
    ghost: { bg: 'transparent', fg: C.text, border: C.line2 },
    going: { bg: 'rgba(52,224,172,0.14)', fg: C.going, border: 'rgba(52,224,172,0.5)' },
    danger: { bg: 'rgba(255,69,49,0.14)', fg: C.heatA },
  };
  const p = palette[kind];
  const off = disabled || busy;

  return (
    <Pressable
      onPress={onPress}
      disabled={off}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!off, busy: !!busy }}
      style={({ pressed }) => [
        {
          minHeight: small ? 36 : 48,
          paddingHorizontal: small ? 14 : 18,
          borderRadius: small ? radius.sm : radius.md,
          backgroundColor: p.bg,
          borderWidth: p.border ? 1 : 0,
          borderColor: p.border,
          alignItems: 'center', justifyContent: 'center', flexDirection: 'row',
          opacity: off ? 0.55 : pressed ? 0.8 : 1,
        },
        style,
      ]}
    >
      {busy
        ? <ActivityIndicator color={p.fg} size="small" />
        : <Text style={{ color: p.fg, fontWeight: weight.heavy, fontSize: small ? 13 : 15 }}>{label}</Text>}
    </Pressable>
  );
}

/** The heat bar: three stacked segments approximating Rally's gradient. */
export function HeatBar({ intensity }: { intensity: number }) {
  const pct = Math.max(6, Math.min(1, intensity) * 100);
  return (
    <View style={s.heatTrack}>
      <View style={{ width: `${pct}%`, height: '100%', flexDirection: 'row', borderRadius: radius.pill, overflow: 'hidden' }}>
        {[0.15, 0.5, 0.9].map((stop, i) => (
          <View key={i} style={{ flex: 1, backgroundColor: heatAt(stop) }} />
        ))}
      </View>
    </View>
  );
}

export function Chip({ label, tone = 'neutral' }: { label: string; tone?: 'neutral' | 'hot' | 'verified' | 'going' }) {
  const tones = {
    neutral: { bg: C.panel2, fg: C.sub },
    hot: { bg: 'rgba(255,138,61,0.16)', fg: C.heatB },
    verified: { bg: 'rgba(77,163,255,0.14)', fg: '#4DA3FF' },
    going: { bg: 'rgba(52,224,172,0.14)', fg: C.going },
  } as const;
  const t = tones[tone];
  return (
    <View style={{ backgroundColor: t.bg, borderRadius: radius.pill, paddingHorizontal: 8, paddingVertical: 2 }}>
      <Text style={{ color: t.fg, fontSize: 11, fontWeight: weight.heavy }}>{label}</Text>
    </View>
  );
}

/** One component for the three states every list screen has. */
export function StateView({
  kind, title, body, action,
}: {
  kind: 'loading' | 'empty' | 'error';
  title?: string;
  body?: string;
  action?: { label: string; onPress: () => void };
}) {
  if (kind === 'loading') {
    return (
      <View style={s.state} accessibilityLabel="Loading">
        <ActivityIndicator color={C.go} />
      </View>
    );
  }
  return (
    <View style={s.state}>
      <Text style={{ fontSize: 30, marginBottom: space.md }}>{kind === 'error' ? '🚧' : '🌙'}</Text>
      {title ? <Text style={[text.h3, { textAlign: 'center' }]}>{title}</Text> : null}
      {body ? <Text style={[text.sub, { textAlign: 'center', marginTop: 6 }]}>{body}</Text> : null}
      {action ? <Button label={action.label} onPress={action.onPress} style={{ marginTop: space.lg }} /> : null}
    </View>
  );
}

export function Row({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[s.row, style]}>{children}</View>;
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  panel: {
    backgroundColor: C.panel,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: C.line,
    padding: space.lg,
  },
  heatTrack: {
    height: 6, backgroundColor: 'rgba(255,255,255,0.07)',
    borderRadius: radius.pill, overflow: 'hidden',
  },
  state: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, minHeight: 200 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md },
});
