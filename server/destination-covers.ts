/**
 * Cover-photo pipeline for trip destinations: builds the Unsplash + Google
 * candidate pool for a destination (cached), and persists/reads the
 * community-chosen default cover per destination (`destination_covers`).
 *
 * Google photos are NEVER persisted as a resolved URL in `destination_covers`
 * — only `googlePlaceId` + `googlePhotoReference`, per Google's ToS. A
 * gallery/camera cover a user picks for their own trip never reaches this
 * table either — see trips.chooseCover in server/routers.ts.
 */

import { eq } from "drizzle-orm";
import { getDb } from "./db";
import { destinationCovers, type DestinationCover } from "../drizzle/schema";
import { normalizeDestinationName } from "./catalog";
import { fetchUnsplashCoverPool, trackUnsplashDownload } from "./unsplash";
import {
  fetchGoogleCoverCandidates,
  refreshGooglePhotoReferenceForPlace,
  resolveGooglePhotoUrl,
  parseGoogleAttribution,
  type CoverCandidate,
} from "./google-places";
import { coverCandidatesCache, COVER_CANDIDATES_CACHE_TTL_MS } from "./cache";

/**
 * A bounded, hand-picked fallback term for Unsplash's "nothing else worked"
 * tier (1c) — a scenic region/landmark name reads far better than the bare
 * country name for a cover photo (e.g. "Swiss Alps" vs "Switzerland"). Not
 * exhaustive: an unmapped country falls back to its own name.
 */
const COUNTRY_SCENIC_FALLBACK: Record<string, string> = {
  CH: "Swiss Alps", IT: "Tuscany", FR: "French Riviera", GR: "Greek islands",
  ES: "Spanish countryside", PT: "Portuguese coast", DE: "Bavarian Alps",
  AT: "Austrian Alps", NL: "Dutch countryside", GB: "English countryside",
  IS: "Icelandic landscape", NO: "Norwegian fjords", SE: "Swedish archipelago",
  DK: "Danish coast", FI: "Finnish lakes", HR: "Croatian coast",
  CZ: "Bohemian countryside", HU: "Hungarian countryside", RO: "Transylvania",
  PL: "Polish countryside", TR: "Cappadocia", EG: "Egyptian desert",
  MA: "Moroccan desert", AE: "Arabian desert", IL: "Israeli desert",
  TH: "Thai islands", ID: "Bali", VN: "Vietnamese coast", MY: "Malaysian rainforest",
  PH: "Philippine islands", IN: "Indian landscape", CN: "Chinese landscape",
  JP: "Mount Fuji", KR: "Korean landscape", SG: "Singapore skyline",
  AU: "Australian outback", NZ: "New Zealand fjords", ZA: "South African savanna",
  KE: "Kenyan savanna", US: "American landscape", CA: "Canadian Rockies",
  MX: "Mexican coast", BR: "Brazilian coast", AR: "Patagonia", PE: "Machu Picchu",
  CL: "Chilean Patagonia", CO: "Colombian Andes",
};

export function scenicFallbackTerm(countryCode: string | undefined, countryName: string): string {
  const code = countryCode?.toUpperCase();
  return (code && COUNTRY_SCENIC_FALLBACK[code]) || countryName;
}

/** Stable per-destination lookup key — independent of which place_id a particular search happened to resolve to. */
export function buildDestinationKey(localCityName: string, countryCode: string | undefined): string {
  return normalizeDestinationName(`${localCityName}|${(countryCode || "").toLowerCase()}`);
}

export async function getStoredDestinationCover(destinationKey: string): Promise<DestinationCover | undefined> {
  try {
    const db = await getDb();
    if (!db) return undefined;
    const rows = await db.select().from(destinationCovers).where(eq(destinationCovers.destinationKey, destinationKey)).limit(1);
    return rows[0];
  } catch (err) {
    console.error(`[destination-covers] lookup failed for "${destinationKey}":`, err);
    return undefined;
  }
}

/**
 * Only ever called for an Unsplash or Google candidate (enforced by the
 * caller, server/routers.ts trips.chooseCover) — never for a gallery/camera
 * photo. Upserts by destinationKey, so the latest pick always wins.
 */
export async function upsertDestinationCover(destinationKey: string, candidate: CoverCandidate): Promise<void> {
  const db = await getDb();
  if (!db) return;
  const values = candidate.source === "unsplash"
    ? {
        destinationKey,
        source: "unsplash" as const,
        unsplashPhotoId: candidate.unsplash?.photoId,
        unsplashUrl: candidate.url,
        authorName: candidate.attribution.name,
        authorUrl: candidate.attribution.url,
        googlePlaceId: null,
        googlePhotoReference: null,
        googleAttribution: null,
        updatedAt: new Date(),
      }
    : {
        destinationKey,
        source: "google" as const,
        unsplashPhotoId: null,
        unsplashUrl: null,
        authorName: null,
        authorUrl: null,
        googlePlaceId: candidate.google?.placeId,
        googlePhotoReference: candidate.google?.photoReference,
        googleAttribution: candidate.attribution.name,
        updatedAt: new Date(),
      };
  await db
    .insert(destinationCovers)
    .values(values)
    .onConflictDoUpdate({ target: destinationCovers.destinationKey, set: values });
}

/**
 * Resolves a stored destination_covers row to an actually-servable
 * {url, attribution}. For Google, re-resolves the photo_reference to a fresh
 * URL on every call (never cached in this table); if that reference has
 * expired, transparently fetches a new one via googlePlaceId and updates the
 * stored row, so the next read doesn't hit the same expired reference.
 */
export async function resolveStoredCover(
  row: DestinationCover,
  language?: string,
): Promise<{ url: string; attribution: { name: string; url?: string } } | undefined> {
  if (row.source === "unsplash") {
    if (!row.unsplashUrl) return undefined;
    return { url: row.unsplashUrl, attribution: { name: row.authorName || "Unsplash", url: row.authorUrl || undefined } };
  }

  // Google
  if (!row.googlePhotoReference) return undefined;
  const url = await resolveGooglePhotoUrl(row.googlePhotoReference);
  if (url) {
    return { url, attribution: parseGoogleAttribution(row.googleAttribution ? `<a>${row.googleAttribution}</a>` : undefined) };
  }
  // Expired reference — fetch a fresh one via the stable place_id and persist it.
  if (!row.googlePlaceId) return undefined;
  const refreshed = await refreshGooglePhotoReferenceForPlace(row.googlePlaceId, language);
  if (!refreshed) return undefined;
  const freshUrl = await resolveGooglePhotoUrl(refreshed.photoReference);
  if (!freshUrl) return undefined;
  try {
    const db = await getDb();
    if (db) {
      await db.update(destinationCovers)
        .set({ googlePhotoReference: refreshed.photoReference, googleAttribution: refreshed.attribution.name, updatedAt: new Date() })
        .where(eq(destinationCovers.destinationKey, row.destinationKey));
    }
  } catch (err) {
    console.error(`[destination-covers] failed to persist refreshed photo_reference for "${row.destinationKey}":`, err);
  }
  return { url: freshUrl, attribution: refreshed.attribution };
}

/**
 * Marks an Unsplash candidate as "used" per the Unsplash API Guidelines
 * (required download_location ping) — called once, when a user actually
 * selects it as a cover (from the picker sheet or as the automatic tier-a
 * pick), not merely when it's shown among the candidates.
 */
export async function trackCoverSelection(candidate: CoverCandidate): Promise<void> {
  if (candidate.source === "unsplash" && candidate.unsplash?.downloadLocation) {
    await trackUnsplashDownload(candidate.unsplash.downloadLocation);
  }
}

/**
 * Builds (or returns the cached) full candidate pool for a destination:
 * Unsplash ONLY (city first, then the region/country scenic term if the
 * city had nothing) — Google is a last resort, used only when Unsplash
 * returns NOTHING at all for the destination, and even then it's just the
 * destination's own Place Details photos (no tourist-attraction search:
 * that extra Google cost was removed as it produced irrelevant results).
 * Cached per destinationKey for COVER_CANDIDATES_CACHE_TTL_MS, so this is
 * the ONLY place that spends Google/Unsplash calls on the "rich" pool —
 * repeated lookups (auto-selection for other users, re-opening the picker
 * sheet) are free until the cache entry expires.
 */
export async function getDestinationCoverPool(params: {
  destinationKey: string;
  localCityName: string;
  localCountryName: string | undefined;
  countryCode?: string;
  placeId?: string;
  language?: string;
  debugSteps: string[];
}): Promise<{ unsplash: CoverCandidate[]; google: CoverCandidate[] }> {
  const cached = coverCandidatesCache.get(params.destinationKey) as { unsplash: CoverCandidate[]; google: CoverCandidate[] } | undefined;
  if (cached) {
    params.debugSteps.push("cover-pool: cache hit");
    return cached;
  }

  let unsplash = await fetchUnsplashCoverPool(params.localCityName, params.localCountryName, params.debugSteps);
  if (unsplash.length === 0) {
    const fallbackTerm = scenicFallbackTerm(params.countryCode, params.localCountryName || params.localCityName);
    unsplash = await fetchUnsplashCoverPool(fallbackTerm, undefined, params.debugSteps);
    if (unsplash.length > 0) params.debugSteps.push(`unsplash: used region/country fallback term "${fallbackTerm}"`);
  }

  const google = unsplash.length === 0
    ? await fetchGoogleCoverCandidates(params.placeId, params.language, params.debugSteps)
    : [];

  const pool = { unsplash, google };
  coverCandidatesCache.set(params.destinationKey, pool, COVER_CANDIDATES_CACHE_TTL_MS);
  return pool;
}
