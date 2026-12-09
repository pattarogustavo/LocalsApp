/**
 * Live RevenueCat REST lookup — a fallback used only when the DB's own
 * `subscriptionStatus` isn't "active", to catch grants our webhook handler
 * doesn't recognize. In particular, a promotional entitlement granted
 * manually from the RevenueCat dashboard (or via its "grant promotional
 * entitlement" API) does NOT fire an INITIAL_PURCHASE/RENEWAL/TRANSFER
 * event — processRevenueCatWebhook in server/routers.ts never sees it, so
 * the DB would otherwise stay stuck on whatever status the user had before.
 *
 * Requires the RevenueCat SECRET API key (Project settings -> API keys ->
 * "Secret API keys" — NOT the public SDK keys used by the client, and NOT
 * REVENUECAT_WEBHOOK_SECRET). Set it as REVENUECAT_SECRET_API_KEY, on
 * Railway only — never bundled into the client.
 */

import { revenueCatEntitlementCache, REVENUECAT_ENTITLEMENT_CACHE_TTL_MS } from "./cache";

const REVENUECAT_SECRET_API_KEY = process.env.REVENUECAT_SECRET_API_KEY || "";

export interface RevenueCatEntitlementResult {
  active: boolean;
  plan?: "monthly" | "annual";
  expiresAt?: Date | null;
}

/**
 * Checks whether `appUserId` (RevenueCat's app_user_id — this app always
 * uses the Supabase auth UID, i.e. `users.openId`) has ANY active
 * entitlement, promotional or paid — the same "any entitlement active"
 * rule the client SDK already uses (see deriveSubscriptionFromCustomerInfo
 * in config/revenuecat.ts), rather than a hardcoded entitlement identifier.
 * Cached per app_user_id for REVENUECAT_ENTITLEMENT_CACHE_TTL_MS. Returns
 * `null` (not `{active: false}`) when the lookup itself couldn't be
 * trusted (no secret key configured, or the request failed) — callers
 * should treat that as "couldn't verify", not as "definitely not active".
 */
export async function fetchRevenueCatActiveEntitlement(appUserId: string): Promise<RevenueCatEntitlementResult | null> {
  if (!REVENUECAT_SECRET_API_KEY || !appUserId) return null;

  const cached = revenueCatEntitlementCache.get(appUserId) as RevenueCatEntitlementResult | undefined;
  if (cached) return cached;

  try {
    const res = await fetch(`https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(appUserId)}`, {
      headers: { Authorization: `Bearer ${REVENUECAT_SECRET_API_KEY}` },
    });
    if (!res.ok) {
      console.error(`[revenuecat] subscriber lookup failed for "${appUserId}": HTTP ${res.status}`);
      return null;
    }
    const data = (await res.json()) as any;
    const entitlements: Record<string, { expires_date?: string | null; product_identifier?: string }> =
      data?.subscriber?.entitlements || {};

    const now = Date.now();
    let active: { expires_date?: string | null; product_identifier?: string } | undefined;
    for (const entitlement of Object.values(entitlements)) {
      const expiresAt = entitlement.expires_date ? new Date(entitlement.expires_date) : null;
      const isActive = !expiresAt || expiresAt.getTime() > now;
      if (isActive) {
        active = entitlement;
        break;
      }
    }

    const result: RevenueCatEntitlementResult = active
      ? {
          active: true,
          plan: active.product_identifier?.includes("annual")
            ? "annual"
            : active.product_identifier?.includes("monthly")
              ? "monthly"
              : undefined,
          expiresAt: active.expires_date ? new Date(active.expires_date) : null,
        }
      : { active: false };

    revenueCatEntitlementCache.set(appUserId, result, REVENUECAT_ENTITLEMENT_CACHE_TTL_MS);
    return result;
  } catch (err) {
    console.error(`[revenuecat] subscriber lookup failed for "${appUserId}":`, err);
    return null;
  }
}
