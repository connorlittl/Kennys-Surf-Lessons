/**
 * Rally's design system, lifted verbatim from the prototype in `rally/`.
 *
 * These are not new choices — same hexes, radii and weights the prototype uses,
 * so the app and the prototype stay one design. When the prototype changes,
 * change it here. Do not introduce a second palette.
 */

export const C = {
  bg: '#0A0912',
  panel: '#141020',
  panel2: '#1B1630',
  raised: '#221B3A',
  line: 'rgba(255,255,255,0.08)',
  line2: 'rgba(255,255,255,0.14)',
  text: '#F4F1FA',
  sub: '#9A93B4',
  faint: '#6B6486',
  heatA: '#FF4531',
  heatB: '#FF9A2E',
  heatC: '#FFD24A',
  go: '#9B5CFF',
  goHi: '#BE93FF',
  going: '#34E0AC',
} as const;

/**
 * HEAT is Rally's signature: a venue reads warmer the more of the crowd it
 * holds. React Native has no CSS gradients and a native gradient dependency is
 * not worth three stops, so `heatAt()` samples the same ramp and returns a flat
 * colour. Bars that want the sweep stack segments instead.
 */
export function heatAt(t: number): string {
  const c = Math.max(0, Math.min(1, t));
  const [from, to, local] =
    c < 0.6 ? [C.heatA, C.heatB, c / 0.6] : [C.heatB, C.heatC, (c - 0.6) / 0.4];
  return mix(from, to, local);
}

function mix(a: string, b: string, t: number): string {
  const pa = hex(a);
  const pb = hex(b);
  const ch = (i: number) => Math.round(pa[i]! + (pb[i]! - pa[i]!) * t);
  return `rgb(${ch(0)}, ${ch(1)}, ${ch(2)})`;
}

function hex(h: string): number[] {
  const v = h.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16));
}

export const radius = { sm: 10, md: 14, lg: 16, xl: 20, pill: 999 } as const;
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 26 } as const;

/**
 * The prototype loads Archivo + Hanken Grotesk from Google Fonts. Bundling them
 * for native is an asset step, not a code one; until then the platform display
 * face carries the same weights and only these two values need to change.
 */
export const weight = {
  regular: '500',
  semi: '600',
  bold: '700',
  heavy: '800',
  black: '900',
} as const;

export const text = {
  h1: { fontSize: 26, fontWeight: weight.black, color: C.text, letterSpacing: -0.4 },
  h2: { fontSize: 20, fontWeight: weight.black, color: C.text, letterSpacing: -0.2 },
  h3: { fontSize: 16, fontWeight: weight.heavy, color: C.text },
  body: { fontSize: 15, fontWeight: weight.regular, color: C.text },
  sub: { fontSize: 13, fontWeight: weight.semi, color: C.sub },
  faint: { fontSize: 12, fontWeight: weight.semi, color: C.faint },
  eyebrow: {
    fontSize: 11,
    fontWeight: weight.heavy,
    color: C.faint,
    letterSpacing: 1.3,
    textTransform: 'uppercase',
  },
} as const;
