/**
 * Shared Google Places helpers used both by the AI suggestion fallback flow
 * (server/routers.ts) and by the curated-catalog flow (server/catalog.ts).
 * Kept in its own module so catalog.ts never needs to import from
 * routers.ts (which itself imports catalog.ts) — avoids a circular import.
 */

export const GOOGLE_PLACES_KEY = process.env.GOOGLE_PLACES_API_KEY || "";

// Maps the app's internal language codes to the codes Google's APIs
// (Places, Directions) expect. Falls back to pt-BR for unrecognized or
// missing values, so callers that don't pass a language keep working as before.
const GOOGLE_LANGUAGE_MAP: Record<string, string> = {
  pt: "pt-BR",
  en: "en",
  es: "es",
  fr: "fr",
  de: "de",
  it: "it",
};

export function mapToGoogleLanguage(lang?: string): string {
  const code = lang?.slice(0, 2).toLowerCase();
  return (code && GOOGLE_LANGUAGE_MAP[code]) || "pt-BR";
}

/**
 * ISO 3166-1 alpha-2 country code → that country's dominant Google language
 * code — used ONLY to resolve a destination's OWN local-language name (e.g.
 * "München"/"Deutschland" for Munich, regardless of which language the app's
 * UI is currently in), never for display text shown to the user. The
 * `country` field's `short_name` from Google Place Details' address
 * components is language-invariant (always the ISO code, no matter what
 * `language` param the request used), so this map can be looked up from a
 * single Place Details call. Deliberately a bounded, best-effort list (not
 * exhaustive ISO 3166) — an unmapped country falls back to English, same as
 * Google's own Places API default.
 */
const COUNTRY_CODE_TO_LOCAL_LANGUAGE: Record<string, string> = {
  GB: "en", US: "en", AU: "en", CA: "en", IE: "en", NZ: "en", ZA: "en", IN: "en", SG: "en",
  PT: "pt", BR: "pt",
  ES: "es", MX: "es", AR: "es", CO: "es", CL: "es", PE: "es",
  FR: "fr", BE: "fr", MC: "fr",
  DE: "de", AT: "de", CH: "de", // Switzerland is multilingual (de/fr/it/rm) — "de" is the best single-value approximation (largest population share); a French- or Italian-speaking Swiss city's local name may not match this pick

  IT: "it",
  NL: "nl",
  GR: "el",
  TR: "tr",
  RU: "ru",
  JP: "ja",
  KR: "ko",
  CN: "zh-CN", TW: "zh-TW", HK: "zh-TW",
  TH: "th",
  VN: "vi",
  ID: "id",
  PL: "pl",
  SE: "sv",
  NO: "no",
  DK: "da",
  FI: "fi",
  CZ: "cs",
  HU: "hu",
  RO: "ro",
  MA: "ar", AE: "ar", SA: "ar", EG: "ar",
  IL: "he",
};

export function resolveLocalLanguageForCountry(countryCode: string | undefined): string {
  const code = countryCode?.toUpperCase();
  return (code && COUNTRY_CODE_TO_LOCAL_LANGUAGE[code]) || "en";
}

/** Default soft-bias radius for a destination-scoped Places Autocomplete search (e.g. hotels) — wide enough to cover a whole metro area without hard-restricting results to it. */
export const DEFAULT_PLACES_BIAS_RADIUS_METERS = 50000;

/**
 * Resolves the `location`/`radius` query params for a geographically-biased
 * Google Places Autocomplete request, or `null` when no destination
 * coordinates are available — callers should simply omit the params in that
 * case (an unbiased global search), never invent a center. This is a SOFT
 * bias only (no `strictbounds`): Google can still surface a clearly-better
 * match outside the radius, so a real, differently-named destination within
 * the radius is never hard-excluded, and a wide destination region (e.g. a
 * big city) isn't clipped by too small a radius.
 */
export function resolvePlacesLocationBias(
  lat: number | undefined,
  lng: number | undefined,
  radiusMeters?: number,
): { location: string; radius: string } | null {
  if (lat == null || lng == null || Number.isNaN(lat) || Number.isNaN(lng)) return null;
  return { location: `${lat},${lng}`, radius: String(radiusMeters ?? DEFAULT_PLACES_BIAS_RADIUS_METERS) };
}

/** How many of Google's own leading photos to consider before giving up on finding a landscape one. */
const BEST_PHOTO_SEARCH_WINDOW = 5;

/**
 * Pick the best photo from a Google Places `photos` array.
 * Google orders this array by its own relevance signal, and the first photo
 * is usually the most representative one for the place — sorting by
 * resolution instead tended to surface user-submitted close-ups (food,
 * menus, interiors) that just happened to be high-res. So we now respect
 * Google's original order: scan the first `BEST_PHOTO_SEARCH_WINDOW` photos
 * and use the first landscape one (width > height, more likely to be an
 * actual view of the place). If none of those are landscape, fall back to
 * the very first photo in the list rather than picking by resolution.
 */
export function pickBestGooglePhoto(
  photos: { photo_reference: string; width?: number; height?: number }[] | undefined
): string | undefined {
  if (!photos || photos.length === 0) return undefined;

  const window = photos.slice(0, BEST_PHOTO_SEARCH_WINDOW);
  const firstLandscape = window.find((p) => (p.width || 0) > (p.height || 0));

  return (firstLandscape || photos[0]).photo_reference;
}

/**
 * Resolve a Google Places photo_reference to a stable public photo URL,
 * following the redirect so we store an lh3.googleusercontent.com URL
 * (no API key exposed to the client).
 */
export async function resolveGooglePhotoUrl(photoReference: string): Promise<string | undefined> {
  try {
    const photoUrl = new URL("https://maps.googleapis.com/maps/api/place/photo");
    photoUrl.searchParams.set("maxwidth", "1200");
    photoUrl.searchParams.set("photo_reference", photoReference);
    photoUrl.searchParams.set("key", GOOGLE_PLACES_KEY);
    const photoRes = await fetch(photoUrl.toString(), { redirect: "follow" });
    if (photoRes.ok && photoRes.url.includes("googleusercontent.com")) {
      return photoRes.url;
    }
    // Fallback: return the redirect URL (React Native follows redirects natively)
    return photoUrl.toString();
  } catch (photoErr) {
    console.error("[google-places] photo fetch failed:", photoErr);
    return undefined;
  }
}

/**
 * Fetch real address/hours/phone/photo for a single place_id via Place Details,
 * reusing the same landscape + highest-resolution photo curation as places.details.
 *
 * `opts.includePhoto` (default true) controls whether the photo_reference is
 * resolved to a stable URL — that resolution is its OWN extra network
 * round-trip (resolveGooglePhotoUrl follows a redirect to
 * googleusercontent.com) on top of this Place Details call. Several callers
 * in the itinerary-generation path (stop verification, must-see resolution,
 * opening-hours backfill, same-category substitution) only ever read
 * address/hours/lat/lng from this result and discard imageUrl — for those,
 * paying for a photo fetch on every single call was pure latency with no
 * effect on the response. `hasPhoto` is always populated for free from the
 * same Details response (no extra request) so a caller that only needs to
 * know whether a photo exists (not the resolved URL) never needs
 * `includePhoto: true` either.
 */
export async function fetchCuratedPlaceDetails(
  placeId: string,
  language?: string,
  opts?: { includePhoto?: boolean },
): Promise<{ address?: string; hours?: string; phone?: string; imageUrl?: string; hasPhoto?: boolean; lat?: number; lng?: number }> {
  if (!GOOGLE_PLACES_KEY) return {};
  const includePhoto = opts?.includePhoto ?? true;
  try {
    const url = new URL("https://maps.googleapis.com/maps/api/place/details/json");
    url.searchParams.set("place_id", placeId);
    url.searchParams.set("fields", "formatted_address,opening_hours,formatted_phone_number,photos,geometry");
    url.searchParams.set("language", mapToGoogleLanguage(language));
    url.searchParams.set("key", GOOGLE_PLACES_KEY);
    const res = await fetch(url.toString());
    const data = (await res.json()) as any;
    if (data.status !== "OK") return {};
    const result = data.result;
    const bestPhotoRef = pickBestGooglePhoto(result?.photos);
    let imageUrl: string | undefined;
    if (bestPhotoRef && includePhoto) {
      imageUrl = await resolveGooglePhotoUrl(bestPhotoRef);
    }
    return {
      address: result?.formatted_address,
      hours: result?.opening_hours?.weekday_text?.join("\n"),
      phone: result?.formatted_phone_number,
      imageUrl,
      hasPhoto: !!bestPhotoRef,
      lat: result?.geometry?.location?.lat,
      lng: result?.geometry?.location?.lng,
    };
  } catch (err) {
    console.error(`[google-places] place details fetch failed for place_id=${placeId}:`, err);
    return {};
  }
}

/** A single candidate cover photo gathered from either Unsplash or Google, for the cover-picker sheet and for automatic selection. */
export interface CoverCandidate {
  /** Stable id for client-side list rendering/selection, e.g. "google:ChIJ...:0". */
  id: string;
  url: string;
  source: "unsplash" | "google";
  width?: number;
  height?: number;
  attribution: { name: string; url?: string };
  unsplash?: { photoId: string; downloadLocation: string };
  google?: { placeId: string; photoReference: string };
}

/** Google's `photos[].html_attributions[0]` is an HTML snippet, typically `<a href="...">Author Name</a>` — extracts the plain author name + profile link Google's ToS requires us to display. */
export function parseGoogleAttribution(html: string | undefined): { name: string; url?: string } {
  if (!html) return { name: "Google" };
  const anchorMatch = html.match(/<a[^>]*href="([^"]*)"[^>]*>(.*?)<\/a>/i);
  if (anchorMatch) {
    return { name: anchorMatch[2].replace(/<[^>]+>/g, "").trim() || "Google", url: anchorMatch[1] };
  }
  const plain = html.replace(/<[^>]+>/g, "").trim();
  return { name: plain || "Google" };
}

/** How many of Google's own tourist-attraction results (Nearby Search, already prominence-ranked) to consider when building the cover photo pool — bounds the whole flow to exactly 1 Nearby Search call. */
const COVER_ATTRACTION_PLACES_WINDOW = 6;
/** Of the attractions' pooled photos, how many we actually resolve to a real photo URL (each resolution is its own billed Places Photo call) — the real cost cap for the whole cover-candidate flow. */
const MAX_GOOGLE_COVER_CANDIDATES = 6;
/** A photo narrower than this is rejected as a cover candidate regardless of source. */
const MIN_COVER_PHOTO_WIDTH = 1600;

interface RawGooglePhoto {
  photo_reference: string;
  width?: number;
  height?: number;
  html_attributions?: string[];
}

/**
 * Nearby-Search for the destination's main tourist attractions and pool their
 * photos (Nearby Search already returns each place's `photos` array —
 * reference/width/height/attribution — with no extra Place Details call
 * needed). Filters to landscape + >=1600px wide. Returns RAW candidates
 * (photo_reference, not yet resolved to a URL) — exactly ONE Google network
 * call total for this step, regardless of how many places/photos it finds.
 */
async function fetchAttractionRawPhotos(
  lat: number,
  lng: number,
  language: string | undefined,
  debugSteps: string[],
): Promise<{ placeId: string; photo: RawGooglePhoto }[]> {
  if (!GOOGLE_PLACES_KEY) return [];
  try {
    const url = new URL("https://maps.googleapis.com/maps/api/place/nearbysearch/json");
    url.searchParams.set("location", `${lat},${lng}`);
    url.searchParams.set("radius", "15000");
    url.searchParams.set("type", "tourist_attraction");
    url.searchParams.set("language", mapToGoogleLanguage(language));
    url.searchParams.set("key", GOOGLE_PLACES_KEY);
    const res = await fetch(url.toString());
    const data = (await res.json()) as any;
    if (data.status !== "OK" && data.status !== "ZERO_RESULTS") {
      debugSteps.push(`google-attractions: nearby search failed (${data.status})`);
      return [];
    }
    const places: any[] = (data.results || []).slice(0, COVER_ATTRACTION_PLACES_WINDOW);
    const pool: { placeId: string; photo: RawGooglePhoto }[] = [];
    for (const place of places) {
      const photos: RawGooglePhoto[] = (place.photos || []).slice(0, 2);
      for (const photo of photos) {
        if (!photo.photo_reference) continue;
        const landscape = (photo.width || 0) > (photo.height || 0);
        const wideEnough = (photo.width || 0) >= MIN_COVER_PHOTO_WIDTH;
        if (!landscape || !wideEnough) continue;
        pool.push({ placeId: place.place_id, photo });
      }
    }
    debugSteps.push(`google-attractions: ${places.length} attraction(s), ${pool.length} candidate photo(s) passed the filter`);
    return pool;
  } catch (err) {
    console.error("[google-places] attraction photo search failed:", err);
    debugSteps.push("google-attractions: request failed");
    return [];
  }
}

/**
 * Builds the resolved Google cover-candidate pool for a destination:
 * tourist-attraction photos (landscape, >=1600px), resolved to actual photo
 * URLs — capped at MAX_GOOGLE_COVER_CANDIDATES resolutions (the only other
 * billed Google calls in this flow, beyond the single Nearby Search above).
 */
export async function fetchGoogleCoverCandidates(
  lat: number | undefined,
  lng: number | undefined,
  language: string | undefined,
  debugSteps: string[],
): Promise<CoverCandidate[]> {
  if (lat == null || lng == null) return [];
  const raw = await fetchAttractionRawPhotos(lat, lng, language, debugSteps);
  const toResolve = raw.slice(0, MAX_GOOGLE_COVER_CANDIDATES);
  const resolved = await Promise.all(
    toResolve.map(async ({ placeId, photo }, i) => {
      const url = await resolveGooglePhotoUrl(photo.photo_reference);
      if (!url) return null;
      const candidate: CoverCandidate = {
        id: `google:${placeId}:${i}`,
        url,
        source: "google",
        width: photo.width,
        height: photo.height,
        attribution: parseGoogleAttribution(photo.html_attributions?.[0]),
        google: { placeId, photoReference: photo.photo_reference },
      };
      return candidate;
    }),
  );
  return resolved.filter((c): c is CoverCandidate => c != null);
}

/**
 * Re-fetches a fresh photo_reference for a place_id — Google photo_references
 * can expire, and `destination_covers` stores only the reference (never the
 * resolved image), so this is how a stale reference gets replaced when a
 * stored cover fails to resolve.
 */
export async function refreshGooglePhotoReferenceForPlace(
  placeId: string,
  language?: string,
): Promise<{ photoReference: string; attribution: { name: string; url?: string } } | undefined> {
  if (!GOOGLE_PLACES_KEY) return undefined;
  try {
    const url = new URL("https://maps.googleapis.com/maps/api/place/details/json");
    url.searchParams.set("place_id", placeId);
    url.searchParams.set("fields", "photos");
    url.searchParams.set("language", mapToGoogleLanguage(language));
    url.searchParams.set("key", GOOGLE_PLACES_KEY);
    const res = await fetch(url.toString());
    const data = (await res.json()) as any;
    if (data.status !== "OK") return undefined;
    const photos: RawGooglePhoto[] = data.result?.photos || [];
    const bestRef = pickBestGooglePhoto(photos);
    if (!bestRef) return undefined;
    const bestPhoto = photos.find((p) => p.photo_reference === bestRef);
    return { photoReference: bestRef, attribution: parseGoogleAttribution(bestPhoto?.html_attributions?.[0]) };
  } catch (err) {
    console.error(`[google-places] photo reference refresh failed for place_id=${placeId}:`, err);
    return undefined;
  }
}

/**
 * Resolve a destination/place name (optionally scoped by country) to its
 * Google Places place_id via Text Search — used to match a destination
 * against curatedDestinations.googlePlaceId when name matching fails.
 */
export async function resolvePlaceIdViaTextSearch(query: string, language?: string): Promise<string | null> {
  if (!GOOGLE_PLACES_KEY) return null;
  try {
    const url = new URL("https://maps.googleapis.com/maps/api/place/textsearch/json");
    url.searchParams.set("query", query);
    url.searchParams.set("language", mapToGoogleLanguage(language));
    url.searchParams.set("key", GOOGLE_PLACES_KEY);
    const res = await fetch(url.toString());
    const data = (await res.json()) as any;
    return data?.results?.[0]?.place_id ?? null;
  } catch (err) {
    console.error(`[google-places] text search place_id resolution failed for "${query}":`, err);
    return null;
  }
}
