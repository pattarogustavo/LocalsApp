import React, { useEffect, useMemo, useState } from 'react';
import {
  View, Text, TouchableOpacity, ScrollView, TextInput, Platform, ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Notifications from 'expo-notifications';
import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import { ScalePressable } from '@/components/ui/scale-pressable';
import { useTripsStore } from '@/store/trips';
import { generateId } from '@/utils/trip-helpers';
import { trpc } from '@/lib/trpc';
import { DatePickerField } from '@/components/ui/date-picker-field';
import { DateTimePickerField } from '@/components/ui/datetime-picker-field';
import type { Transport, TransportMode, CarInfo } from '@/types/voyage';
import { PlacesAutocompleteInput, type PlaceResult } from '@/components/ui/places-autocomplete-input';
import { AirportSearchModal, type AirportResult } from '@/components/ui/airport-search-modal';
import { DocAttachField } from '@/components/ui/doc-attach-field';
import { getApiBaseUrl } from '@/constants/api';
import { useTranslation } from '@/hooks/use-translation';
import { useAuthStore } from '@/store/auth';
import { useColors } from '@/hooks/use-colors';
import { SheetBody, SheetFooter, SheetTitle, SheetView } from '@/components/ui/sheet-layout';
import { useDiscardConfirmation } from '@/hooks/use-discard-confirmation';
import {
  withAlpha, BETWEEN_MODE_KEYS, formatTime, buildLegs, requestNotifPermission,
  scheduleFlightNotifications, FlightResultRow, InputRow, createStyles,
} from '@/components/trip/transport-block';

const LOCALE_MAP: Record<string, string> = {
  pt: 'pt-BR', en: 'en-US', es: 'es-ES', fr: 'fr-FR', de: 'de-DE', it: 'it-IT',
};

export default function AddTransportScreen() {
  const { id: tripId, initialLeg } = useLocalSearchParams<{ id: string; initialLeg?: string }>();
  const t = useTranslation();
  const colors = useColors();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const preferredLanguage = useAuthStore((s) => s.preferredLanguage);
  const locale = LOCALE_MAP[preferredLanguage] || 'en-US';
  const trip = useTripsStore((s) => s.trips.find((tr) => tr.id === tripId));
  const addTransport = useTripsStore((s) => s.addTransport);

  const legs = useMemo(() => buildLegs(trip?.destinations || []), [trip?.destinations]);
  const accommodations = trip?.accommodations || [];

  const BETWEEN_MODES = BETWEEN_MODE_KEYS.map((m) => ({
    ...m,
    label: t.transport[`${m.key}` as 'flight' | 'car' | 'train' | 'bus' | 'ferry' | 'other'] as string || m.key,
  }));

  const [mode, setMode] = useState<TransportMode>('flight');
  const [selectedLeg, setSelectedLeg] = useState(initialLeg || legs[0] || '');

  useEffect(() => {
    setSelectedLeg(initialLeg || legs[0] || '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [searchMode, setSearchMode] = useState<'route' | 'number'>('route');

  const [routeOrigin, setRouteOrigin] = useState('');
  const [routeOriginQuery, setRouteOriginQuery] = useState('');
  const [routeDest, setRouteDest] = useState('');
  const [routeDestQuery, setRouteDestQuery] = useState('');
  const [routeDate, setRouteDate] = useState<Date | null>(null);
  const [routeAirline, setRouteAirline] = useState('');
  const [routeResults, setRouteResults] = useState<any[]>([]);
  const [routeSearched, setRouteSearched] = useState(false);

  const [flightNumber, setFlightNumber] = useState('');
  const [flightDate, setFlightDate] = useState<Date | null>(null);

  const [selectedFlight, setSelectedFlight] = useState<any>(null);
  const [searchError, setSearchError] = useState('');
  const [enableNotifs, setEnableNotifs] = useState(true);

  const [travelTime, setTravelTime] = useState('');
  const [distance, setDistance] = useState('');

  const [tbfOriginStation, setTbfOriginStation] = useState<PlaceResult | null>(null);
  const [tbfDestStation, setTbfDestStation] = useState<PlaceResult | null>(null);
  const [tbfDeparture, setTbfDeparture] = useState<Date | null>(null);
  const [tbfArrival, setTbfArrival] = useState<Date | null>(null);
  const [tbfTicketNumber, setTbfTicketNumber] = useState('');
  const [tbfNotifEnabled, setTbfNotifEnabled] = useState(true);
  const [tbfDocUri, setTbfDocUri] = useState<string | null>(null);
  const [otherName, setOtherName] = useState('');
  const [otherDeparture, setOtherDeparture] = useState<Date | null>(null);
  const [otherArrival, setOtherArrival] = useState<Date | null>(null);

  const [carContractUri, setCarContractUri] = useState<string | null>(null);
  const [carOriginPlace, setCarOriginPlace] = useState<PlaceResult | null>(null);
  const [carDestPlace, setCarDestPlace] = useState<PlaceResult | null>(null);
  const [carOriginPlaceId, setCarOriginPlaceId] = useState('');
  const [carDestPlaceId, setCarDestPlaceId] = useState('');

  const [carOrigin, setCarOrigin] = useState('');
  const [carDest, setCarDest] = useState('');
  const [carArrival, setCarArrival] = useState<Date | null>(null);
  const [carRouteResult, setCarRouteResult] = useState<{ duration: string; durationSeconds: number; distance: string; mapsUrl: string } | null>(null);
  const [carRouteSearched, setCarRouteSearched] = useState(false);
  const [carRouteError, setCarRouteError] = useState('');
  const [carNotifEnabled, setCarNotifEnabled] = useState(true);

  const [isSaving, setIsSaving] = useState(false);

  const isDirty = !isSaving && (
    !!selectedFlight || routeOriginQuery.length > 0 || routeDestQuery.length > 0 || flightNumber.length > 0 ||
    !!carOriginPlace || !!carDestPlace || !!carArrival ||
    !!tbfOriginStation || !!tbfDestStation || !!tbfDeparture ||
    otherName.trim().length > 0
  );
  useDiscardConfirmation(isDirty);

  const lookupMutation = trpc.flights.lookup.useMutation();
  const searchByRouteMutation = trpc.flights.searchByRoute.useMutation();

  const selectOriginAirport = (airport: AirportResult) => {
    setRouteOrigin(airport.iata);
    setRouteOriginQuery(`${airport.city || airport.name} (${airport.iata})`);
    setSearchError('');
  };

  const selectDestAirport = (airport: AirportResult) => {
    setRouteDest(airport.iata);
    setRouteDestQuery(`${airport.city || airport.name} (${airport.iata})`);
    setSearchError('');
  };

  const carOriginDetailsQuery = trpc.places.details.useQuery(
    { placeId: carOriginPlaceId, language: preferredLanguage },
    { enabled: carOriginPlaceId.length > 0, staleTime: 1000 * 60 * 60 * 24 }
  );
  const carDestDetailsQuery = trpc.places.details.useQuery(
    { placeId: carDestPlaceId, language: preferredLanguage },
    { enabled: carDestPlaceId.length > 0, staleTime: 1000 * 60 * 60 * 24 }
  );

  useEffect(() => {
    if (carOriginDetailsQuery.data?.address) {
      setCarOrigin(carOriginDetailsQuery.data.address);
    }
  }, [carOriginDetailsQuery.data]);

  useEffect(() => {
    if (carDestDetailsQuery.data?.address) {
      setCarDest(carDestDetailsQuery.data.address);
    }
  }, [carDestDetailsQuery.data]);

  const isSearching = lookupMutation.isPending || searchByRouteMutation.isPending;

  const handleCarRouteSearch = async () => {
    const o = carOrigin.trim();
    const d = carDest.trim();
    if (!o || !d) { setCarRouteError(t.transport.carRouteErrorMissingAddr); return; }
    if (!carArrival) { setCarRouteError(t.transport.carRouteErrorMissingArrival); return; }
    setCarRouteError('');
    setCarRouteResult(null);
    setCarRouteSearched(false);
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/trpc/directions.route?input=${encodeURIComponent(JSON.stringify({ json: { origin: o, destination: d, mode: 'driving', language: preferredLanguage } }))}`);
      const json = await res.json();
      const data = json?.result?.data?.json ?? json?.result?.data;
      if (data?.found && data.durationText) {
        setCarRouteResult({
          duration: data.durationText,
          durationSeconds: data.durationSeconds || 0,
          distance: data.distanceText || '',
          mapsUrl: `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(o)}&destination=${encodeURIComponent(d)}&travelmode=driving`,
        });
        setCarRouteSearched(true);
      } else {
        setCarRouteError(t.transport.carRouteErrorNotFound);
      }
    } catch {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setCarRouteError(t.transport.carRouteErrorGeneric);
    }
  };

  const toApiDate = (d: Date) => d.toISOString().split('T')[0];

  const handleRouteSearch = async () => {
    const o = (routeOrigin.trim() || routeOriginQuery.trim()).toUpperCase();
    const d = (routeDest.trim() || routeDestQuery.trim()).toUpperCase();
    if (o.length < 2) {
      setSearchError(t.transport.searchErrorOrigin);
      return;
    }
    if (d.length < 2) {
      setSearchError(t.transport.searchErrorDest);
      return;
    }
    if (!routeDate) {
      setSearchError(t.transport.searchErrorNoDate);
      return;
    }
    const dt = toApiDate(routeDate);
    setSearchError('');
    setRouteResults([]);
    setRouteSearched(false);
    try {
      const result = await searchByRouteMutation.mutateAsync({ origin: o, destination: d, date: dt });
      let flights = result.flights || [];
      const airlineFilter = routeAirline.trim().toLowerCase();
      if (airlineFilter.length >= 2) {
        flights = flights.filter((f: any) =>
          (f.airline || '').toLowerCase().includes(airlineFilter) ||
          (f.flightNumber || '').toLowerCase().includes(airlineFilter)
        );
      }
      setRouteResults(flights);
      setRouteSearched(true);
      if (flights.length === 0) {
        const total = result.flights?.length ?? 0;
        if (total > 0 && airlineFilter.length >= 2) {
          setSearchError(t.transport.searchErrorFilteredCount(total).replace('{airline}', routeAirline.trim()));
        } else {
          setSearchError(t.transport.noFlights);
        }
      }
    } catch {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setSearchError(t.transport.searchErrorGeneric);
    }
  };

  const handleNumberSearch = async () => {
    const fn = flightNumber.trim();
    if (!fn) { setSearchError(t.transport.numberSearchErrorMissing); return; }
    if (!flightDate) { setSearchError(t.transport.searchErrorNoDate); return; }
    const dt = toApiDate(flightDate);
    setSearchError('');
    try {
      const result = await lookupMutation.mutateAsync({ flightNumber: fn, date: dt });
      if (result.found && result.flight) {
        setSelectedFlight(result.flight);
      } else {
        setSearchError(t.transport.numberSearchErrorNotFound);
      }
    } catch {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setSearchError(t.transport.numberSearchErrorGeneric);
    }
  };

  const handleAdd = async () => {
    if (!tripId) return;
    if (mode === 'flight' && !selectedFlight) return;
    if (mode === 'car' && (!carOrigin.trim() || !carDest.trim() || !carArrival)) return;
    if ((mode === 'train' || mode === 'bus' || mode === 'ferry') && (!tbfOriginStation || !tbfDestStation || !tbfDeparture)) return;
    if (mode === 'other' && !otherName.trim()) return;

    setIsSaving(true);

    let carInfo: CarInfo | undefined;
    if (mode === 'car') {
      const durationSec = carRouteResult?.durationSeconds || 0;
      const depTime = durationSec > 0
        ? new Date(carArrival!.getTime() - durationSec * 1000).toISOString()
        : undefined;
      carInfo = {
        originAddress: carOriginPlace?.fullDescription || carOrigin.trim(),
        destinationAddress: carDestPlace?.fullDescription || carDest.trim(),
        desiredArrivalTime: carArrival!.toISOString(),
        departureTime: depTime,
        travelDuration: carRouteResult?.duration,
        travelDurationSeconds: durationSec || undefined,
        distanceText: carRouteResult?.distance,
        mapsUrl: carRouteResult?.mapsUrl,
      };
    }

    const newTransport: Transport = {
      id: generateId(),
      mode,
      leg: selectedLeg || undefined,
      ...(mode === 'flight' ? {
        flight: {
          flightNumber: selectedFlight.flightNumber,
          airline: selectedFlight.airline || '',
          origin: selectedFlight.origin,
          originCity: selectedFlight.originCity,
          destination: selectedFlight.destination,
          destinationCity: selectedFlight.destinationCity,
          departureTime: selectedFlight.departureTime,
          arrivalTime: selectedFlight.arrivalTime,
          departureActual: selectedFlight.departureActual,
          arrivalActual: selectedFlight.arrivalActual,
          duration: selectedFlight.duration,
          terminal: selectedFlight.terminal || undefined,
          gate: selectedFlight.gate || undefined,
          status: (selectedFlight.status as any) || 'scheduled',
        },
      } : mode === 'car' ? {
        car: carInfo,
        boardingPassUri: carContractUri || undefined,
      } : (mode === 'train' || mode === 'bus' || mode === 'ferry') ? {
        trainBusFerry: {
          originStation: tbfOriginStation!.name,
          originStationPlaceId: tbfOriginStation!.placeId,
          destinationStation: tbfDestStation!.name,
          destinationStationPlaceId: tbfDestStation!.placeId,
          departureTime: tbfDeparture!.toISOString(),
          arrivalTime: tbfArrival?.toISOString(),
          ticketNumber: tbfTicketNumber || undefined,
          notifyBeforeDeparture: tbfNotifEnabled,
          ticketDocUri: tbfDocUri || undefined,
        },
      } : mode === 'other' ? {
        other: {
          name: otherName.trim(),
          departureTime: otherDeparture?.toISOString(),
          arrivalTime: otherArrival?.toISOString(),
        },
      } : {
        travelTime: travelTime || undefined,
        distance: distance || undefined,
      }),
    };

    if (mode === 'flight' && enableNotifs && selectedFlight?.departureTime) {
      try {
        const ids = await scheduleFlightNotifications(newTransport);
        if (ids.length > 0) newTransport.notificationIds = ids;
      } catch (_) {}
    }

    if (mode === 'car' && carNotifEnabled && carInfo?.departureTime && Platform.OS !== 'web') {
      try {
        const granted = await requestNotifPermission();
        if (granted) {
          const depDate = new Date(carInfo.departureTime);
          const alertDate = new Date(depDate.getTime() - 60 * 60 * 1000);
          if (alertDate > new Date()) {
            const id = await Notifications.scheduleNotificationAsync({
              content: {
                title: t.transport.notifCarDepartTitle,
                body: t.transport.notifCarDepartBody(carInfo.destinationAddress || ''),
                data: { type: 'car_departure', transportId: newTransport.id },
              },
              trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: alertDate },
            });
            newTransport.notificationIds = [id];
          }
        }
      } catch (_) {}
    }

    if ((mode === 'train' || mode === 'bus' || mode === 'ferry') && tbfNotifEnabled && tbfDeparture && Platform.OS !== 'web') {
      try {
        const granted = await requestNotifPermission();
        if (granted) {
          const alertDate = new Date(tbfDeparture.getTime() - 60 * 60 * 1000);
          if (alertDate > new Date()) {
            const modeLabel = mode === 'train' ? t.transport.train : mode === 'bus' ? t.transport.bus : t.transport.ferry;
            const id = await Notifications.scheduleNotificationAsync({
              content: {
                title: t.transport.notifTbfDepartTitle(modeLabel),
                body: t.transport.notifTbfDepartBody(`${tbfOriginStation!.name} → ${tbfDestStation!.name}`),
                data: { type: 'tbf_departure', transportId: newTransport.id },
              },
              trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: alertDate },
            });
            newTransport.notificationIds = [id];
          }
        }
      } catch (_) {}
    }

    await addTransport(tripId, newTransport);
    router.back();
  };

  if (!trip) return null;

  const ConfirmedFlight = () => (
    <View style={styles.lookupResultCard}>
      <View style={styles.lookupResultHeader}>
        <Ionicons name="checkmark-circle" size={16} color={colors.textAccent} />
        <Text style={styles.lookupResultTitle}>{t.transport.flightSelected}</Text>
        <TouchableOpacity
          onPress={() => { setSelectedFlight(null); setRouteResults([]); setRouteSearched(false); }}
          style={{ marginLeft: 'auto' }}
        >
          <Text style={styles.lookupChangeText}>{t.transport.change}</Text>
        </TouchableOpacity>
      </View>
      <View style={styles.lookupResultRoute}>
        <View style={{ alignItems: 'flex-start' }}>
          <Text style={styles.lookupResultCity}>{selectedFlight.originCity || selectedFlight.origin}</Text>
          <Text style={styles.lookupResultIATA}>{selectedFlight.origin}</Text>
          <Text style={styles.lookupResultTime}>{formatTime(selectedFlight.departureTime)}</Text>
        </View>
        <View style={{ flex: 1, alignItems: 'center', gap: 2 }}>
          <Text style={styles.lookupResultFlightNum}>{selectedFlight.flightNumber}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', width: '100%', gap: 2 }}>
            <View style={{ flex: 1, height: 1, backgroundColor: withAlpha(colors.primary, 0.4) }} />
            <Ionicons name="airplane" size={12} color={colors.textAccent} />
            <View style={{ flex: 1, height: 1, backgroundColor: withAlpha(colors.primary, 0.4) }} />
          </View>
          <Text style={styles.lookupResultDuration}>{selectedFlight.duration}</Text>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={styles.lookupResultCity}>{selectedFlight.destinationCity || selectedFlight.destination}</Text>
          <Text style={styles.lookupResultIATA}>{selectedFlight.destination}</Text>
          <Text style={styles.lookupResultTime}>{formatTime(selectedFlight.arrivalTime)}</Text>
        </View>
      </View>
      {selectedFlight.airline ? (
        <Text style={styles.lookupResultAirline}>{selectedFlight.airline}</Text>
      ) : null}
    </View>
  );

  const canAdd =
    (mode === 'flight' && !!selectedFlight) ||
    (mode === 'car' && !!carOrigin.trim() && !!carDest.trim() && !!carArrival) ||
    ((mode === 'train' || mode === 'bus' || mode === 'ferry') && !!tbfOriginStation && !!tbfDestStation && !!tbfDeparture) ||
    (mode === 'other' && otherName.trim().length > 0);

  return (
    <SheetView>
      <SheetTitle style={{ paddingHorizontal: 20 }}>{t.transport.addTitle}</SheetTitle>
      {/* `flex: 1` is load-bearing: without it this ScrollView, sitting next
          to a fixed-height title inside a flex column, can end up with a
          frame that ignores the title and draws over it — the bug that hit
          "Editar Destinos". See components/ui/sheet-layout.tsx. */}
      <SheetBody contentContainerStyle={{ paddingHorizontal: 20 }}>

          {/* Leg selector */}
          <Text style={styles.inputLabel}>{t.transport.legLabel}</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 20 }} keyboardShouldPersistTaps="handled">
            <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 2 }}>
              {legs.map((leg) => (
                <TouchableOpacity
                  key={leg}
                  onPress={() => setSelectedLeg(leg)}
                  style={[styles.legChip, selectedLeg === leg && styles.legChipActive]}
                >
                  <Text style={[styles.legChipText, selectedLeg === leg && { color: colors.textOnPrimary }]}>{leg}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </ScrollView>

          {/* Mode selector */}
          <Text style={styles.inputLabel}>{t.transport.typeLabel}</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 20 }} keyboardShouldPersistTaps="handled">
            <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 2 }}>
              {BETWEEN_MODES.map((m) => (
                <TouchableOpacity
                  key={m.key}
                  onPress={() => { setMode(m.key); setSelectedFlight(null); setSearchError(''); }}
                  style={[styles.modeChip, mode === m.key && styles.modeChipActive]}
                >
                  <Ionicons name={m.icon as any} size={16} color={mode === m.key ? colors.textOnPrimary : colors.textAccent} />
                  <Text style={[styles.modeChipText, mode === m.key && { color: colors.textOnPrimary }]}>{m.label}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </ScrollView>

          {mode === 'flight' ? (
            <>
              {selectedFlight ? (
                <>
                  <ConfirmedFlight />
                  {Platform.OS !== 'web' && (
                    <TouchableOpacity
                      style={styles.notifToggleRow}
                      onPress={() => setEnableNotifs(!enableNotifs)}
                    >
                      <View style={[styles.notifToggleBox, enableNotifs && styles.notifToggleBoxActive]}>
                        {enableNotifs && <Ionicons name="checkmark" size={13} color={colors.textOnPrimary} />}
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.notifToggleLabel}>{t.transport.enableFlightReminders}</Text>
                        <Text style={styles.notifToggleDesc}>{t.transport.flightRemindersDesc}</Text>
                      </View>
                      <Ionicons name="notifications-outline" size={16} color={colors.accent} />
                    </TouchableOpacity>
                  )}
                </>
              ) : (
                <View style={styles.lookupCard}>
                  <View style={styles.searchModeRow}>
                    <TouchableOpacity
                      style={[styles.searchModeBtn, searchMode === 'route' && styles.searchModeBtnActive]}
                      onPress={() => { setSearchMode('route'); setSearchError(''); setRouteResults([]); setRouteSearched(false); }}
                    >
                      <Ionicons name="swap-horizontal-outline" size={14} color={searchMode === 'route' ? colors.textOnPrimary : colors.textAccent} />
                      <Text style={[styles.searchModeBtnText, searchMode === 'route' && { color: colors.textOnPrimary }]}>{t.transport.byRoute}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.searchModeBtn, searchMode === 'number' && styles.searchModeBtnActive]}
                      onPress={() => { setSearchMode('number'); setSearchError(''); }}
                    >
                      <Ionicons name="barcode-outline" size={14} color={searchMode === 'number' ? colors.textOnPrimary : colors.textAccent} />
                      <Text style={[styles.searchModeBtnText, searchMode === 'number' && { color: colors.textOnPrimary }]}>{t.transport.byNumber}</Text>
                    </TouchableOpacity>
                  </View>

                  {searchMode === 'route' ? (
                    <>
                      <View style={{ marginTop: 4 }}>
                        <Text style={styles.inputLabel}>{t.transport.originAirport}</Text>
                        <AirportSearchModal
                          placeholder={t.transport.originPlaceholder}
                          value={routeOriginQuery}
                          onSelect={selectOriginAirport}
                          icon="airplane-outline"
                          dark
                        />
                      </View>

                      <View style={{ marginTop: 10 }}>
                        <Text style={styles.inputLabel}>{t.transport.destAirport}</Text>
                        <AirportSearchModal
                          placeholder={t.transport.destinationPlaceholder}
                          value={routeDestQuery}
                          onSelect={selectDestAirport}
                          icon="airplane"
                          dark
                        />
                      </View>

                      <View style={{ marginTop: 10 }}>
                        <DatePickerField
                          label={t.transport.flightDate}
                          value={routeDate}
                          onChange={(d) => { setRouteDate(d); setSearchError(''); }}
                        />
                      </View>

                      <View style={{ marginTop: 10 }}>
                        <Text style={styles.inputLabel}>{t.transport.airlineOptional} <Text style={{ color: colors.muted, fontWeight: '400', textTransform: 'none', letterSpacing: 0 }}>({t.common.optional})</Text></Text>
                        <View style={[styles.textInput, { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 0, height: 48 }]}>
                          <Ionicons name="business-outline" size={16} color={withAlpha(colors.primary, 0.6)} />
                          <TextInput
                            value={routeAirline}
                            onChangeText={(v) => { setRouteAirline(v); setSearchError(''); }}
                            placeholder={t.transport.airlinePlaceholder}
                            placeholderTextColor={colors.muted}
                            style={{ flex: 1, color: colors.foreground, fontSize: 14 }}
                            returnKeyType="search"
                          />
                          {routeAirline.length > 0 && (
                            <TouchableOpacity onPress={() => setRouteAirline('')}>
                              <Ionicons name="close-circle" size={16} color={colors.muted} />
                            </TouchableOpacity>
                          )}
                        </View>
                        <Text style={{ fontSize: 11, color: colors.muted, marginTop: 4 }}>
                          {t.transport.airlineFilterHint}
                        </Text>
                      </View>
                    </>
                  ) : (
                    <>
                      <View style={{ marginTop: 4 }}>
                        <Text style={styles.inputLabel}>{t.transport.flightNumberLabel}</Text>
                        <TextInput
                          value={flightNumber}
                          onChangeText={(v) => { setFlightNumber(v); setSearchError(''); }}
                          placeholder="LA8084"
                          placeholderTextColor={colors.muted}
                          autoCapitalize="characters"
                          style={[styles.textInput, { letterSpacing: 2, fontSize: 18, fontWeight: '700' }]}
                        />
                      </View>
                      <View style={{ marginTop: 10 }}>
                        <DatePickerField
                          label={t.transport.flightDate}
                          value={flightDate}
                          onChange={(d) => { setFlightDate(d); setSearchError(''); }}
                        />
                      </View>
                    </>
                  )}

                  {searchError ? (
                    <View style={[styles.lookupErrorRow, { marginTop: 10 }]}>
                      <Ionicons name="alert-circle-outline" size={14} color={colors.error} />
                      <Text style={styles.lookupErrorText}>{searchError}</Text>
                    </View>
                  ) : null}

                  <TouchableOpacity
                    style={[styles.lookupBtn, { marginTop: 14 }, isSearching && { opacity: 0.6 }]}
                    onPress={searchMode === 'route' ? handleRouteSearch : handleNumberSearch}
                    disabled={isSearching}
                  >
                    {isSearching ? (
                      <ActivityIndicator size="small" color={colors.textOnPrimary} />
                    ) : (
                      <Text style={styles.lookupBtnText}>
                        {searchMode === 'route' ? t.transport.searchBtn : t.transport.searchFlight}
                      </Text>
                    )}
                  </TouchableOpacity>

                  {routeSearched && routeResults.length > 0 && (
                    <View style={styles.routeResultsList}>
                      <Text style={[styles.inputLabel, { marginBottom: 8 }]}>
                        {routeResults.length} {t.transport.flightsFound}
                      </Text>
                      {routeResults.map((fl, idx) => (
                        <FlightResultRow
                          key={fl.flightNumber + idx}
                          flight={fl}
                          onSelect={() => setSelectedFlight(fl)}
                        />
                      ))}
                    </View>
                  )}
                </View>
              )}
            </>
          ) : mode === 'car' ? (
            <>
              <View style={{ marginBottom: 14 }}>
                <Text style={styles.inputLabel}>{t.transport.carOriginAddr}</Text>
                <PlacesAutocompleteInput
                  placeholder={t.transport.carAddressPlaceholder}
                  value={carOriginPlace?.fullDescription || ''}
                  onSelect={(p) => {
                    setCarOriginPlace(p);
                    if (p.placeId) {
                      setCarOriginPlaceId(p.placeId);
                      setCarOrigin(p.fullDescription);
                    } else {
                      setCarOriginPlaceId('');
                      setCarOrigin(p.fullDescription);
                    }
                    setCarRouteResult(null); setCarRouteSearched(false); setCarRouteError('');
                  }}
                  searchTypes="mixed"
                  dark
                />
                {accommodations.length > 0 && (
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 8 }} keyboardShouldPersistTaps="handled">
                    <View style={{ flexDirection: 'row', gap: 6 }}>
                      {accommodations.filter(a => a.address).map((a) => (
                        <TouchableOpacity
                          key={a.id}
                          style={styles.hotelSuggestionChip}
                          onPress={() => {
                            setCarOrigin(a.address!);
                            setCarOriginPlace({ placeId: '', name: a.name || '', fullDescription: a.address!, country: '' });
                            setCarRouteResult(null); setCarRouteSearched(false); setCarRouteError('');
                          }}
                        >
                          <Ionicons name="bed-outline" size={11} color={colors.textAccent} />
                          <Text style={styles.hotelSuggestionText} numberOfLines={1}>{a.name}</Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </ScrollView>
                )}
              </View>

              <View style={{ marginBottom: 14 }}>
                <Text style={styles.inputLabel}>{t.transport.carDestAddr}</Text>
                <PlacesAutocompleteInput
                  placeholder={t.transport.carAddressPlaceholder}
                  value={carDestPlace?.fullDescription || ''}
                  onSelect={(p) => {
                    setCarDestPlace(p);
                    if (p.placeId) {
                      setCarDestPlaceId(p.placeId);
                      setCarDest(p.fullDescription);
                    } else {
                      setCarDestPlaceId('');
                      setCarDest(p.fullDescription);
                    }
                    setCarRouteResult(null); setCarRouteSearched(false); setCarRouteError('');
                  }}
                  searchTypes="mixed"
                  dark
                />
                {accommodations.length > 0 && (
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 8 }} keyboardShouldPersistTaps="handled">
                    <View style={{ flexDirection: 'row', gap: 6 }}>
                      {accommodations.filter(a => a.address).map((a) => (
                        <TouchableOpacity
                          key={a.id}
                          style={styles.hotelSuggestionChip}
                          onPress={() => {
                            setCarDest(a.address!);
                            setCarDestPlace({ placeId: '', name: a.name || '', fullDescription: a.address!, country: '' });
                            setCarRouteResult(null); setCarRouteSearched(false); setCarRouteError('');
                          }}
                        >
                          <Ionicons name="bed-outline" size={11} color={colors.textAccent} />
                          <Text style={styles.hotelSuggestionText} numberOfLines={1}>{a.name}</Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </ScrollView>
                )}
              </View>

              <DateTimePickerField
                label={t.transport.carArrivalTime}
                value={carArrival}
                onChange={(d) => { setCarArrival(d); setCarRouteResult(null); setCarRouteSearched(false); }}
                hint={t.transport.carArrivalHint}
              />

              {!carRouteSearched && (
                <TouchableOpacity
                  style={[styles.lookupBtn, { marginBottom: 12 }]}
                  onPress={handleCarRouteSearch}
                >
                  <Ionicons name="navigate-outline" size={16} color={colors.textOnPrimary} />
                  <Text style={[styles.lookupBtnText, { marginLeft: 6 }]}>{t.transport.calcRoute}</Text>
                </TouchableOpacity>
              )}

              {carRouteError ? (
                <View style={[styles.lookupErrorRow, { marginBottom: 12 }]}>
                  <Ionicons name="alert-circle-outline" size={14} color={colors.error} />
                  <Text style={styles.lookupErrorText}>{carRouteError}</Text>
                </View>
              ) : null}

              {carRouteSearched && carRouteResult && (
                <View style={styles.carRouteResultCard}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                    <Ionicons name="checkmark-circle" size={16} color={colors.textAccent} />
                    <Text style={{ fontSize: 13, fontWeight: '700', color: colors.textAccent }}>{t.transport.routeCalc}</Text>
                    <TouchableOpacity onPress={() => { setCarRouteResult(null); setCarRouteSearched(false); }} style={{ marginLeft: 'auto' }}>
                      <Text style={{ fontSize: 12, color: colors.muted, textDecorationLine: 'underline' }}>{t.transport.recalc}</Text>
                    </TouchableOpacity>
                  </View>
                  <View style={{ flexDirection: 'row', gap: 16 }}>
                    <View style={{ alignItems: 'center', flex: 1 }}>
                      <Text style={{ fontSize: 22, fontWeight: '800', color: colors.foreground }}>{carRouteResult.duration}</Text>
                      <Text style={{ fontSize: 11, color: colors.muted, marginTop: 2 }}>{t.transport.estimatedTime}</Text>
                    </View>
                    {carRouteResult.distance ? (
                      <View style={{ alignItems: 'center', flex: 1 }}>
                        <Text style={{ fontSize: 22, fontWeight: '800', color: colors.foreground }}>{carRouteResult.distance}</Text>
                        <Text style={{ fontSize: 11, color: colors.muted, marginTop: 2 }}>{t.transport.distance}</Text>
                      </View>
                    ) : null}
                  </View>
                  {carArrival && carRouteResult.durationSeconds > 0 && (
                    <View style={{ marginTop: 12, padding: 10, backgroundColor: withAlpha(colors.accent, 0.1), borderRadius: 10, borderWidth: 1, borderColor: withAlpha(colors.accent, 0.2) }}>
                      <Text style={{ fontSize: 12, color: colors.accent, fontWeight: '600' }}>
                        {t.transport.notifDepartAt(new Date(carArrival.getTime() - carRouteResult.durationSeconds * 1000).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }))}
                      </Text>
                      <Text style={{ fontSize: 11, color: colors.muted, marginTop: 2 }}>{t.transport.departureReminderDesc}</Text>
                    </View>
                  )}
                </View>
              )}

              {Platform.OS !== 'web' && (
                <TouchableOpacity
                  style={styles.notifToggleRow}
                  onPress={() => setCarNotifEnabled(!carNotifEnabled)}
                >
                  <View style={[styles.notifToggleBox, carNotifEnabled && styles.notifToggleBoxActive]}>
                    {carNotifEnabled && <Ionicons name="checkmark" size={13} color={colors.textOnPrimary} />}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.notifToggleLabel}>{t.transport.departureReminder}</Text>
                    <Text style={styles.notifToggleDesc}>{t.transport.departureReminderDesc}</Text>
                  </View>
                  <Ionicons name="notifications-outline" size={16} color={colors.accent} />
                </TouchableOpacity>
              )}

              <DocAttachField
                label={t.transport.carContract}
                uri={carContractUri}
                onPick={setCarContractUri}
                onRemove={() => setCarContractUri(null)}
              />
            </>
          ) : (mode === 'train' || mode === 'bus' || mode === 'ferry') ? (
            <>
              <View style={{ marginBottom: 14 }}>
                <Text style={styles.inputLabel}>
                  {mode === 'ferry' ? t.transport.embarkPort : t.transport.originStation}
                </Text>
                <PlacesAutocompleteInput
                  placeholder={mode === 'ferry' ? t.transport.searchEmbark : t.transport.searchOriginStation}
                  value={tbfOriginStation?.name || ''}
                  onSelect={(p) => setTbfOriginStation(p)}
                  searchTypes="establishment"
                  dark
                />
              </View>

              <View style={{ marginBottom: 14 }}>
                <Text style={styles.inputLabel}>
                  {mode === 'ferry' ? t.transport.disembarkPort : t.transport.destStation}
                </Text>
                <PlacesAutocompleteInput
                  placeholder={mode === 'ferry' ? t.transport.searchDisembark : t.transport.searchDestStation}
                  value={tbfDestStation?.name || ''}
                  onSelect={(p) => setTbfDestStation(p)}
                  searchTypes="establishment"
                  dark
                />
              </View>

              <DateTimePickerField
                label={t.transport.departureTime}
                value={tbfDeparture}
                onChange={setTbfDeparture}
              />

              <DateTimePickerField
                label={t.transport.arrivalTimeEst}
                value={tbfArrival}
                onChange={setTbfArrival}
              />

              <InputRow
                label={t.transport.ticketNumber}
                value={tbfTicketNumber}
                onChange={setTbfTicketNumber}
                placeholder="Ex: 12345678"
              />

              {Platform.OS !== 'web' && (
                <TouchableOpacity
                  style={styles.notifToggleRow}
                  onPress={() => setTbfNotifEnabled(!tbfNotifEnabled)}
                >
                  <View style={[styles.notifToggleBox, tbfNotifEnabled && styles.notifToggleBoxActive]}>
                    {tbfNotifEnabled && <Ionicons name="checkmark" size={13} color={colors.textOnPrimary} />}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.notifToggleLabel}>{t.transport.alert1hBefore}</Text>
                    <Text style={styles.notifToggleDesc}>{t.transport.alert1hDesc}</Text>
                  </View>
                  <Ionicons name="notifications-outline" size={16} color={colors.accent} />
                </TouchableOpacity>
              )}

              <DocAttachField
                label={t.transport.ticketOptional}
                uri={tbfDocUri}
                onPick={setTbfDocUri}
                onRemove={() => setTbfDocUri(null)}
              />
            </>
          ) : mode === 'other' ? (
            <>
              <InputRow
                label={t.transport.otherName}
                value={otherName}
                onChange={setOtherName}
                placeholder={t.transport.otherNamePlaceholder}
              />
              <DateTimePickerField
                label={t.transport.departureTime}
                value={otherDeparture}
                onChange={setOtherDeparture}
              />
              <DateTimePickerField
                label={t.transport.otherArrivalTime}
                value={otherArrival}
                onChange={setOtherArrival}
              />
            </>
          ) : null}

        </SheetBody>

      <SheetFooter>
        <ScalePressable
          style={[styles.addBtn, { marginTop: 0, marginBottom: 0, opacity: canAdd ? 1 : 0.4 }]}
          onPress={canAdd ? handleAdd : undefined}
          disabled={!canAdd}
        >
          <Text style={styles.addBtnText}>{t.transport.addTransportBtn}</Text>
        </ScalePressable>
      </SheetFooter>
    </SheetView>
  );
}
