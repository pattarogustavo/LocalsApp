import { describe, it, expect, beforeEach } from 'vitest';
import { useTripDraftStore } from '../store/trip-draft';
import type { Destination } from '../types/voyage';

const dest = (id: string, placeId: string, days = 1): Destination => ({
  id,
  name: `City ${id}`,
  country: 'Country',
  days,
  placeId,
});

describe('new-trip draft store', () => {
  beforeEach(() => useTripDraftStore.getState().reset());

  it('keeps a picked date so it survives the picker sheet being re-created', () => {
    const date = new Date('2026-12-24T00:00:00.000Z');
    useTripDraftStore.getState().setStartDate(date);
    // Read through a fresh `getState()` — the point of the store is that the
    // value does not depend on the component instance that wrote it.
    expect(useTripDraftStore.getState().startDate).toBe(date.toISOString());
    useTripDraftStore.getState().setStartDate(null);
    expect(useTripDraftStore.getState().startDate).toBeNull();
  });

  it('never drops below one day', () => {
    useTripDraftStore.getState().setTotalDays(0);
    expect(useTripDraftStore.getState().totalDays).toBe(1);
    useTripDraftStore.getState().setTotalDays(-5);
    expect(useTripDraftStore.getState().totalDays).toBe(1);
  });

  it('ignores a destination that is already in the draft', () => {
    const s = useTripDraftStore.getState();
    s.addDestination(dest('a', 'place-1'));
    s.addDestination(dest('b', 'place-1'));
    expect(useTripDraftStore.getState().destinations).toHaveLength(1);
  });

  it('patches a destination by id after its details arrive', () => {
    useTripDraftStore.getState().addDestination(dest('a', 'place-1'));
    useTripDraftStore.getState().patchDestination('a', { name: 'Resolved', lat: 1, lng: 2 });
    const [d] = useTripDraftStore.getState().destinations;
    expect(d.name).toBe('Resolved');
    expect(d.lat).toBe(1);
    expect(d.placeId).toBe('place-1');
  });

  it('clamps per-destination days at one and removes by id', () => {
    useTripDraftStore.getState().addDestination(dest('a', 'place-1', 2));
    useTripDraftStore.getState().updateDestinationDays('a', -5);
    expect(useTripDraftStore.getState().destinations[0].days).toBe(1);
    useTripDraftStore.getState().updateDestinationDays('a', 3);
    expect(useTripDraftStore.getState().destinations[0].days).toBe(4);
    useTripDraftStore.getState().removeDestination('a');
    expect(useTripDraftStore.getState().destinations).toEqual([]);
  });

  it('reset clears everything back to a fresh draft', () => {
    const s = useTripDraftStore.getState();
    s.setStartDate(new Date('2026-01-01T00:00:00.000Z'));
    s.setTotalDays(9);
    s.addDestination(dest('a', 'place-1'));
    s.reset();
    expect(useTripDraftStore.getState()).toMatchObject({
      startDate: null,
      totalDays: 3,
      destinations: [],
    });
  });
});
