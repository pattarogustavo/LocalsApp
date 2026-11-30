import { create } from 'zustand';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '@/lib/supabase';
import { withTimeout } from '@/lib/_core/with-timeout';
import { logoutRevenueCat } from '@/config/revenuecat';
import { useTripsStore } from '@/store/trips';
import { cancelTripReminders } from '@/lib/trip-notifications';
import { registerForPushAsync, unregisterPushAsync } from '@/lib/push';
import { trpcVanilla } from '@/lib/trpc-vanilla';
import type { Session, User as SupabaseUser } from '@supabase/supabase-js';

const LANG_KEY = 'voyage_preferred_language';
const PROFILE_KEY = 'voyage_user_profile';
const THEME_KEY = 'voyage_theme_mode';
const WELCOME_OFFER_KEY = 'voyage_has_seen_welcome_offer';

export type ThemeMode = 'system' | 'light' | 'dark';

export interface AuthUser {
  id: string;           // Supabase UUID
  email: string | null;
  name: string | null;
  bio?: string | null;
  /** null = confirmed absent (server has responded and there's no username yet — triggers the choose-username gate); undefined = not yet known (server hasn't answered since login/signup, gate is skipped until it does). */
  username?: string | null;
  subscriptionStatus: 'active' | 'expired' | 'cancelled' | null;
  subscriptionPlan: 'monthly' | 'annual' | null;
  subscriptionExpiresAt: string | null;
  avatarUri?: string | null;
  preferredLanguage?: string | null;
}

interface AuthState {
  user: AuthUser | null;
  session: Session | null;
  loading: boolean;
  initialized: boolean;
  preferredLanguage: string;
  themeMode: ThemeMode;
  hasSeenWelcomeOffer: boolean;

  // Actions
  setSession: (session: Session | null) => Promise<void>;
  logout: () => Promise<void>;
  initialize: () => Promise<void>;
  updateProfile: (data: Partial<AuthUser>) => void;
  updateSubscription: (data: Partial<AuthUser>) => void;
  setLanguage: (lang: string) => void;
  setThemeMode: (mode: ThemeMode) => void;
  markWelcomeOfferSeen: () => void;

  // Computed helpers
  get token(): string | null;
}

function supabaseUserToAuthUser(
  supabaseUser: SupabaseUser,
  profile?: Partial<AuthUser> | null,
): AuthUser {
  const meta = supabaseUser.user_metadata ?? {};
  return {
    id: supabaseUser.id,
    email: supabaseUser.email ?? null,
    name: meta.full_name ?? meta.name ?? profile?.name ?? null,
    bio: profile?.bio ?? null,
    username: profile?.username,
    subscriptionStatus: profile?.subscriptionStatus ?? null,
    subscriptionPlan: profile?.subscriptionPlan ?? null,
    subscriptionExpiresAt: profile?.subscriptionExpiresAt ?? null,
    avatarUri: profile?.avatarUri ?? null,
    // Deliberately NOT read back from the cached profile — see setSession.
    // The caller overwrites this with the value from LANG_KEY.
    preferredLanguage: null,
  };
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  session: null,
  loading: true,
  initialized: false,
  preferredLanguage: 'pt',
  themeMode: 'system',
  hasSeenWelcomeOffer: false,

  get token() {
    return get().session?.access_token ?? null;
  },

  setSession: async (session) => {
    if (!session) {
      set({ user: null, session: null });
      return;
    }
    // Guard against stale data from a previous account still sitting in
    // memory/AsyncStorage (e.g. auto-login/session restore without an
    // explicit prior logout).
    const previousUserId = get().user?.id;
    if (previousUserId && previousUserId !== session.user.id) {
      await useTripsStore.getState().clearLocalTrips();
    }
    // Load cached profile extras (subscription, avatar, language)
    let profile: Partial<AuthUser> | null = null;
    try {
      const raw = await AsyncStorage.getItem(PROFILE_KEY);
      if (raw) profile = JSON.parse(raw);
    } catch {}

    // LANGUAGE: `LANG_KEY` is the ONLY store for the UI language. It is the
    // one thing both language pickers write unconditionally — the onboarding
    // one runs while `user` is still null, so it cannot touch the cached
    // profile at all — and the language is not persisted server-side, so the
    // copy that used to live inside the cached profile blob was pure
    // duplication. Resolving from that blob first (as this did) meant a
    // language picked before logging in was silently discarded by the stale
    // value inside it the moment the session was restored: that is how the
    // whole app reverted to English while Profile still showed "Português"
    // as the selected language.
    const lang = (await AsyncStorage.getItem(LANG_KEY).catch(() => null)) ?? 'pt';
    // Mirror it onto the user object as well, so nothing reading
    // `user.preferredLanguage` can disagree with the language actually in use.
    const user = { ...supabaseUserToAuthUser(session.user, profile), preferredLanguage: lang };
    set({ session, user, preferredLanguage: lang });

    // Refresh subscription/profile data from the server in the background —
    // the local cache above may be stale or (after a fresh login following a
    // logout) simply empty, which would otherwise show a Pro account as Free.
    trpcVanilla.user.me.query().then((fresh) => {
      if (get().session?.user.id !== session.user.id) return; // session changed meanwhile
      get().updateSubscription({
        subscriptionStatus: fresh.subscriptionStatus,
        subscriptionPlan: fresh.subscriptionPlan,
        subscriptionExpiresAt: fresh.subscriptionExpiresAt ? new Date(fresh.subscriptionExpiresAt).toISOString() : null,
        bio: fresh.bio,
        username: fresh.username,
      });
    }).catch((err) => {
      console.warn('[ProfileSync] Falhou ao buscar perfil real:', err);
    });
  },

  logout: async () => {
    const lang = get().preferredLanguage;
    // Must run before signOut() below — it needs the still-valid session to
    // call the (protected) unregister endpoint.
    await unregisterPushAsync().catch(() => {});
    await supabase.auth.signOut();
    await logoutRevenueCat().catch(() => {});
    await useTripsStore.getState().clearLocalTrips();
    await AsyncStorage.multiRemove([PROFILE_KEY]);
    // Local trip reminders are per-device, not per-session — cancel them so
    // they never leak into a different account that logs in on this device.
    // Flight and subscription notifications are untouched.
    cancelTripReminders().catch(() => {});
    set({ user: null, session: null, preferredLanguage: lang });
  },

  initialize: async () => {
    let initializedSafely = false;
    try {
      const savedLang = await withTimeout(AsyncStorage.getItem(LANG_KEY), null);
      const savedTheme = await withTimeout(AsyncStorage.getItem(THEME_KEY), null) as ThemeMode | null;
      const themeMode: ThemeMode = savedTheme ?? 'system';
      const savedWelcomeOffer = await withTimeout(AsyncStorage.getItem(WELCOME_OFFER_KEY), null);
      const hasSeenWelcomeOffer = savedWelcomeOffer === '1';
      const { data: { session } } = await withTimeout(
        supabase.auth.getSession(),
        { data: { session: null }, error: null },
      );

      set({ loading: false, initialized: true, themeMode, hasSeenWelcomeOffer, preferredLanguage: savedLang ?? 'pt' });

      if (session) {
        await get().setSession(session);
      }
      initializedSafely = true;
    } catch {
      set({ session: null, user: null, loading: false, initialized: true });
      initializedSafely = true;
    } finally {
      // Absolute last resort: no matter what happened above, never leave the app stuck on splash.
      if (!initializedSafely) {
        set({ session: null, user: null, loading: false, initialized: true });
      }
    }
  },

  setLanguage: (lang: string) => {
    const languageChanged = lang !== get().preferredLanguage;
    set({ preferredLanguage: lang });
    AsyncStorage.setItem(LANG_KEY, lang);
    const current = get().user;
    if (current) {
      const updated = { ...current, preferredLanguage: lang };
      set({ user: updated });
      AsyncStorage.setItem(PROFILE_KEY, JSON.stringify(updated));
    }
    // Only a signed-in user can have trips to translate or a push token to
    // re-register — the pre-auth onboarding language switcher (this
    // function's only caller before login) would otherwise fire a doomed
    // protected-endpoint call on every tap, flashing the "translating" pill
    // for work that was never going to happen.
    if (languageChanged && current) {
      useTripsStore.getState().translateAllTripsToLanguage(lang);
      // Re-register so push content for this device starts going out in
      // the new language.
      registerForPushAsync(lang).catch(() => {});
    }
  },

  setThemeMode: (mode: ThemeMode) => {
    set({ themeMode: mode });
    AsyncStorage.setItem(THEME_KEY, mode);
  },

  markWelcomeOfferSeen: () => {
    set({ hasSeenWelcomeOffer: true });
    AsyncStorage.setItem(WELCOME_OFFER_KEY, '1');
  },

  updateProfile: (data) => {
    const current = get().user;
    if (!current) return;
    const updated = { ...current, ...data };
    set({ user: updated });
    AsyncStorage.setItem(PROFILE_KEY, JSON.stringify(updated));
    if (data.preferredLanguage) {
      const languageChanged = data.preferredLanguage !== get().preferredLanguage;
      set({ preferredLanguage: data.preferredLanguage });
      AsyncStorage.setItem(LANG_KEY, data.preferredLanguage);
      // Fire-and-forget: translate existing trips in the background, without
      // making the language switch itself wait on the network.
      if (languageChanged) {
        useTripsStore.getState().translateAllTripsToLanguage(data.preferredLanguage);
        registerForPushAsync(data.preferredLanguage).catch(() => {});
      }
    }
  },

  updateSubscription: (data) => {
    const current = get().user;
    if (!current) return;
    const updated = { ...current, ...data };
    set({ user: updated });
    AsyncStorage.setItem(PROFILE_KEY, JSON.stringify(updated));
  },
}));
