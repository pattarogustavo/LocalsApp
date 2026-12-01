import { create } from 'zustand';
import type { Destination } from '@/types/voyage';

/**
 * Draft state for the "Nova Viagem" sheet.
 *
 * Why a store instead of `useState` inside the screen:
 *
 * The sheet is a native formSheet (its own UIViewController) and both of its
 * pickers — the date spinner and the destination search — are nested RN
 * <Modal>s, i.e. yet another UIViewController presented on top of it. When
 * such a nested modal is dismissed, the sheet underneath can be re-created by
 * react-native-screens, and a `setState` call that applies the picked value
 * lands on a component that is being torn down: the value is accepted by
 * React and then thrown away with the old tree, so the field goes back to
 * showing "Selecionar data" / the destination placeholder as if nothing had
 * been picked.
 *
 * Keeping the draft outside the component tree removes that race entirely:
 * writes land in the store no matter which tree is mounted, and a remounted
 * sheet reads the values straight back out.
 *
 * `reset()` is called where a new draft unambiguously begins — the "+" button
 * that opens the sheet — and again right after a trip is created.
 */
export interface TripDraftState {
  startDate: string | null; // ISO string — plain data, safe to keep in a store
  totalDays: number;
  destinations: Destination[];
  /**
   * Handoff for the trip that was just created. The sheet writes the id and
   * dismisses itself; the HOME screen reads it once it is focused again and
   * pushes the trip on the main stack. The trip screen is never opened from
   * inside the sheet — doing that renders it while the sheet is still being
   * dismissed, which is what left a grey band cutting its content.
   */
  createdTripId: string | null;

  setStartDate: (date: Date | null) => void;
  setTotalDays: (days: number) => void;
  addDestination: (destination: Destination) => void;
  patchDestination: (id: string, patch: Partial<Destination>) => void;
  updateDestinationDays: (id: string, delta: number) => void;
  removeDestination: (id: string) => void;
  setCreatedTripId: (id: string | null) => void;
  reset: () => void;
}

const EMPTY_DRAFT = {
  startDate: null as string | null,
  totalDays: 3,
  destinations: [] as Destination[],
};

export const useTripDraftStore = create<TripDraftState>((set, get) => ({
  ...EMPTY_DRAFT,
  createdTripId: null,

  setStartDate: (date) => set({ startDate: date ? date.toISOString() : null }),

  setTotalDays: (days) => set({ totalDays: Math.max(1, days) }),

  addDestination: (destination) => {
    if (get().destinations.some((d) => d.placeId === destination.placeId)) return;
    set((s) => ({ destinations: [...s.destinations, destination] }));
  },

  patchDestination: (id, patch) =>
    set((s) => ({
      destinations: s.destinations.map((d) => (d.id === id ? { ...d, ...patch } : d)),
    })),

  updateDestinationDays: (id, delta) =>
    set((s) => ({
      destinations: s.destinations.map((d) =>
        d.id === id ? { ...d, days: Math.max(1, d.days + delta) } : d,
      ),
    })),

  removeDestination: (id) =>
    set((s) => ({ destinations: s.destinations.filter((d) => d.id !== id) })),

  setCreatedTripId: (id) => set({ createdTripId: id }),

  // Only the draft fields — `createdTripId` is a handoff, not part of the draft.
  reset: () => set({ ...EMPTY_DRAFT }),
}));
