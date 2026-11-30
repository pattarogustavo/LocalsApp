import React from 'react';
import { View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useTripsStore } from '@/store/trips';
import { AddTravelerForm } from '@/components/trip/travelers-block';
import { useColors } from '@/hooks/use-colors';
import { useSheetBottomPadding } from '@/components/ui/sheet-layout';
import { trpc } from '@/lib/trpc';

/**
 * Add-a-traveler sheet, reached either from the Viajantes tab or pushed on
 * top of the "Nova Despesa" sheet (native sheet-over-sheet stacking) —
 * either way it's the exact same AddTravelerForm, and router.back() always
 * returns to whichever sheet opened it with its own state untouched.
 */
export default function AddTravelerScreen() {
  const { tripId } = useLocalSearchParams<{ tripId: string }>();
  const colors = useColors();
  const bottomPad = useSheetBottomPadding();
  const travelers = useTripsStore((s) => s.trips.find((tr) => tr.id === tripId)?.travelers ?? []);
  const utils = trpc.useUtils();

  return (
    <>
      {/* No KeyboardAvoidingView / ScrollView here on purpose: this sheet
          uses the `fitToContents` detent, so UIKit sizes the sheet FROM this
          content — a `flex: 1` wrapper would be measuring against a height
          that doesn't exist yet. A native formSheet is moved by UIKit when
          the keyboard appears, so it doesn't need one either. */}
      <View style={{ padding: 24, paddingBottom: bottomPad + 24, gap: 14, backgroundColor: colors.background }}>
        <AddTravelerForm
          tripId={tripId}
          travelers={travelers}
          onDone={() => router.back()}
          onInviteSent={() => utils.sharing.listSentByMe.invalidate()}
        />
      </View>
    </>
  );
}
