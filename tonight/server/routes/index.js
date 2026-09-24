// The route table. Each entry is [method, pattern, handler, options].
// `limit` names a rate-limit class from lib/ratelimit.js.
import * as auth from './auth.js';
import * as geo from './geo.js';
import * as venues from './venues.js';
import * as rsvps from './rsvps.js';
import * as chat from './chat.js';
import * as social from './social.js';
import * as notifications from './notifications.js';
import * as venue from './venue.js';
import * as admin from './admin.js';
import * as performers from './performers.js';
import * as feedback from './feedback.js';
import * as series from './series.js';
import { stream } from './stream.js';

export default [
  // Auth
  ['POST',   '/api/auth/signup',            auth.signup,             { limit: 'signup' }],
  ['POST',   '/api/auth/login',             auth.login,              { limit: 'login' }],
  ['POST',   '/api/auth/logout',            auth.logout],
  ['POST',   '/api/auth/verify/send',       auth.sendVerification,   { limit: 'verify_send' }],
  ['POST',   '/api/auth/verify/confirm',    auth.confirmVerification],
  ['GET',    '/api/auth/oauth/:provider/start', auth.oauthStart],
  ['GET',    '/api/me',                     auth.me],

  // Geography
  ['GET',    '/api/geo/cities',             geo.listCities],
  ['GET',    '/api/geo/neighborhoods',      geo.listNeighborhoods],
  ['GET',    '/api/geo/nights',             geo.nights],

  // Discovery — the home screen
  ['GET',    '/api/feed',                   venues.feed],
  ['GET',    '/api/leaderboard',            venues.leaderboard],
  ['GET',    '/api/venues/search',          venues.searchVenues],
  ['GET',    '/api/venues/:id',             venues.venueDetail],
  ['GET',    '/api/venues/:id/people',      venues.peopleGoing],

  // RSVP
  ['POST',   '/api/rsvps',                  rsvps.create,            { limit: 'rsvp' }],
  ['DELETE', '/api/rsvps',                  rsvps.cancel,            { limit: 'rsvp' }],
  ['GET',    '/api/rsvps/mine',             rsvps.mine],

  // Chat
  ['GET',    '/api/chats/mine',                       chat.myChats],
  ['GET',    '/api/chats/:venueId/:night/messages',   chat.listMessages],
  ['POST',   '/api/chats/:venueId/:night/messages',   chat.postMessage, { limit: 'message' }],
  ['POST',   '/api/messages/:id/reactions',           chat.toggleReaction],

  // Profiles, privacy, social graph, safety
  ['PATCH',  '/api/me',                     social.updateProfile],
  ['PATCH',  '/api/me/privacy',             social.updatePrivacy],

  // Friendship is mutual and approved: request -> accept -> friends.
  ['POST',   '/api/friends/requests',             social.requestFriend],
  ['GET',    '/api/friends/requests',             social.listRequests],
  ['POST',   '/api/friends/requests/:id/respond', social.respondToFriendRequest],
  ['DELETE', '/api/friends',                      social.removeFriend],
  ['GET',    '/api/friends',                      social.listFriends],
  ['GET',    '/api/friends/tonight',              social.friendsTonight],
  // The literal route must precede the :id pattern — the matcher takes the
  // first match, and ':id' would happily swallow "search".
  ['GET',    '/api/users/search',           social.searchUsers],
  ['GET',    '/api/users/:id',              social.userProfile],
  ['POST',   '/api/blocks',                 social.block],
  ['DELETE', '/api/blocks',                 social.unblock],
  ['GET',    '/api/blocks',                 social.listBlocks],
  ['POST',   '/api/reports',                social.report,           { limit: 'report' }],

  // Notifications
  ['GET',    '/api/notifications',          notifications.list],
  ['POST',   '/api/notifications/read',     notifications.markRead],
  ['POST',   '/api/push/subscribe',         notifications.subscribePush],

  // Venue business API
  ['POST',   '/api/venue-claims',                        venue.submitClaim],
  ['GET',    '/api/venue-claims/mine',                   venue.myClaims],
  ['GET',    '/api/venue/mine',                          venue.myVenues],
  ['GET',    '/api/venue/:id/dashboard',                 venue.dashboard],
  ['PATCH',  '/api/venue/:id',                           venue.updateVenue],
  ['POST',   '/api/venue/:id/promotions',                venue.createPromotion, { limit: 'promotion' }],
  ['PATCH',  '/api/venue/:id/promotions/:promotionId',   venue.updatePromotion],

  // Admin
  ['GET',    '/api/admin/overview',            admin.overview],
  ['GET',    '/api/admin/claims',              admin.listClaims],
  ['POST',   '/api/admin/claims/:id/decide',   admin.decideClaim],
  ['GET',    '/api/admin/reports',             admin.listReports],
  ['POST',   '/api/admin/reports/:id/decide',  admin.decideReport],
  ['GET',    '/api/admin/users',               admin.listUsers],
  ['POST',   '/api/admin/users/:id/status',    admin.setUserStatus],
  ['POST',   '/api/admin/venues/:id/status',   admin.setVenueStatus],
  ['GET',    '/api/admin/audit',               admin.auditLog],

  // Performers — the demand board and bookings
  ['GET',    '/api/performers',                       performers.list],
  ['GET',    '/api/performers/:id',                   performers.detail],
  ['POST',   '/api/performers/:id/vote',              performers.vote],
  ['GET',    '/api/performer-bookings/mine',          performers.myBookings],
  ['POST',   '/api/performer-bookings/:id/respond',   performers.respond],

  // Signature nights
  ['GET',    '/api/venues/:id/series',                series.listPublic],
  ['GET',    '/api/venue/:id/series',                 series.listForOwner],
  ['POST',   '/api/venue/:id/series',                 series.create],
  ['PATCH',  '/api/venue/:id/series/:seriesId',       series.update],

  // Guest feedback
  ['GET',    '/api/feedback/pending',                 feedback.pending],
  ['POST',   '/api/venues/:id/feedback',              feedback.submit],
  ['GET',    '/api/venues/:id/feedback/mine',         feedback.mine],
  ['GET',    '/api/venue/:id/feedback',               feedback.summary],

  // Venue-side bookings
  ['POST',   '/api/venue/:id/bookings',               performers.requestForVenue],
  ['GET',    '/api/venue/:id/bookings',               performers.listForVenue],

  // Realtime
  ['GET',    '/api/stream',                 stream],
];
