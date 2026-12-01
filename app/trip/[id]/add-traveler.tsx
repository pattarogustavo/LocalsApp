import React from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { useTripsStore } from '@/store/trips';
import { AddTravelerForm } from '@/components/trip/travelers-block';
import { SheetContent, SheetView } from '@/components/ui/sheet-layout';
import { trpc } from '@/lib/trpc';

/**
 * Add-a-traveler sheet, reached either from the Viajantes tab or pushed on
 * top of the "Nova Despesa" sheet (native sheet-over-sheet stacking) —
 * either way it's the exact same AddTravelerForm, and router.back() always
 * returns to whichever sheet opened it with its own state untouched.
 */
export default function AddTravelerScreen() {
  const { tripId } = useLocalSearchParams<{ tripId: string }>();
  const travelers = useTripsStore((s) => s.trips.find((tr) => tr.id === tripId)?.travelers ?? []);
  const utils = trpc.useUtils();

  return (
    <SheetView>
      {/* No SheetTitle here: AddTravelerForm renders its own title row (with
          a close button), since it's shared with a plain-Modal wrapper too —
          see travelers-block.tsx. No ScrollView either: this sheet uses the
          `fitToContents` detent, so UIKit sizes the sheet FROM this content —
          a `flex: 1` wrapper would be measuring against a height that
          doesn't exist yet. A native formSheet is moved by UIKit when the
          keyboard appears, so it doesn't need one either. */}
      <SheetContent style={{ paddingTop: 24, gap: 14 }} minBottomPadding={24}>
        <AddTravelerForm
          tripId={tripId}
          travelers={travelers}
          onDone={() => router.back()}
          onInviteSent={() => utils.sharing.listSentByMe.invalidate()}
        />
      </SheetContent>
    </SheetView>
  );
}
