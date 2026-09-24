// Shapes returned by the Tonight backend (tonight/server).
//
// Hand-written rather than generated: the backend's serializers are allow-lists,
// so if a field is not here the API genuinely does not return it. Keeping these
// narrow is how the client stays honest about what it is allowed to know.

export type Relationship = 'none' | 'requested' | 'awaiting_you' | 'friends';

export interface PublicUser {
  id: number;
  first_name: string;
  age: number | null;
  profile_photo_url: string | null;
  gender?: string | null;
  bio?: string | null;
  is_self?: boolean;
}

export interface PrivacySettings {
  profile_visibility: 'everyone' | 'attendees' | 'nobody';
  show_in_people_going: boolean;
  rsvp_visibility: 'everyone' | 'friends' | 'nobody';
  who_can_message: 'everyone' | 'attendees' | 'nobody';
  notify_trending: boolean;
  notify_promotions: boolean;
  notify_friends: boolean;
  notify_chat: boolean;
}

export interface Me extends PublicUser {
  email: string | null;
  phone: string | null;
  role: 'USER' | 'VENUE_ADMIN' | 'PLATFORM_ADMIN';
  status: 'active' | 'suspended' | 'banned';
  verified: boolean;
  home_neighborhood_id: number | null;
  interests: string[];
  privacy: PrivacySettings;
}

export interface NightLabel {
  prefix: string;
  weekday: string;
  date_label: string;
  full: string;
}

export interface Promotion {
  id: number;
  venue_id: number;
  venue_name: string | null;
  title: string;
  description: string | null;
  starts_at: string;
  ends_at: string;
  image_url: string | null;
  audience: string[];
  active: boolean;
}

export interface FeedVenue {
  id: number;
  slug: string;
  name: string;
  neighborhood: string | null;
  category: string | null;
  music: string | null;
  age_restriction: number;
  address: string | null;
  verified: boolean;
  rank: number;
  going: number;
  parties: number;
  last_hour: number;
  hot: boolean;
  trending_label: string | null;
  viewer_going: boolean;
  promotion: Promotion | null;
  distance_miles?: number | null;
  friends_going: number;
  friends: { id: number; first_name: string; profile_photo_url: string | null }[];
  signature_night: SignatureNight | null;
  lineup: LineupAct[];
}

export interface Feed {
  night_date: string;
  label: NightLabel;
  neighborhood: { id: number; name: string; slug: string } | null;
  total_going: number;
  venues: FeedVenue[];
}

export interface NightOption {
  night_date: string;
  weekday: string;
  day: number;
  is_tonight: boolean;
  label: NightLabel;
}

export interface FriendRequest {
  request_id: number;
  created_at: string;
  user: PublicUser;
}

export interface Friend extends PublicUser {
  friends_since: string;
  tonight: { venue_id: number; venue_name: string | null } | null;
}

export interface FriendsResponse {
  night_date: string;
  count: number;
  pending_incoming: number;
  friends: Friend[];
}

export interface SearchResult extends PublicUser {
  relationship: Relationship;
}

export interface ChatSummary {
  venue_id: number;
  venue_name: string;
  photo_url: string | null;
  night_date: string;
  label: NightLabel;
  archived: boolean;
  going: number;
  message_count: number;
  last_message: string | null;
  last_message_at: string | null;
}

export interface ChatMessage {
  id: number;
  kind: 'user' | 'venue' | 'system';
  body: string;
  removed: boolean;
  created_at: string;
  author: { id: number | null; first_name: string; profile_photo_url: string | null };
  is_mine: boolean;
  reactions: { emoji: string; count: number; mine: boolean }[];
}

export interface ChatRoom {
  venue: { id: number; name: string };
  night_date: string;
  label: NightLabel;
  archived: boolean;
  going: number;
  messages: ChatMessage[];
  has_more: boolean;
}

export interface RsvpResult {
  rsvp: {
    venue_id: number;
    night_date: string;
    status: 'going' | 'not_going';
    guests: number;
    guests_plus: boolean;
    party_size: number;
    party_label: string;
  };
  going: number;
  chat: { venue_id: number; night_date: string; unlocked: boolean };
  switched_from: { venue_id: number; name: string; going: number } | null;
}

// ── Signature nights ────────────────────────────────────────────────────
export interface SignatureNight {
  id: number;
  venue_id: number;
  venue_name: string | null;
  title: string;
  tagline: string | null;
  description: string | null;
  weekday: number;
  weekday_name: string;
  starts_at_local: string | null;
  image_url: string | null;
  active: boolean;
}

// ── Performers ──────────────────────────────────────────────────────────
export interface Performer {
  id: number;
  slug: string;
  name: string;
  bio: string | null;
  genres: string[];
  photo_url: string | null;
  instagram: string | null;
  verified: boolean;
  rank?: number;
  votes: number;
  votes_week?: number;
  viewer_voted: boolean;
  next_booking?: { night_date: string; venue_id: number; venue_name: string } | null;
  upcoming?: { night_date: string; venue_id: number; venue_name: string }[];
}

export interface LineupAct {
  id: number;
  name: string;
  slug: string;
  genres: string[];
  photo_url: string | null;
  verified: boolean;
}

export interface Booking {
  id: number;
  performer_id: number;
  performer_name: string | null;
  venue_id: number;
  venue_name: string | null;
  night_date: string;
  status: 'requested' | 'confirmed' | 'declined' | 'cancelled';
  message: string | null;
  created_at: string;
  responded_at: string | null;
}

// ── Feedback ────────────────────────────────────────────────────────────
export type FeedbackAspect = 'music' | 'wait' | 'service' | 'value' | 'crowd' | 'space';

export interface PendingFeedbackNight {
  venue_id: number;
  venue_name: string;
  night_date: string;
}

export interface MyFeedback {
  rating: number;
  comment: string | null;
  scores: Partial<Record<FeedbackAspect, number>>;
  night_date: string;
}

export interface FeedbackSummary {
  responses: number;
  min_responses: number;
  enough: boolean;
  message?: string;
  avg_rating: number | null;
  weakest?: { aspect: string; label: string; avg_score: number; responses: number } | null;
  strongest?: { aspect: string; label: string; avg_score: number; responses: number } | null;
  aspects: { aspect: string; label: string; avg_score: number; responses: number }[];
  comments: { comment: string; rating: number; night_date: string }[];
  trend: { night_date: string; responses: number; avg_rating: number }[];
}

export interface VenueDashboard {
  venue: { id: number; name: string; verified: boolean; neighborhood: string | null };
  label: NightLabel;
  tonight: {
    going: number; parties: number; guests: number; avg_party_size: number;
    rank: number | null; of: number;
    growth_last_hour: number; growth_percent: number;
    cancellations_last_hour: number;
    last_week: number; growth_vs_last_week: number | null;
    chat_participants: number; promotion_views_24h: number;
  };
  leaderboard: { rank: number; venue_id: number; name: string; going: number; is_you: boolean }[];
  promotions: Promotion[];
  feedback: FeedbackSummary;
  signature_nights: SignatureNight[];
  bookings: Booking[];
}
