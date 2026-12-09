import { and, eq, ilike, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { InsertUser, users, trips, tripShares, pushTokens, InsertTripRow, freeAiUsage } from "../drizzle/schema";
import { mergeTripSections } from "./sharing/trip-merge";

let _db: ReturnType<typeof drizzle> | null = null;

// Lazily create the drizzle instance so local tooling can run without a DB.
export async function getDb() {
  if (!_db && process.env.DATABASE_URL) {
    try {
      _db = drizzle(process.env.DATABASE_URL);
    } catch (error) {
      console.warn("[Database] Failed to connect:", error);
      _db = null;
    }
  }
  return _db;
}

// ─── User helpers ─────────────────────────────────────────────────────────────

export async function upsertUser(user: InsertUser): Promise<void> {
  if (!user.openId) throw new Error("User openId is required for upsert");
  const db = await getDb();
  if (!db) { console.warn("[Database] Cannot upsert user: database not available"); return; }

  try {
    const values: InsertUser = { openId: user.openId };
    const updateSet: Record<string, unknown> = {};
    const textFields = ["name", "email", "loginMethod"] as const;
    type TextField = (typeof textFields)[number];
    const assignNullable = (field: TextField) => {
      const value = user[field];
      if (value === undefined) return;
      const normalized = value ?? null;
      values[field] = normalized;
      updateSet[field] = normalized;
    };
    textFields.forEach(assignNullable);
    if (user.lastSignedIn !== undefined) { values.lastSignedIn = user.lastSignedIn; updateSet.lastSignedIn = user.lastSignedIn; }
    if (user.role !== undefined) { values.role = user.role; updateSet.role = user.role; }
    if (!values.lastSignedIn) values.lastSignedIn = new Date();
    if (Object.keys(updateSet).length === 0) updateSet.lastSignedIn = new Date();
    await db.insert(users).values(values).onConflictDoUpdate({ target: users.openId, set: updateSet });
  } catch (error) {
    console.error("[Database] Failed to upsert user:", error);
    throw error;
  }
}

export async function getUserByOpenId(openId: string) {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db.select().from(users).where(eq(users.openId, openId)).limit(1);
  return result.length > 0 ? result[0] : undefined;
}

/** Case-insensitive lookup — used to find an invitee's account by the email they were invited at. */
export async function getUserByEmail(email: string) {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db.select().from(users).where(ilike(users.email, email)).limit(1);
  return result.length > 0 ? result[0] : undefined;
}

/** Case-insensitive EXACT username lookup — used to resolve an invite identifier and to re-check availability server-side before writing. */
export async function getUserByUsername(username: string) {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db.select().from(users).where(sql`lower(${users.username}) = lower(${username})`).limit(1);
  return result.length > 0 ? result[0] : undefined;
}

/** True if `username` is already taken by a DIFFERENT account than `excludeUserId` (so a user re-checking their own current username doesn't see it as taken). */
export async function isUsernameTaken(username: string, excludeUserId?: number): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  const existing = await getUserByUsername(username);
  if (!existing) return false;
  return existing.id !== excludeUserId;
}

/**
 * Sets a user's username. Re-validated by the caller (format) and by the
 * `users_username_lower_idx` unique index (the actual race-safe guard) —
 * a concurrent conflict surfaces as a thrown error for the caller to catch
 * and turn into a friendly "already taken" message.
 */
export async function setUsername(openId: string, username: string): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.update(users).set({ username, updatedAt: new Date() }).where(eq(users.openId, openId));
}

/**
 * Username prefix search for the trip-invite autocomplete — at most
 * `limit` accounts whose username starts with `prefix` (case-insensitive),
 * ordered alphabetically. Never selects `email` — this result set is shown
 * to OTHER users, and nothing here should leak a third party's address.
 */
export async function searchUsersByPrefix(prefix: string, limit: number) {
  const db = await getDb();
  if (!db) return [];
  return db.select({ id: users.id, username: users.username, name: users.name })
    .from(users)
    .where(sql`lower(${users.username}) like lower(${prefix}) || '%'`)
    .orderBy(users.username)
    .limit(limit);
}

export async function updateUserProfile(openId: string, data: { name?: string; bio?: string }): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const updateSet: Record<string, unknown> = {};
  if (data.name !== undefined) updateSet.name = data.name;
  if (data.bio !== undefined) updateSet.bio = data.bio;
  if (Object.keys(updateSet).length === 0) return;
  await db.update(users).set({ ...updateSet, updatedAt: new Date() }).where(eq(users.openId, openId));
}

/** Permanently deletes a user's trips, trip shares, and user row. */
export async function deleteUserData(userId: number): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const userTrips = await db.select({ id: trips.id }).from(trips).where(eq(trips.userId, userId));
  const tripIds = userTrips.map((t) => t.id);

  if (tripIds.length > 0) {
    await db.delete(tripShares).where(inArray(tripShares.tripId, tripIds));
  }
  await db.delete(tripShares).where(or(eq(tripShares.ownerId, userId), eq(tripShares.inviteeUserId, userId)));
  await db.delete(trips).where(eq(trips.userId, userId));
  await db.delete(pushTokens).where(eq(pushTokens.userId, userId));
  await db.delete(users).where(eq(users.id, userId));
}

export async function updateSubscriptionStatus(userId: number, data: {
  subscriptionStatus: "active" | "expired" | "cancelled";
  subscriptionPlan?: "monthly" | "annual" | null;
  subscriptionExpiresAt?: Date | null;
  revenuecatUserId?: string;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.update(users).set({ ...data, updatedAt: new Date() }).where(eq(users.id, userId));
}

// ─── Subscription helpers ─────────────────────────────────────────────────────

export async function getSubscriptionStatus(userId: number) {
  const db = await getDb();
  if (!db) return null;
  const result = await db.select({
    subscriptionStatus: users.subscriptionStatus,
    subscriptionPlan: users.subscriptionPlan,
    subscriptionExpiresAt: users.subscriptionExpiresAt,
    revenuecatUserId: users.revenuecatUserId,
    openId: users.openId,
  }).from(users).where(eq(users.id, userId)).limit(1);
  if (!result.length) return null;
  const row = result[0];
  const now = new Date();

  // Auto-expire active subscription if time has passed
  if (row.subscriptionStatus === "active" && row.subscriptionExpiresAt && row.subscriptionExpiresAt < now) {
    await updateSubscriptionStatus(userId, { subscriptionStatus: "expired" });
    return { ...row, subscriptionStatus: "expired" as const };
  }
  return row;
}

// ─── Trip helpers ──────────────────────────────────────────────────────────────────────────────

export async function getUserTrips(userId: number) {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(trips).where(eq(trips.userId, userId));
}

export async function upsertTrip(userId: number, clientId: string, data: string, contentLanguage?: string) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  // Check if this clientId already exists for this user
  const allForUser = await db.select().from(trips).where(eq(trips.userId, userId));
  const found = allForUser.find((r) => r.clientId === clientId);
  if (found) {
    const updateSet: Partial<InsertTripRow> = { data, updatedAt: new Date() };
    if (contentLanguage) updateSet.contentLanguage = contentLanguage;
    await db.update(trips).set(updateSet).where(eq(trips.id, found.id));
    return found.id;
  } else {
    const [inserted] = await db.insert(trips).values({ userId, clientId, data, contentLanguage }).returning({ id: trips.id });
    return inserted.id;
  }
}

/**
 * Reads a trip row with a row lock, shallow-merges `patch` (already
 * sanitized to the patchable-section whitelist by the caller) into its
 * parsed JSON, and writes the result back — all inside one transaction, so
 * two concurrent patches (e.g. the owner saving Transport while an editor
 * saves Places) never clobber each other's section.
 */
export async function applyTripPatch(tripId: number, patch: Record<string, unknown>): Promise<{ data: string; updatedAt: Date }> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  return db.transaction(async (tx) => {
    const rows = await tx.select().from(trips).where(eq(trips.id, tripId)).for("update");
    const row = rows[0];
    if (!row) throw new Error("Trip not found");
    let current: Record<string, unknown>;
    try {
      current = JSON.parse(row.data);
    } catch {
      current = {};
    }
    const merged = mergeTripSections(current, patch);
    const updatedAt = new Date();
    const data = JSON.stringify(merged);
    await tx.update(trips).set({ data, updatedAt }).where(eq(trips.id, tripId));
    return { data, updatedAt };
  });
}

export async function getTripByClientId(userId: number, clientId: string) {
  const db = await getDb();
  if (!db) return null;
  const allForUser = await db.select().from(trips).where(eq(trips.userId, userId));
  return allForUser.find((r) => r.clientId === clientId) ?? null;
}

/**
 * Same lookup as `getTripByClientId`, but filtered by both columns directly
 * in SQL instead of loading every trip the user owns and scanning it in JS —
 * used by the sharing procedures, which only ever need the one trip.
 */
export async function getUserTripByClientId(userId: number, clientId: string) {
  const db = await getDb();
  if (!db) return null;
  const rows = await db.select().from(trips)
    .where(and(eq(trips.userId, userId), eq(trips.clientId, clientId)))
    .limit(1);
  return rows[0] ?? null;
}

/** Trips belonging to the user whose recorded content language differs from (or is unknown vs.) `targetLanguage`. */
export async function getUserTripsNeedingTranslation(userId: number, targetLanguage: string) {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(trips).where(
    and(
      eq(trips.userId, userId),
      or(isNull(trips.contentLanguage), ne(trips.contentLanguage, targetLanguage)),
    ),
  );
}

export async function deleteTripByClientId(userId: number, clientId: string) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const allForUser = await db.select().from(trips).where(eq(trips.userId, userId));
  const found = allForUser.find((r) => r.clientId === clientId);
  if (found) {
    // Deleting the trip also removes it for every invitee — no share should keep pointing at it.
    await db.delete(tripShares).where(eq(tripShares.tripId, found.id));
    await db.delete(trips).where(eq(trips.id, found.id));
  }
}

// ─── Trip Sharing helpers ─────────────────────────────────────────────────────

export async function createTripShare(data: {
  tripId: number;
  ownerId: number;
  inviteeEmail: string;
  /** Known immediately now that `sharing.invite` always resolves to an existing account first — unlike `inviteeUserId` on old rows, which was only filled in on accept. */
  inviteeUserId?: number;
  inviteeUsername?: string | null;
  role: "viewer" | "editor";
  token: string;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.insert(tripShares).values({ ...data, inviteeEmail: data.inviteeEmail.toLowerCase(), status: "pending" });
}

/** Updates the role of an existing share. Caller must have already verified ownership. */
export async function updateTripShareRole(shareId: number, role: "viewer" | "editor") {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.update(tripShares)
    .set({ role, updatedAt: new Date() })
    .where(eq(tripShares.id, shareId));
}

export async function getTripSharesByTripId(tripId: number) {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(tripShares).where(eq(tripShares.tripId, tripId));
}

export async function getTripShareById(shareId: number) {
  const db = await getDb();
  if (!db) return null;
  const rows = await db.select().from(tripShares).where(eq(tripShares.id, shareId)).limit(1);
  return rows[0] ?? null;
}

export async function getTripSharesByInviteeEmail(email: string) {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(tripShares).where(eq(tripShares.inviteeEmail, email.toLowerCase()));
}

export async function getTripShareByToken(token: string) {
  const db = await getDb();
  if (!db) return null;
  const rows = await db.select().from(tripShares).where(eq(tripShares.token, token)).limit(1);
  return rows[0] ?? null;
}

export async function acceptTripShare(token: string, inviteeUserId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.update(tripShares)
    .set({ status: "accepted", inviteeUserId, updatedAt: new Date() })
    .where(eq(tripShares.token, token));
}

export async function revokeTripShare(shareId: number, ownerId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.update(tripShares)
    .set({ status: "revoked", updatedAt: new Date() })
    .where(and(eq(tripShares.id, shareId), eq(tripShares.ownerId, ownerId)));
}

/** Marks a pending share as declined by the invitee. */
export async function declineTripShare(shareId: number, inviteeUserId: number, inviteeEmail: string) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.update(tripShares)
    .set({ status: "declined", updatedAt: new Date() })
    .where(and(
      eq(tripShares.id, shareId),
      or(eq(tripShares.inviteeUserId, inviteeUserId), eq(tripShares.inviteeEmail, inviteeEmail.toLowerCase()))
    ));
}

/** Hides a trip from the invitee's own view without touching the trip or other invitees. */
export async function hideTripShareForInvitee(shareId: number, inviteeUserId: number, inviteeEmail: string) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.update(tripShares)
    .set({ hiddenByInvitee: true, updatedAt: new Date() })
    .where(and(
      eq(tripShares.id, shareId),
      or(eq(tripShares.inviteeUserId, inviteeUserId), eq(tripShares.inviteeEmail, inviteeEmail.toLowerCase()))
    ));
}

/** Pending invites addressed to this user (by id or email) whose trip still exists. */
export async function getPendingSharesForUser(userId: number, email: string) {
  const db = await getDb();
  if (!db) return [];
  const sharesByUserId = await db.select().from(tripShares)
    .where(and(eq(tripShares.inviteeUserId, userId), eq(tripShares.status, "pending")));
  const sharesByEmail = await db.select().from(tripShares)
    .where(and(eq(tripShares.inviteeEmail, email.toLowerCase()), eq(tripShares.status, "pending")));
  const seen = new Set<number>();
  const uniqueShares = [...sharesByUserId, ...sharesByEmail].filter((s) => {
    if (seen.has(s.id)) return false;
    seen.add(s.id);
    return true;
  });
  if (uniqueShares.length === 0) return [];
  const tripIds = uniqueShares.map((s) => s.tripId);
  const ownerIds = [...new Set(uniqueShares.map((s) => s.ownerId))];
  const [relatedTrips, owners] = await Promise.all([
    db.select().from(trips).where(inArray(trips.id, tripIds)),
    db.select().from(users).where(inArray(users.id, ownerIds)),
  ]);
  return uniqueShares
    .map((s) => {
      const trip = relatedTrips.find((t) => t.id === s.tripId);
      if (!trip) return null;
      const owner = owners.find((u) => u.id === s.ownerId);
      return {
        shareId: s.id,
        token: s.token,
        role: s.role,
        tripClientId: trip.clientId,
        tripData: trip.data,
        ownerName: owner?.name ?? owner?.email ?? "",
      };
    })
    .filter((s): s is NonNullable<typeof s> => s !== null);
}

export async function getSharedTripsForUser(userId: number, email: string) {
  const db = await getDb();
  if (!db) return [];
  // Get accepted shares for this user by userId or email
  const sharesByUserId = await db.select().from(tripShares)
    .where(eq(tripShares.inviteeUserId, userId));
  const sharesByEmail = await db.select().from(tripShares)
    .where(eq(tripShares.inviteeEmail, email.toLowerCase()));
  // Merge unique shares
  const allShares = [...sharesByUserId, ...sharesByEmail];
  const seen = new Set<number>();
  const uniqueShares = allShares.filter((s) => {
    if (seen.has(s.id)) return false;
    seen.add(s.id);
    return s.status === "accepted" && !s.hiddenByInvitee;
  });
  if (uniqueShares.length === 0) return [];
  // Fetch the actual trip data for each share
  const tripIds = uniqueShares.map((s) => s.tripId);
  const sharedTrips = await db.select().from(trips).where(inArray(trips.id, tripIds));
  return sharedTrips.map((trip) => {
    const share = uniqueShares.find((s) => s.tripId === trip.id)!;
    return { ...trip, shareId: share.id, shareRole: share.role };
  });
}

// ─── Push tokens ───────────────────────────────────────────────────────────────

/**
 * Upserts a device's Expo push token. Tokens are device-scoped, not
 * account-scoped, so re-registering an existing token always reassigns it to
 * `userId` (e.g. a shared/reinstalled device, or a different account
 * logging in on the same phone) instead of failing on the unique constraint.
 */
export async function upsertPushToken(data: {
  userId: number;
  token: string;
  platform: string;
  language: string;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.insert(pushTokens)
    .values(data)
    .onConflictDoUpdate({
      target: pushTokens.token,
      set: { userId: data.userId, platform: data.platform, language: data.language, updatedAt: new Date() },
    });
}

/** Removes a single device's token — used on unregister (logout) and when Expo reports it as no longer registered. */
export async function deletePushToken(token: string) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.delete(pushTokens).where(eq(pushTokens.token, token));
}

export async function getPushTokensForUsers(userIds: number[]) {
  const db = await getDb();
  if (!db || userIds.length === 0) return [];
  return db.select().from(pushTokens).where(inArray(pushTokens.userId, userIds));
}

// ─── Free AI usage (monetization: one free use per feature, per free trip) ───

export type FreeAiFeature = "info" | "places" | "itinerary";

/**
 * Atomically claims `userId`'s one free use of `feature` on `tripId`, via
 * the claim_free_ai SQL function (see drizzle/0009_free_ai_usage.sql).
 * Returns true if granted, false if already used (on this or another trip)
 * or if `tripId` isn't this user's free trip.
 */
export async function claimFreeAi(userId: number, tripId: string, feature: FreeAiFeature): Promise<boolean> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const result = await db.execute<{ claim_free_ai: boolean }>(
    sql`select claim_free_ai(${userId}, ${tripId}, ${feature}) as claim_free_ai`,
  );
  return result[0]?.claim_free_ai === true;
}

/** Gives back a claimed free use of `feature` for `userId` — call when the AI generation itself fails after a successful claim. */
export async function releaseFreeAi(userId: number, feature: FreeAiFeature): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.execute(sql`select release_free_ai(${userId}, ${feature})`);
}

/** The user's free_ai_usage row, if any — used to tell whether a given trip is this user's free trip. */
export async function getFreeAiUsage(userId: number): Promise<{ tripId: string; infoUsed: boolean; placesUsed: boolean; itineraryUsed: boolean } | null> {
  const db = await getDb();
  if (!db) return null;
  const result = await db.select({
    tripId: freeAiUsage.tripId,
    infoUsed: freeAiUsage.infoUsed,
    placesUsed: freeAiUsage.placesUsed,
    itineraryUsed: freeAiUsage.itineraryUsed,
  }).from(freeAiUsage).where(eq(freeAiUsage.userId, userId)).limit(1);
  return result[0] ?? null;
}
