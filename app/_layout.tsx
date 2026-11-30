"use client";
import "@/global.css";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { Stack, useRouter, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useMemo, useState } from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import "react-native-reanimated";
import { Platform } from "react-native";
import "@/lib/_core/nativewind-pressable";
import { ThemeProvider } from "@/lib/theme-provider";
import * as Notifications from "expo-notifications";
import * as SplashScreen from "expo-splash-screen";
import { useFonts, Lora_400Regular, Lora_700Bold } from "@expo-google-fonts/lora";
import { useAuthStore } from "@/store/auth";
import { useTripsStore } from "@/store/trips";
import { useShallow } from "zustand/react/shallow";
import { withTimeout } from "@/lib/_core/with-timeout";
import { AnimatedSplash } from "@/components/animated-splash";
import { reconcileTripReminders } from "@/lib/trip-notifications";
import { registerForPushAsync } from "@/lib/push";
import { TranslatingIndicator } from "@/components/translating-indicator";
import { configureRevenueCat, loginRevenueCat } from "@/config/revenuecat";
import { CrashDebugBoundary } from "@/components/crash-debug-boundary";
import { staticSheetOptions } from "@/utils/sheet-presentation";

// Keep the native splash screen visible until we explicitly hide it below,
// so the app never flashes to a blank screen while auth initializes.
SplashScreen.preventAutoHideAsync().catch(() => {});

// TEMPORARY: surface any error that would otherwise crash the app with no
// JS-level detail (only an opaque native abort in the device crash log) —
// remove once the real launch crash is found and fixed for good.
(() => {
  const g = globalThis as any;
  const prevHandler = g.ErrorUtils?.getGlobalHandler?.();
  g.ErrorUtils?.setGlobalHandler?.((error: Error, isFatal?: boolean) => {
    console.error('[GlobalErrorHandler]', isFatal, error?.message, error?.stack);
    try {
      require('react-native').Alert.alert(
        'Crash capturado',
        `${error?.name}: ${error?.message}\n\n${error?.stack ?? ''}`.slice(0, 1800),
      );
    } catch {}
    prevHandler?.(error, isFatal);
  });
})();

import {
  SafeAreaFrameContext,
  SafeAreaInsetsContext,
  SafeAreaProvider,
  initialWindowMetrics,
} from "react-native-safe-area-context";
import type { EdgeInsets, Rect } from "react-native-safe-area-context";
import { trpc, createTRPCClient } from "@/lib/trpc";

const DEFAULT_WEB_INSETS: EdgeInsets = { top: 0, right: 0, bottom: 0, left: 0 };
const DEFAULT_WEB_FRAME: Rect = { x: 0, y: 0, width: 0, height: 0 };

export const unstable_settings = {
  anchor: "(tabs)",
};

// Auth guard: redirects unauthenticated users to onboarding
function AuthGuard() {
  const { user, initialized, preferredLanguage } = useAuthStore(
    useShallow((s) => ({ user: s.user, initialized: s.initialized, preferredLanguage: s.preferredLanguage })),
  );
  const segments = useSegments();
  const router = useRouter();
  const syncWithCloud = useTripsStore((s) => s.syncWithCloud);
  const queryClient = useQueryClient();
  const utils = trpc.useUtils();

  // With the app already open, a foreground 'invite' push should bump the
  // pending-invites badge right away instead of waiting for whatever
  // staleTime listPendingForMe has.
  useEffect(() => {
    const subscription = Notifications.addNotificationReceivedListener((notification) => {
      if (notification.request.content.data?.type === 'invite') {
        utils.sharing.listPendingForMe.invalidate();
      }
    });
    return () => subscription.remove();
  }, [utils]);

  // Drop any react-query cache (e.g. sharing.listSentByMe/listSharedWithMe)
  // whenever the logged-in account changes, including to/from logged out —
  // otherwise a stale-while-revalidate render can briefly show the previous
  // account's cached data to the next one within the same app session.
  useEffect(() => {
    if (!initialized) return;
    queryClient.clear();
  }, [user?.id, initialized]);

  useEffect(() => {
    if (!initialized) return;

    const inAuthGroup = segments[0] === 'auth';
    const onChooseUsername = (segments[0] as string) === 'choose-username';
    // `username === null` means the server has actually confirmed there
    // isn't one (pre-existing account, from before this field existed) —
    // `undefined` means we just don't know yet (fresh login, still
    // waiting on user.me), which must NOT redirect here.
    const needsUsername = !!user && user.username === null;

    if (!user && !inAuthGroup) {
      // Not logged in, redirect to onboarding
      router.replace('/auth/onboarding' as any);
    } else if (user && inAuthGroup) {
      // Already logged in, redirect to main app
      router.replace('/(tabs)');
    } else if (needsUsername && !onChooseUsername) {
      router.replace('/choose-username' as any);
    } else if (!needsUsername && onChooseUsername) {
      router.replace('/(tabs)');
    }
  }, [user, initialized, segments]);

  // Register (or re-register, idempotently) this device's push token every
  // time there's a logged-in user — covers both login and every app open.
  useEffect(() => {
    if (user) {
      registerForPushAsync(preferredLanguage).catch(() => {});
    }
  }, [user?.id]);

  // Sync trips with cloud whenever the user logs in, then reconcile local
  // trip-reminder notifications against whatever that sync settled on.
  useEffect(() => {
    if (user) {
      syncWithCloud()
        .then(() => reconcileTripReminders(useTripsStore.getState().trips))
        .catch(() => {});
    }
  }, [user?.id]);

  // Link RevenueCat's app_user_id to the authenticated Supabase user so
  // purchase/entitlement state is tied to the right account.
  useEffect(() => {
    if (user) {
      loginRevenueCat(user.id).catch(() => {});
    }
  }, [user?.id]);

  return null;
}

export default function RootLayout() {
  const insets = initialWindowMetrics?.insets ?? DEFAULT_WEB_INSETS;
  const frame = initialWindowMetrics?.frame ?? DEFAULT_WEB_FRAME;
  const initialize = useAuthStore((s) => s.initialize);
  const router = useRouter();
  // AnimatedSplash renders the same compass + wordmark as the native splash,
  // then grows a background-colored circle from the compass's center until
  // it covers the whole screen — this stays up until both that animation and
  // auth initialization are done, so the app never flashes to a blank or
  // wrongly-routed screen. See components/animated-splash.tsx.
  const [showAnimatedSplash, setShowAnimatedSplash] = useState(true);

  // The Wordmark needs Lora loaded before AnimatedSplash renders its first
  // frame — otherwise it briefly falls back to a system font, which reads as
  // a second, different logo flashing over the native splash image.
  const [fontsLoaded] = useFonts({
    "Lora-Regular": Lora_400Regular,
    "Lora-Bold": Lora_700Bold,
  });

  useEffect(() => {
    // Hide the native splash once fonts are ready and AnimatedSplash has
    // mounted: its first frame is then pixel-equivalent to the native splash
    // image, so the handoff is invisible, and its own reveal animation needs
    // to actually be visible (not hidden behind the still-showing native
    // splash).
    if (fontsLoaded) {
      SplashScreen.hideAsync().catch(() => {});
    }
  }, [fontsLoaded]);

  useEffect(() => {
    // Configure RevenueCat before Supabase session init so the auth-linked
    // logIn() call in AuthGuard always has a configured SDK to act on.
    configureRevenueCat();
    // Initialize Supabase session on startup
    initialize();
  }, []);

  useEffect(() => {
    // Deferred to the next tick and individually timed out/try-caught so a
    // hung native notifications call can never block startup or the splash
    // screen — none of this gates routing, so it's safe to run fire-and-forget.
    const timer = setTimeout(() => {
      (async () => {
        try {
          await withTimeout(
            (async () => {
              // Configure how notifications are presented when the app is in the foreground
              Notifications.setNotificationHandler({
                handleNotification: async () => ({
                  shouldShowAlert: true,
                  shouldPlaySound: true,
                  shouldSetBadge: false,
                  shouldShowBanner: true,
                  shouldShowList: true,
                }),
              });
            })(),
            undefined,
            4000,
          );
        } catch {}

        if (Platform.OS === 'android') {
          try {
            await withTimeout(
              Notifications.setNotificationChannelAsync('flight-reminders', {
                name: 'Lembretes de Voo',
                importance: Notifications.AndroidImportance.HIGH,
                vibrationPattern: [0, 250, 250, 250],
                sound: 'default',
              }),
              null,
              4000,
            );
          } catch {}

          try {
            await withTimeout(
              Notifications.setNotificationChannelAsync('subscription', {
                name: 'Assinatura',
                importance: Notifications.AndroidImportance.DEFAULT,
                sound: 'default',
              }),
              null,
              4000,
            );
          } catch {}
        }
      })();
    }, 0);

    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    // Only `type: 'trip'` and `type: 'invite'` are handled here — every
    // other notification type (flight check-in/boarding, subscription)
    // keeps today's behavior of just opening the app with no extra
    // navigation.
    const handleResponse = (response: Notifications.NotificationResponse) => {
      const data = response.notification.request.content.data;
      if (data?.type === 'trip' && typeof data.tripId === 'string') {
        router.push(`/trip/${data.tripId}` as any);
      } else if (data?.type === 'invite') {
        // Lands on Home, which reads this param to open the Convites inbox.
        router.push('/?openInbox=1' as any);
      }
    };

    // Cold start: the app was launched by tapping a notification.
    Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        if (response) handleResponse(response);
      })
      .catch(() => {});

    // Warm/background: the app was already running (or backgrounded).
    const subscription = Notifications.addNotificationResponseReceivedListener(handleResponse);
    return () => subscription.remove();
  }, [router]);

  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            refetchOnWindowFocus: false,
            retry: 1,
          },
        },
      }),
  );
  const [trpcClient] = useState(() => createTRPCClient());

  const providerInitialMetrics = useMemo(() => {
    const metrics = initialWindowMetrics ?? { insets, frame };
    return {
      ...metrics,
      insets: {
        ...metrics.insets,
        top: Math.max(metrics.insets.top, 16),
        bottom: Math.max(metrics.insets.bottom, 12),
      },
    };
  }, [insets, frame]);

  // Keep the native splash up (return nothing) until Lora is ready — see the
  // fontsLoaded effect above.
  if (!fontsLoaded) {
    return null;
  }

  const content = (
    <CrashDebugBoundary>
    <GestureHandlerRootView style={{ flex: 1 }}>
      {/* NOTE: there is deliberately no KeyboardAvoidingView around the
          navigator. Wrapping the whole <Stack> in one made EVERY keyboard
          event resize the entire app, and a keyboard that is dismissed
          together with the view that owns it (an RN <Modal>, or a native
          formSheet screen) does not reliably emit `keyboardWillHide` — the
          stale frame left behind froze the root at the keyboard's
          mid-animation height, which clipped every screen underneath (the
          grey band that cut the day-by-day itinerary card in half) until the
          app was restarted. Keyboard avoidance belongs to the individual
          screens that have text inputs (auth/*, choose-username,
          add-traveler, …); native formSheets already get it from UIKit. */}
      <trpc.Provider client={trpcClient} queryClient={queryClient}>
        <QueryClientProvider client={queryClient}>
          <AuthGuard />
          <Stack screenOptions={{ headerShown: false, animation: 'slide_from_right' }}>
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="trip/[id]" options={{ presentation: 'card' }} />
            <Stack.Screen name="auth/onboarding" options={{ animation: 'fade' }} />
            <Stack.Screen name="auth/login" />
            <Stack.Screen name="auth/register" />
            <Stack.Screen name="auth/forgot-password" />
            <Stack.Screen name="auth/reset-password" />
            <Stack.Screen name="paywall" />
            <Stack.Screen name="welcome-offer" options={{ animation: 'fade', gestureEnabled: false }} />
            <Stack.Screen name="example-itinerary" options={{ presentation: 'modal' }} />

            {/* Native iOS form sheets — presentation/detents MUST be static
                here (push-time resolution), not set dynamically from inside
                the pushed route. See utils/sheet-presentation.ts. */}
            <Stack.Screen name="new-trip" options={staticSheetOptions([0.85, 1])} />
            <Stack.Screen name="invites-inbox" options={staticSheetOptions([0.6, 1])} />
            <Stack.Screen name="profile/language" options={staticSheetOptions('fitToContents')} />
            <Stack.Screen name="profile/change-password" options={staticSheetOptions([0.7, 1])} />
            <Stack.Screen name="profile/edit-profile" options={staticSheetOptions([0.8, 1])} />
            {/* A definite fraction, not 'fitToContents': this sheet now has a
                flex:1 body with a pinned footer, which needs a height to
                resolve against. */}
            <Stack.Screen name="profile/change-email" options={staticSheetOptions([0.55, 1])} />
            <Stack.Screen name="trip/[id]/place-detail" options={staticSheetOptions([0.6, 1])} />
            <Stack.Screen name="trip/[id]/place-preview" options={staticSheetOptions([0.6, 1])} />
            <Stack.Screen name="trip/[id]/edit-dates" options={staticSheetOptions('fitToContents')} />
            <Stack.Screen name="trip/[id]/edit-destinations" options={staticSheetOptions([0.7, 1])} />
            <Stack.Screen name="trip/[id]/currency-settings" options={staticSheetOptions('fitToContents')} />
            <Stack.Screen name="trip/[id]/add-document" options={staticSheetOptions([0.8, 1])} />
            <Stack.Screen name="trip/[id]/add-accommodation" options={staticSheetOptions([0.8, 1])} />
            <Stack.Screen name="trip/[id]/new-expense" options={staticSheetOptions([0.85, 1])} />
            <Stack.Screen name="trip/[id]/add-traveler" options={staticSheetOptions('fitToContents')} />
            <Stack.Screen name="trip/[id]/photo-caption" options={staticSheetOptions('fitToContents')} />
            <Stack.Screen name="trip/[id]/add-transport" options={staticSheetOptions([0.85, 1])} />
          </Stack>
          <StatusBar style="light" />
          <TranslatingIndicator />
          {showAnimatedSplash && (
            <AnimatedSplash
              onFinished={() => {
                // Defensive/idempotent: already hidden right after mount in
                // the effect above, but guard against any race where it
                // somehow wasn't.
                SplashScreen.hideAsync().catch(() => {});
                setShowAnimatedSplash(false);
              }}
            />
          )}
        </QueryClientProvider>
      </trpc.Provider>
    </GestureHandlerRootView>
    </CrashDebugBoundary>
  );

  const shouldOverrideSafeArea = Platform.OS === "web";

  if (shouldOverrideSafeArea) {
    return (
      <ThemeProvider>
        <SafeAreaProvider initialMetrics={providerInitialMetrics}>
          <SafeAreaFrameContext.Provider value={frame}>
            <SafeAreaInsetsContext.Provider value={insets}>
              {content}
            </SafeAreaInsetsContext.Provider>
          </SafeAreaFrameContext.Provider>
        </SafeAreaProvider>
      </ThemeProvider>
    );
  }

  return (
    <ThemeProvider>
      <SafeAreaProvider initialMetrics={providerInitialMetrics}>{content}</SafeAreaProvider>
    </ThemeProvider>
  );
}
