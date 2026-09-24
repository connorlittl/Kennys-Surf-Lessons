/**
 * Typed client for the Tonight backend.
 *
 * Auth is a Bearer token held in secure storage. The API also accepts a cookie
 * (that is how the web client works), and the token the backend returns is the
 * same opaque session token either way — so moving to Supabase Auth later
 * changes where the token comes from, not this file's shape.
 */
import { loadToken, saveToken, clearToken } from '@/lib/storage';
import type {
  Booking, ChatRoom, ChatSummary, Feed, FeedbackSummary, Friend, FriendRequest,
  FriendsResponse, Me, MyFeedback, NightOption, PendingFeedbackNight, Performer,
  RsvpResult, SearchResult, SignatureNight, VenueDashboard,
} from './types';

/**
 * Where the API lives. An emulator cannot reach "localhost" on the host
 * machine, so this is overridable at build time.
 */
export const API_BASE =
  process.env.EXPO_PUBLIC_API_BASE?.replace(/\/$/, '') ?? 'http://localhost:3111';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields?: Record<string, string>;

  constructor(status: number, code: string, message: string, fields?: Record<string, string>) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.fields = fields;
  }

  /** True when the caller should be sent back to sign-in. */
  get isAuth(): boolean {
    return this.status === 401;
  }
}

let cachedToken: string | null = null;
let tokenLoaded = false;

async function authHeader(): Promise<Record<string, string>> {
  if (!tokenLoaded) {
    cachedToken = await loadToken();
    tokenLoaded = true;
  }
  return cachedToken ? { Authorization: `Bearer ${cachedToken}` } : {};
}

export async function setSessionToken(token: string): Promise<void> {
  cachedToken = token;
  tokenLoaded = true;
  await saveToken(token);
}

export async function forgetSession(): Promise<void> {
  cachedToken = null;
  tokenLoaded = true;
  await clearToken();
}

export function currentToken(): string | null {
  return cachedToken;
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(await authHeader()),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'omit',
    });
  } catch {
    // fetch only rejects on a transport failure, which for a nightlife app on a
    // phone is the common case, not the exotic one.
    throw new ApiError(0, 'offline', 'Can\'t reach Rally. Check your connection.');
  }

  const raw = await res.text();
  const data: unknown = raw ? JSON.parse(raw) : {};

  if (!res.ok) {
    const err = (data as { error?: { code?: string; message?: string; fields?: Record<string, string> } }).error;
    throw new ApiError(
      res.status,
      err?.code ?? 'error',
      err?.message ?? 'Something went wrong.',
      err?.fields,
    );
  }
  return data as T;
}

const qs = (params: Record<string, string | number | undefined>): string => {
  const pairs = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  return pairs.length ? `?${pairs.join('&')}` : '';
};

export const api = {
  // ── auth ────────────────────────────────────────────────────────────
  async login(identifier: string, password: string): Promise<Me> {
    const res = await request<{ user: Me; session: { token: string } }>(
      'POST', '/api/auth/login', { identifier, password },
    );
    await setSessionToken(res.session.token);
    return res.user;
  },

  async signup(input: {
    first_name: string; email: string; password: string; date_of_birth: string;
    home_neighborhood_id?: number;
  }): Promise<{ user: Me; dev_code?: string }> {
    const res = await request<{
      user: Me; session: { token: string }; verification: { dev_code?: string };
    }>('POST', '/api/auth/signup', { ...input, accept_terms: true });
    await setSessionToken(res.session.token);
    return { user: res.user, dev_code: res.verification?.dev_code };
  },

  confirmVerification: (code: string) =>
    request<{ user: Me }>('POST', '/api/auth/verify/confirm', { code }),

  me: () => request<{ user: Me; unread_notifications: number }>('GET', '/api/me'),

  async logout(): Promise<void> {
    try { await request('POST', '/api/auth/logout', {}); } finally { await forgetSession(); }
  },

  // ── discovery ───────────────────────────────────────────────────────
  nights: () => request<{ nights: NightOption[]; tonight: string }>('GET', '/api/geo/nights'),

  feed: (p: { neighborhood?: string; night?: string }) =>
    request<Feed>('GET', `/api/feed${qs(p)}`),

  // ── rsvp ────────────────────────────────────────────────────────────
  rsvp: (venue_id: number, night_date: string, guests = 0, guests_plus = false) =>
    request<RsvpResult>('POST', '/api/rsvps', { venue_id, night_date, guests, guests_plus }),

  cancelRsvp: (venue_id: number, night_date: string) =>
    request<{ going: number }>('DELETE', '/api/rsvps', { venue_id, night_date }),

  // ── friends ─────────────────────────────────────────────────────────
  friends: (night?: string) => request<FriendsResponse>('GET', `/api/friends${qs({ night })}`),

  friendRequests: () =>
    request<{ incoming: FriendRequest[]; outgoing: FriendRequest[] }>('GET', '/api/friends/requests'),

  sendFriendRequest: (user_id: number) =>
    request<{ relationship: string; auto_accepted: boolean }>(
      'POST', '/api/friends/requests', { user_id },
    ),

  respondToRequest: (requestId: number, action: 'accept' | 'decline') =>
    request<{ relationship: string }>(
      'POST', `/api/friends/requests/${requestId}/respond`, { action },
    ),

  removeFriend: (user_id: number) =>
    request<{ relationship: string }>('DELETE', '/api/friends', { user_id }),

  searchUsers: (q: string) =>
    request<{ query: string; users: SearchResult[] }>('GET', `/api/users/search${qs({ q })}`),

  // ── chat ────────────────────────────────────────────────────────────
  chats: () => request<{ chats: ChatSummary[] }>('GET', '/api/chats/mine'),

  chatRoom: (venueId: number, night: string) =>
    request<ChatRoom>('GET', `/api/chats/${venueId}/${night}/messages`),

  sendMessage: (venueId: number, night: string, body: string) =>
    request<{ message: import('./types').ChatMessage }>(
      'POST', `/api/chats/${venueId}/${night}/messages`, { body },
    ),

  // ── performers ──────────────────────────────────────────────────────
  performers: (q?: string) =>
    request<{ performers: Performer[] }>('GET', `/api/performers${qs({ q })}`),

  performer: (id: number) =>
    request<{ performer: Performer }>('GET', `/api/performers/${id}`),

  votePerformer: (id: number) =>
    request<{ performer_id: number; voted: boolean; votes: number }>(
      'POST', `/api/performers/${id}/vote`, {},
    ),

  myBookings: () => request<{ bookings: Booking[] }>('GET', '/api/performer-bookings/mine'),

  respondToBooking: (id: number, action: 'confirm' | 'decline') =>
    request<{ booking: Booking }>('POST', `/api/performer-bookings/${id}/respond`, { action }),

  // ── signature nights ────────────────────────────────────────────────
  venueSeries: (venueId: number) =>
    request<{ series: SignatureNight[] }>('GET', `/api/venues/${venueId}/series`),

  // ── feedback ────────────────────────────────────────────────────────
  pendingFeedback: () =>
    request<{ nights: PendingFeedbackNight[] }>('GET', '/api/feedback/pending'),

  myFeedback: (venueId: number, night: string) =>
    request<{ feedback: MyFeedback | null; can_submit: boolean }>(
      'GET', `/api/venues/${venueId}/feedback/mine${qs({ night })}`,
    ),

  submitFeedback: (venueId: number, input: {
    night_date: string; rating: number; comment?: string;
    scores?: Record<string, number>;
  }) => request<{ saved: boolean; updated: boolean }>('POST', `/api/venues/${venueId}/feedback`, input),

  venueFeedback: (venueId: number, days = 30) =>
    request<FeedbackSummary & { days: number }>('GET', `/api/venue/${venueId}/feedback${qs({ days })}`),

  myVenues: () => request<{ venues: { id: number; name: string; verified: boolean }[] }>(
    'GET', '/api/venue/mine',
  ),

  venueDashboard: (venueId: number, night?: string) =>
    request<VenueDashboard>('GET', `/api/venue/${venueId}/dashboard${qs({ night })}`),
};

export type Api = typeof api;
