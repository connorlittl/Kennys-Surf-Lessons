# Rally — mobile app

React Native + Expo + TypeScript, routed with Expo Router. Implements Rally's
design against the existing backend in [`../tonight`](../tonight).

```bash
npm install
npm start          # Expo dev server (iOS / Android / web)
npm run web        # browser
npm run typecheck
npm run export:web # static bundle, used by the smoke tests
```

The API base defaults to `http://localhost:3111`. An emulator cannot reach the
host's `localhost`, so override it:

```bash
EXPO_PUBLIC_API_BASE=http://192.168.1.20:3111 npm start
```

## Layout

```
app/
  _layout.tsx              session provider + stack
  index.tsx                boot gate -> tabs or sign-in
  sign-in.tsx
  (tabs)/
    tonight.tsx            ranked feed, RSVP, heat cards
    friends.tsx            requests in/out, friends, search
    chats.tsx              your rooms
    profile.tsx            privacy summary, sign out
  chat/[venueId]/[night].tsx   the room
src/
  api/       typed client + response types
  design/    Rally's tokens — the single source of colour
  components/ui.tsx        shared primitives
  lib/       session, storage, realtime, async-state hook
```

## Decisions worth knowing

- **Bearer tokens, not cookies.** React Native has no dependable cookie jar. The
  token is the same opaque session token the web client gets in a cookie, kept
  in `expo-secure-store` (Keychain/Keystore) and in `localStorage` on web.
- **Design comes from `rally/`.** `src/design/theme.ts` holds the prototype's
  exact values. Do not introduce a second palette.
- **Realtime reads the SSE stream with `fetch`.** `EventSource` does not exist
  in React Native and cannot send an `Authorization` header anyway. Where
  streaming is unavailable the screens still work via refresh, and a sent
  message falls back to appending the POST response.
- **Message ownership is decided by author id, not `is_mine`.** A realtime frame
  is broadcast to the whole room, so the server cannot tailor that flag.

## Not built yet

Venue detail, party-size sheet, Discover, notifications, the venue dashboard,
and the admin console — all have working backends and web-client equivalents in
`../tonight/public`. Fonts (Archivo / Hanken Grotesk) are not yet bundled.
