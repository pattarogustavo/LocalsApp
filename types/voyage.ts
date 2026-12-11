// ─── Transport ────────────────────────────────────────────────────────────────

export type TransportMode = 'flight' | 'car' | 'train' | 'bus' | 'ferry' | 'other';

// Transport used within the destination city (for routing/itinerary)
export type CityTransportMode = 'car' | 'public';

export interface FlightInfo {
  flightNumber: string;
  airline: string;
  origin: string;           // IATA code e.g. GRU
  originCity?: string;      // Full city/airport name e.g. São Paulo
  destination: string;      // IATA code e.g. LHR
  destinationCity?: string; // Full city/airport name e.g. Londres
  departureTime: string;    // LOCAL wall-clock time at `origin` airport, naive ISO (no Z/offset) — always what's displayed
  arrivalTime: string;      // LOCAL wall-clock time at `destination` airport, naive ISO
  departureTimeUtc?: string; // true UTC instant — for ordering/duration/"has this passed" math, never for display
  arrivalTimeUtc?: string;
  departureActual?: string; // actual departure time if different (same naive-local convention as departureTime)
  arrivalActual?: string;   // actual arrival time if different
  departureActualUtc?: string;
  arrivalActualUtc?: string;
  originTimeZone?: string;      // IANA tz name, e.g. "America/Sao_Paulo"
  destinationTimeZone?: string; // IANA tz name, e.g. "Europe/London"
  duration: string;
  terminal?: string;
  gate?: string;
  status?: 'scheduled' | 'delayed' | 'boarding' | 'departed' | 'arrived' | 'cancelled';
  layovers?: string[];
}

export interface CarInfo {
  originAddress: string;       // e.g. "Aeroporto de Guarulhos, SP"
  destinationAddress: string;  // e.g. "Hotel Colosseo, Roma"
  desiredArrivalTime: string;  // naive local ISO (no Z/offset) — the wall-clock moment the user picked, always displayed as-is
  departureTime?: string;      // calculated: desiredArrivalTime - travelDuration, same naive-local convention
  // True instants, captured once at entry time (same Date the user picked, before any device-timezone change) — for
  // "is this in the future"/notification-scheduling math only, never for display. See shared/flight-time.ts.
  desiredArrivalTimeUtc?: string;
  departureTimeUtc?: string;
  travelDuration?: string;     // e.g. "1h30"
  travelDurationSeconds?: number;
  distanceText?: string;       // e.g. "45 km"
  mapsUrl?: string;            // Google Maps URL for the route
}

export interface TrainBusFerryInfo {
  originStation: string;       // Google Places selected station/port
  originStationPlaceId?: string;
  destinationStation: string;  // Google Places selected station/port
  destinationStationPlaceId?: string;
  departureTime?: string;      // ISO datetime
  arrivalTime?: string;        // ISO datetime
  ticketNumber?: string;       // free text
  notifyBeforeDeparture?: boolean;
  ticketDocUri?: string;       // local URI of ticket PDF/photo
}

export interface OtherTransportInfo {
  name: string;                // free text name
  departureTime?: string;      // ISO datetime
  arrivalTime?: string;        // ISO datetime
}

export interface Transport {
  id: string;
  mode: TransportMode;
  // Leg: which segment this transport covers (e.g. 'GRU → FCO', 'FCO → LHR')
  leg?: string;
  flight?: FlightInfo;
  car?: CarInfo;               // car-specific details
  trainBusFerry?: TrainBusFerryInfo; // train/bus/ferry details
  other?: OtherTransportInfo;  // other transport details
  // Legacy generic fields (kept for backward compat)
  distance?: string;
  tolls?: string;
  travelTime?: string;
  platform?: string;
  station?: string;
  trainNumber?: string;
  boardingPassUri?: string; // local URI of boarding pass image/QR
  notificationIds?: string[]; // scheduled notification IDs for this flight
  carContractUri?: string;   // local URI of car rental contract PDF/photo
}

// ─── Destination ──────────────────────────────────────────────────────────────

export interface Destination {
  id: string;
  name: string;
  country: string;
  /** ISO 3166-1 alpha-2 country code (e.g. "FR"), from Google Place Details — used to key the cover-photo picker/suggestions. */
  countryCode?: string;
  days: number;
  placeId?: string;
  lat?: number;
  lng?: number;
  imageUrl?: string;
  /** Author credit for `imageUrl`, when it came from Unsplash or Google (never set for a user's own gallery/camera photo). */
  imageAttribution?: { name: string; url?: string };
  // Currency used in this destination country
  currency?: string;
  // Cached AI-suggested places for this destination, generated once and persisted
  aiSuggestedPlaces?: Place[];
  // Cached AI-generated destination info (climate, crowd, population, health, visa, tips), generated once and persisted
  aiDestinationInfo?: any;
}

// ─── Place ────────────────────────────────────────────────────────────────────

export type PlaceCategory =
  | 'attraction' | 'restaurant' | 'cafe' | 'museum' | 'hidden_gem' | 'other'
  | 'park' | 'beach' | 'market' | 'neighborhood';

export interface PlaceAttachment {
  id: string;
  name: string;
  url: string;
  type: 'pdf' | 'image' | 'other';
}

export interface Place {
  id: string;
  name: string;
  category: PlaceCategory;
  address?: string;
  hours?: string;
  phone?: string;
  rating?: number;
  priceLevel?: number;
  priceRange?: string;
  distance?: string;
  avgVisitTime?: string;
  estimatedDuration?: string;
  description?: string;
  curiosities?: string;
  website?: string;
  lat?: number;
  lng?: number;
  imageUrl?: string;
  placeId?: string;
  destinationId: string;
  addedByAI?: boolean;
  attachments?: PlaceAttachment[];
}

/**
 * Input to TripsState.upsertPlace — the single entry point every place-adding
 * flow (AI recommendations, manual search, itinerary generation) should go
 * through, so the same real-world place is never saved as two disconnected
 * Place records. `googlePlaceId` (Google's real place_id) is the identity key
 * when present; falls back to a name+destination match otherwise.
 */
export interface UpsertPlaceInput {
  name: string;
  category: PlaceCategory;
  destinationId: string;
  googlePlaceId?: string;
  address?: string;
  hours?: string;
  phone?: string;
  rating?: number;
  imageUrl?: string;
  description?: string;
  lat?: number;
  lng?: number;
  addedByAI?: boolean;
}

// ─── Document ─────────────────────────────────────────────────────────────────

export interface Document {
  id: string;
  name: string;
  /** One of the built-in categories ('passport' | 'visa' | 'ticket' | 'reservation' | 'insurance' | 'other'), or any custom category name the user typed when adding the document. */
  type: string;
  url?: string;
  expiryDate?: string;
}

// ─── Expense ──────────────────────────────────────────────────────────────────

export interface Expense {
  id: string;
  description: string;
  amount: number;
  /** ISO 4217 code the expense was actually paid in (e.g. "EUR"). */
  currency: string;
  category: 'food' | 'transport' | 'accommodation' | 'activity' | 'shopping' | 'other';
  date: string;
  paidBy: string;
  splitWith?: string[];
  // ── Currency conversion (absent on expenses saved before multi-currency
  // support, and on any expense whose `currency` equals the trip's base —
  // in both cases treat as baseAmount = amount, exchangeRate = 1) ──────────
  /** `amount` converted to the trip's base currency, at `exchangeRate`. */
  baseAmount?: number;
  /** currency → trip.currency rate used for `baseAmount`, as of `date` (or manually overridden by the user). */
  exchangeRate?: number;
  /** Where `exchangeRate` came from: an automatic daily-rate lookup, or a manual override. */
  rateSource?: 'frankfurter' | 'manual';
}

// ─── Trip Photo ──────────────────────────────────────────────────────────────

export interface TripPhoto {
  id: string;
  url: string;           // local URI or remote URL
  caption?: string;
  uploadedBy: string;    // traveler name or 'me'
  uploadedAt: string;    // ISO date
  destinationId?: string;
}

// ─── Traveler ─────────────────────────────────────────────────────────────────

export interface Traveler {
  id: string;
  name: string;
  initials: string;
  color?: string;
  email?: string;        // platform user email (if registered) — only known/stored when the OWNER typed it themselves to invite, never looked up for display
  username?: string;     // platform @username (if registered and set)
  userId?: string;       // platform user ID (if registered)
  avatarUrl?: string;    // profile picture URL
  isRegistered?: boolean; // has a Voyage account
  inviteStatus?: 'pending' | 'accepted' | 'declined';
}

// ─── Accommodation ────────────────────────────────────────────────────────────

export type AccommodationType = 'hotel' | 'house' | 'other';

export interface Accommodation {
  id: string;
  destinationId: string;
  name: string;           // empty string for house/apartment
  type: AccommodationType;
  address?: string;
  addressPlaceId?: string; // Google Place ID for the address
  checkIn: string;
  checkOut: string;
  confirmationCode?: string;
  website?: string;
  phone?: string;
  notes?: string;
  pricePerNight?: number;
  imageUrl?: string;
  confirmationDocUri?: string; // local URI of confirmation PDF/photo
}

// ─── Day-by-Day Itinerary (Timeline-based) ────────────────────────────────────

export interface ItineraryStop {
  id: string;
  time: string;           // e.g. "09:00"
  placeId?: string;       // links to Place.id (local id, set by the client during reconciliation)
  googlePlaceId?: string; // Google's real place_id, as returned by the AI itinerary generation endpoints
  placeName: string;
  placeCategory: PlaceCategory;
  // Additive, backward-compatible: absent on older saved itineraries (no
  // migration needed — treat missing as "attraction", the pre-existing
  // default rendering). Distinguishes a real recommendation from a stop
  // that's only a logistical reference (a station/airport) or the
  // traveler's own accommodation, so the UI can one day render those
  // differently instead of showing an unexplained "recommendation" icon.
  stopType?: 'attraction' | 'restaurant' | 'accommodation' | 'logistics';
  description?: string;
  imageUrl?: string;
  address?: string;
  lat?: number;
  lng?: number;
  website?: string;
  phone?: string;
  hours?: string;
  // Travel to next stop
  travelTimeToNext?: string;   // e.g. "20 min"
  travelModeToNext?: CityTransportMode;
  mapsUrlToNext?: string;      // Google Maps URL from this stop to next
}

export interface DayItinerary {
  date: string;           // YYYY-MM-DD
  destination: string;   // destination name
  dayNumber: number;     // 1-based day number in trip
  stops: ItineraryStop[];
  tip?: string;           // AI tip for the day
  // Additive, backward-compatible: a short deterministic summary of the
  // day's real (non-logistics) stops, composed only from the validated
  // itinerary — never a fresh AI guess. Not yet rendered by the app UI
  // (reserved for a future release that shows it below the weather block);
  // absent on older saved itineraries, which should just render as before.
  summary?: string;
  estimatedCost?: number; // estimated daily cost in local currency
  estimatedCostCurrency?: string;
  // Legacy fields (kept for backward compat)
  title?: string;
  morning?: { time: string; activity: string; place?: string; tip?: string };
  afternoon?: { time: string; activity: string; place?: string; tip?: string };
  evening?: { time: string; activity: string; place?: string; tip?: string };
  meals?: { breakfast?: string; lunch?: string; dinner?: string };
  places?: string[];
  notes?: string;
  tips?: string;
}

// ─── Trip ─────────────────────────────────────────────────────────────────────

export interface Trip {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  totalDays: number;
  destinations: Destination[];
  transport: Transport[];
  places: Place[];
  documents: Document[];
  expenses: Expense[];
  travelers: Traveler[];
  accommodations: Accommodation[];
  itinerary: DayItinerary[];
  /** The trip's base currency — totals, charts and settlement always use this. */
  currency: string;
  /** Last currency picked in the "Nova Despesa" form for this trip, so it's remembered as the next default. */
  lastExpenseCurrency?: string;
  coverImageUrl?: string;
  /** Author credit for `coverImageUrl`, when it came from Unsplash or Google (never set for a user's own gallery/camera photo). */
  coverImageAttribution?: { name: string; url?: string };
  aiGeneratedItinerary?: boolean;
  cityTransportMode?: CityTransportMode;
  photos?: TripPhoto[];  // shared photo album
  isFavorite?: boolean;
  // Language code (e.g. "pt", "en") the trip's textual content (name, Info tab,
  // place descriptions) is currently written in. Set at creation; updated by
  // trip.translateContent/translateAllContent when the app language changes.
  contentLanguage?: string;
  createdAt: string;
  updatedAt: string;
  // ── Shared-trip markers (client-only; never sent to the server) ─────────────
  // Present only when this Trip entry in the local store is a working copy of
  // a trip SHARED with this account (fetched via sharing.listSharedWithMe),
  // as opposed to one this account owns. Lets store/trips.ts write methods
  // treat owned and shared trips uniformly while still routing their saves
  // differently (cloudTrips.patch vs sharing.saveSharedTrip).
  shareId?: number;
  shareRole?: 'editor' | 'viewer';
  // In-progress "IA do zero" profile questionnaire (components/trip/itinerary-block.tsx).
  // Additive/backward-compatible: absent on older saved trips and on any trip
  // where the form hasn't been touched yet. Autosaved on every field change so
  // the in-progress answers survive navigating away (e.g. to the Lugares tab
  // to pick must-visit places) and back — the questionnaire used to live only
  // in local component state, which React unmounts/resets on tab switches.
  // Cleared once an itinerary is successfully generated from it.
  draftItineraryProfile?: DraftItineraryProfile | null;
}

export interface DraftItineraryProfile {
  travelStyles: string[];
  attractionsBudget: 'econômico' | 'moderado' | 'luxo';
  restaurantsBudget: 'econômico' | 'moderado' | 'luxo';
  travelProfile: 'casal' | 'família' | 'solo' | 'amigos' | 'negócios';
  interests: string;
  wakeUpTime: string;
  bedtime: string;
  arrivalTime: string;
  departureTime: string;
  tripPurpose: string;
  considerSelectedPlaces: boolean;
  hotelName: string;
  hotelAddress: string;
  hotelPlaceId: string;
  skipAccommodation: boolean;
}

// ─── Subscription / Plan ──────────────────────────────────────────────────────

export type PlanTier = 'free' | 'pro' | 'premium';

export interface UserPlan {
  tier: PlanTier;
  expiresAt?: string;
  aiCreditsUsed: number;
  aiCreditsLimit: number;
}

// ─── AI / Travel Preferences ──────────────────────────────────────────────────

export type TravelStyle =
  | 'cultura'
  | 'gastronomia'
  | 'natureza'
  | 'aventura'
  | 'relaxamento'
  | 'compras'
  | 'historia'
  | 'praia'
  | 'montanha'
  | 'cidade'
  | 'vida_noturna';

export type TravelBudget = 'econômico' | 'moderado' | 'luxo';
export type TravelPace = 'relaxado' | 'moderado' | 'intenso';
export type TravelProfile = 'casal' | 'família' | 'solo' | 'amigos' | 'negócios';

// Per-meal mode. No UI surface yet — added so the backend (server/routers.ts
// ai.generateItinerary / ai.generateFromScratch) can already accept and act
// on these when a future UI adds the corresponding selectors.
export interface MealPreferences {
  breakfast?: 'hotel' | 'outside' | 'none';
  lunch?: 'restaurant' | 'quick' | 'none';
  dinner?: 'restaurant' | 'quick' | 'none';
}

export interface ItineraryPreferences {
  profile: TravelProfile;
  style: TravelStyle[];
  budget: TravelBudget;
  pace: TravelPace;
  interests: string[];
  // Free-text places/experiences to avoid (e.g. "não gosto de aquário").
  // Also usable as a general "don't include this" instruction.
  restrictions?: string;
  approximateBudget?: string;
  cityTransportMode?: CityTransportMode;
  mealPreferences?: MealPreferences;
}

export interface TravelPreferences {
  style: TravelStyle[];
  budget: TravelBudget;
  pace: TravelPace;
  climate?: string;
  avoidLongFlights?: boolean;
  originCity?: string;
  includeBreakfast?: boolean;
  includeLunch?: boolean;
  includeDinner?: boolean;
  wakeUpTime?: string;
  mealPreferences?: MealPreferences;
}
