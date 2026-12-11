/**
 * Timezone-naive local datetime helpers.
 *
 * A flight's departure/arrival time must always read as the WALL-CLOCK time
 * at that airport (e.g. "07:20" at LHR), regardless of which timezone the
 * viewing device currently happens to be in — the whole point of this app is
 * being used by a traveler whose device timezone changes mid-trip. The same
 * goes for a manually-entered car pickup time: the user picked a wall-clock
 * moment and expects to see those exact digits again later, even if their
 * phone's timezone has since changed.
 *
 * The trick: a "naive" ISO datetime string — "YYYY-MM-DDTHH:mm:ss", with NO
 * trailing "Z" or "+HH:mm" offset — round-trips correctly through
 * `new Date(iso).getHours()`/`.getMinutes()`/etc. (or `toLocaleString`
 * without a `timeZone` option) no matter what timezone the device is
 * CURRENTLY in, because both the parse and the read use that same current
 * offset and cancel out. This is NOT true of `date.toISOString()` (which
 * bakes in the device's offset AT THE MOMENT OF THE CALL) or of a raw
 * UTC/offset-bearing string read back later from a possibly-different
 * device timezone — both of those silently drift once the device's
 * timezone changes between storing and displaying.
 *
 * Any true elapsed-time math (ordering, duration, "has this passed yet",
 * scheduling a notification for a specific real instant) must NOT use these
 * naive strings — use a real UTC instant instead (flights get one for free
 * from AeroDataBox; see server/routers.ts mapAdbFlight).
 */

/** Builds a naive local ISO string from a Date's OWN local getters — exactly the wall-clock digits a native date/time picker displayed, with no timezone info baked in. */
export function toNaiveLocalIso(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:00`;
}

/**
 * AeroDataBox returns timestamps as "YYYY-MM-DD HH:mm[Z|±HH:mm]" — a space
 * instead of ISO 8601's "T", which fails naive `string.includes('T')`
 * checks and isn't reliably parsed by every JS engine. Normalizes to valid
 * ISO 8601. Pass `stripOffset: true` (for the `.local` field) to drop the
 * trailing Z/offset too, producing a plain naive wall-clock string.
 */
export function normalizeAdbTimestamp(raw: string | undefined, opts?: { stripOffset?: boolean }): string {
  if (!raw) return "";
  let iso = raw.replace(" ", "T");
  if (opts?.stripOffset) {
    iso = iso.replace(/Z$|[+-]\d{2}:\d{2}$/, "");
  }
  return iso;
}

/**
 * Calendar-day difference between two naive local ISO strings (each
 * already in ITS OWN place's local calendar) — e.g. for a "+1" indicator
 * when a flight lands the day after it departs. Returns `null` if either
 * string can't be parsed.
 */
export function naiveLocalDayOffset(fromIso: string | undefined, toIso: string | undefined): number | null {
  if (!fromIso || !toIso) return null;
  const from = fromIso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  const to = toIso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!from || !to) return null;
  const fromUtcMidnight = Date.UTC(Number(from[1]), Number(from[2]) - 1, Number(from[3]));
  const toUtcMidnight = Date.UTC(Number(to[1]), Number(to[2]) - 1, Number(to[3]));
  return Math.round((toUtcMidnight - fromUtcMidnight) / 86400000);
}
