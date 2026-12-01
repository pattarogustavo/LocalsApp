import React, { useMemo, useState } from 'react';
import { View, Text, TouchableOpacity, ScrollView, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useShallow } from 'zustand/react/shallow';
import { ScalePressable } from '@/components/ui/scale-pressable';
import { useTripsStore } from '@/store/trips';
import { useAuthStore } from '@/store/auth';
import { useTripDraftStore } from '@/store/trip-draft';
import { generateId, getCurrencyForCountry } from '@/utils/trip-helpers';
import { PlacesAutocompleteInput } from '@/components/ui/places-autocomplete-input';
import { getApiBaseUrl } from '@/constants/api';
import type { Trip, Destination } from '@/types/voyage';
import { useColors } from '@/hooks/use-colors';
import { type ThemeColorPalette } from '@/constants/theme';
import { DatePickerField } from '@/components/ui/date-picker-field';
import { useTranslation } from '@/hooks/use-translation';

/**
 * "Nova Viagem" — native iOS form sheet (see its <Stack.Screen> in
 * app/_layout.tsx, where presentation/detents are declared statically).
 *
 * The content below is the former CreateTripSheet's, unchanged: same order,
 * same styles, same spacings. Only the <Modal>, its dimmed backdrop and
 * slide animation, the hand-drawn grabber and the X button are gone — UIKit
 * draws the sheet, its grabber and its dismiss gesture now.
 *
 * The draft (date / days / destinations) lives in store/trip-draft.ts rather
 * than in local state, so a value picked in the date spinner or the
 * destination search survives this sheet being re-created while that nested
 * modal dismisses.
 */
export default function NewTripScreen() {
  const insets = useSafeAreaInsets();
  const colors = useColors();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const t = useTranslation();
  const addTrip = useTripsStore((s) => s.addTrip);

  const { startDate: startDateIso, totalDays, destinations } = useTripDraftStore(
    useShallow((s) => ({ startDate: s.startDate, totalDays: s.totalDays, destinations: s.destinations })),
  );
  const draft = useTripDraftStore;
  const [isCreating, setIsCreating] = useState(false);

  // NOTE: the draft is deliberately NOT reset on mount. This screen can be
  // re-created while a nested picker dismisses, and a mount-time reset would
  // wipe exactly the value that was just picked. The reset happens where a
  // new draft unambiguously begins — the "+" button that opens this sheet
  // (app/(tabs)/index.tsx) — and again right after a trip is created.
  const startDate = startDateIso ? new Date(startDateIso) : null;

  const distributedDays = destinations.reduce((sum, d) => sum + d.days, 0);
  const canCreate = startDate !== null && destinations.length > 0;

  const handleSelectDestination = async (prediction: {
    placeId: string;
    name: string;
    fullDescription: string;
    country: string;
  }) => {
    const state = draft.getState();
    // Check if already added
    if (state.destinations.find((d) => d.placeId === prediction.placeId)) return;

    const remainingDays = Math.max(
      1,
      state.totalDays - state.destinations.reduce((sum, d) => sum + d.days, 0),
    );
    const tempId = generateId();
    const newDest: Destination = {
      id: tempId,
      name: prediction.name,
      country: prediction.country,
      days: remainingDays,
      placeId: prediction.placeId,
    };
    state.addDestination(newDest);

    // Fetch details in background for lat/lng/imageUrl
    try {
      const language = useAuthStore.getState().preferredLanguage;
      const res = await fetch(
        `${getApiBaseUrl()}/api/trpc/places.details?input=${encodeURIComponent(JSON.stringify({ json: { placeId: prediction.placeId, language } }))}`
      );
      const json = await res.json();
      const details = json?.result?.data?.json;
      if (details?.imageUrl || details?.lat || details?.name) {
        // `details.name`/`details.country` are Google Place Details' own
        // localized name for the CURRENT app language — the authoritative
        // reconciled value, as opposed to `prediction.name` above, which is
        // just whatever raw Autocomplete prediction text matched what the
        // user actually typed (not guaranteed to be in the app's language).
        // Backfilling it here is what makes "London" and "Londres" (same
        // real city, same placeId) converge to the same displayed name.
        //
        // Store action, not setState — it still lands if this sheet was
        // re-created while the search modal was dismissing.
        draft.getState().patchDestination(tempId, {
          lat: details.lat,
          lng: details.lng,
          imageUrl: details.imageUrl,
          name: details.name || newDest.name,
          country: details.country || newDest.country,
        });
      }
    } catch {
      // Non-critical — hero image will use Unsplash fallback
    }
  };

  const handleUpdateDestDays = (id: string, delta: number) => {
    draft.getState().updateDestinationDays(id, delta);
  };

  const handleRemoveDest = (id: string) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    draft.getState().removeDestination(id);
  };

  const handleCreate = async () => {
    if (!startDate || destinations.length === 0) return;
    setIsCreating(true);

    const endDate = new Date(startDate);
    endDate.setDate(endDate.getDate() + totalDays - 1);

    const firstName = destinations[0].name;
    const dayLabel = totalDays === 1 ? t.trip.oneDay : t.trip.multiDay.replace('{days}', String(totalDays));
    const tripName =
      destinations.length === 1
        ? `${dayLabel} ${t.trip.in} ${firstName}`
        : destinations.map((d) => d.name).join(' + ');

    const trip: Trip = {
      id: generateId(),
      name: tripName,
      startDate: startDate.toISOString(),
      endDate: endDate.toISOString(),
      totalDays,
      destinations,
      transport: [],
      places: [],
      documents: [],
      expenses: [],
      travelers: [],
      accommodations: [],
      itinerary: [],
      // Base currency defaults to the first destination's country — the
      // user can change it later from the trip's currency settings.
      currency: getCurrencyForCountry(destinations[0].country),
      // The "Dentro da cidade" picker was removed from the Transportes tab,
      // but this field still drives route/trajectory calculation — default
      // new trips to public transit explicitly so they never fall through
      // to toDirectionsMode's driving fallback (which stays as-is for trips
      // that predate this field and never had a saved value).
      cityTransportMode: 'public',
      contentLanguage: useAuthStore.getState().preferredLanguage,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    await addTrip(trip);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    draft.getState().reset();
    // Close the sheet FIRST and hand the id to the home screen, which opens
    // the trip on the main stack once it is focused again. Pushing the trip
    // from in here would render it while this sheet is still dismissing.
    draft.getState().setCreatedTripId(trip.id);
    router.dismiss();
  };

  return (
    <View style={{ backgroundColor: colors.background, paddingBottom: insets.bottom }}>
      <ScrollView
        style={styles.scroll}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {/* Header */}
        <View style={styles.header}>
          <Text style={[styles.title, { color: colors.foreground }]}>{t.createTrip.title}</Text>
        </View>

        {/* Start Date + Days */}
        <Text style={[styles.sectionLabel, { color: colors.muted }]}>{t.createTrip.startDate.toUpperCase()}</Text>
        <View style={styles.dateRow}>
          <View style={{ flex: 1 }}>
            <DatePickerField
              value={startDate}
              onChange={(d) => draft.getState().setStartDate(d)}
              minimumDate={new Date()}
              compact
            />
          </View>

          <View style={[styles.daysStepper, { backgroundColor: colors.surface }]}>
            <TouchableOpacity
              onPress={() => draft.getState().setTotalDays(totalDays - 1)}
              style={[styles.stepperBtn, { backgroundColor: colors.background }]}
            >
              <Ionicons name="remove" size={14} color={colors.foreground} />
            </TouchableOpacity>
            <View style={styles.stepperCenter}>
              <Text style={[styles.stepperNum, { color: colors.foreground }]}>{totalDays}</Text>
              <Text style={[styles.stepperLabel, { color: colors.muted }]}>{t.common.days.toUpperCase()}</Text>
            </View>
            <TouchableOpacity
              onPress={() => draft.getState().setTotalDays(totalDays + 1)}
              style={[styles.stepperBtn, { backgroundColor: colors.background }]}
            >
              <Ionicons name="add" size={14} color={colors.foreground} />
            </TouchableOpacity>
          </View>
        </View>

        {/* Destinations */}
        <Text style={[styles.sectionLabel, { color: colors.muted }]}>{t.createTrip.destination.toUpperCase()}</Text>

        {destinations.length > 0 && (
          <View style={[styles.destList, { backgroundColor: colors.surface }]}>
            {destinations.map((dest, idx) => (
              <View key={dest.id}>
                <View style={styles.destRow}>
                  <View style={styles.destDot} />
                  <View style={styles.destInfo}>
                    <Text style={[styles.destName, { color: colors.foreground }]}>{dest.name}</Text>
                    {dest.country ? (
                      <Text style={[styles.destCountry, { color: colors.muted }]}>{dest.country}</Text>
                    ) : null}
                  </View>
                  <View style={styles.destDaysRow}>
                    <TouchableOpacity
                      onPress={() => handleUpdateDestDays(dest.id, -1)}
                      style={[styles.miniBtn, { backgroundColor: colors.background }]}
                    >
                      <Ionicons name="remove" size={12} color={colors.foreground} />
                    </TouchableOpacity>
                    <Text style={[styles.destDaysNum, { color: colors.foreground }]}>{dest.days}</Text>
                    <Text style={[styles.destDaysLabel, { color: colors.muted }]}>{t.common.days}</Text>
                    <TouchableOpacity
                      onPress={() => handleUpdateDestDays(dest.id, 1)}
                      style={[styles.miniBtn, { backgroundColor: colors.background }]}
                    >
                      <Ionicons name="add" size={12} color={colors.foreground} />
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => handleRemoveDest(dest.id)}
                      style={[styles.miniBtn, { backgroundColor: colors.background, marginLeft: 4 }]}
                    >
                      <Ionicons name="close" size={12} color={colors.error} />
                    </TouchableOpacity>
                  </View>
                </View>
                {idx < destinations.length - 1 && (
                  <View style={[styles.divider, { backgroundColor: colors.border }]} />
                )}
              </View>
            ))}
            {/* Days distributed */}
            <View style={[styles.daysDistRow, { borderTopColor: colors.border }]}>
              <Text style={[styles.daysDistLabel, { color: colors.muted }]}>{t.trip.daysDistributed}</Text>
              <Text
                style={[
                  styles.daysDistValue,
                  { color: distributedDays > totalDays ? colors.error : colors.success },
                ]}
              >
                {distributedDays}/{totalDays}
              </Text>
            </View>
          </View>
        )}

        {/* Autocomplete input */}
        <View style={styles.autocompleteWrapper}>
          <PlacesAutocompleteInput
            onSelect={handleSelectDestination}
            placeholder={t.createTrip.destinationPlaceholder}
            searchTypes="cities"
          />
        </View>

        {/* Create button */}
        <ScalePressable
          onPress={canCreate ? handleCreate : undefined}
          disabled={!canCreate || isCreating}
          style={[
            styles.createBtn,
            { backgroundColor: canCreate ? colors.primary : colors.surface },
          ]}
        >
          <Text style={[styles.createBtnText, { color: canCreate ? colors.textOnPrimary : colors.muted }]}>
            {!startDate
              ? t.createTrip.startDate
              : destinations.length === 0
              ? t.createTrip.destinationPlaceholder
              : isCreating
              ? t.createTrip.generating
              : t.createTrip.createBtn}
          </Text>
        </ScalePressable>
      </ScrollView>
    </View>
  );
}

const createStyles = (colors: ThemeColorPalette) => StyleSheet.create({
  scroll: {
    paddingHorizontal: 24,
    // 16 as before, plus the 20 the hand-drawn grabber block used to occupy
    // (12 padding + 4 bar + 4 padding), so the title sits exactly as far
    // from the sheet's top edge as it did — and clear of UIKit's grabber.
    paddingTop: 36,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 24,
  },
  title: {
    fontSize: 26,
    fontStyle: 'italic',
    fontFamily: 'serif',
    fontWeight: '600',
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1,
    marginBottom: 8,
  },
  dateRow: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 20,
  },
  daysStepper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 14,
    paddingHorizontal: 12,
    height: 52,
  },
  stepperBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperCenter: {
    alignItems: 'center',
    minWidth: 36,
  },
  stepperNum: {
    fontSize: 18,
    fontWeight: '700',
  },
  stepperLabel: {
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 0.5,
  },
  destList: {
    borderRadius: 14,
    marginBottom: 12,
    overflow: 'hidden',
  },
  destRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  destDot: {
    width: 4,
    height: 20,
    borderRadius: 2,
    backgroundColor: colors.primary,
    marginRight: 12,
  },
  destInfo: {
    flex: 1,
  },
  destName: {
    fontSize: 15,
    fontWeight: '600',
  },
  destCountry: {
    fontSize: 12,
    marginTop: 1,
  },
  destDaysRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  miniBtn: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  destDaysNum: {
    fontSize: 14,
    fontWeight: '700',
    minWidth: 16,
    textAlign: 'center',
  },
  destDaysLabel: {
    fontSize: 11,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginHorizontal: 14,
  },
  daysDistRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  daysDistLabel: {
    fontSize: 12,
  },
  daysDistValue: {
    fontSize: 12,
    fontWeight: '700',
  },
  autocompleteWrapper: {
    marginBottom: 16,
    zIndex: 200,
  },
  createBtn: {
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: 'center',
  },
  createBtnText: {
    fontSize: 16,
    fontWeight: '700',
  },
});
