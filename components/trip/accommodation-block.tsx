import React, { useMemo, useState } from 'react';
import {
  View,
  Text,
  Pressable,
  StyleSheet,
  Modal,
  TextInput,
  ScrollView,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
  Alert,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as WebBrowser from 'expo-web-browser';
import { useColors } from '@/hooks/use-colors';
import { type ThemeColorPalette } from '@/constants/theme';
import { useTripsStore } from '@/store/trips';
import { useAuthStore } from '@/store/auth';
import { generateId, formatDate } from '@/utils/trip-helpers';
import type { Trip, Accommodation, AccommodationType, Destination } from '@/types/voyage';
import { PlacesAutocompleteInput, type PlaceResult } from '@/components/ui/places-autocomplete-input';
import { DatePickerField } from '@/components/ui/date-picker-field';
import { DocAttachField } from '@/components/ui/doc-attach-field';
import { trpc } from '@/lib/trpc';
import { useTranslation } from '@/hooks/use-translation';
import type { TripPermissions } from '@/hooks/use-trip-permissions';

function withAlpha(hex: string, alpha: number): string {
  const a = Math.round(alpha * 255).toString(16).padStart(2, '0');
  return `${hex}${a}`;
}

// ─── Types ────────────────────────────────────────────────────────────────────

function getTypeOptions(t: ReturnType<typeof useTranslation>): { id: AccommodationType; label: string; icon: string }[] {
  return [
    { id: 'hotel', label: t.accommodation.types.hotel, icon: '🏨' },
    { id: 'house', label: t.accommodation.types.house, icon: '🏠' },
    { id: 'other', label: t.accommodation.types.other, icon: '📍' },
  ];
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function nightsBetween(checkIn: string, checkOut: string) {
  const a = new Date(checkIn);
  const b = new Date(checkOut);
  return Math.max(0, Math.round((b.getTime() - a.getTime()) / (1000 * 60 * 60 * 24)));
}

// ─── Modal ────────────────────────────────────────────────────────────────────

interface AddAccommodationModalProps {
  visible: boolean;
  onClose: () => void;
  destination: Destination;
  tripId: string;
  tripStartDate: string;
}

function AddAccommodationModal({
  visible,
  onClose,
  destination,
  tripId,
  tripStartDate,
}: AddAccommodationModalProps) {
  const t = useTranslation();
  const colors = useColors();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const addAccommodation = useTripsStore((s) => s.addAccommodation);

  const [type, setType] = useState<AccommodationType>('hotel');
  const [checkIn, setCheckIn] = useState<Date>(new Date(tripStartDate));
  const [checkOut, setCheckOut] = useState<Date>(() => {
    const d = new Date(tripStartDate);
    // A trip of N days spans N-1 nights of hotel stay (e.g. a 3-day trip is 2 nights).
    d.setDate(d.getDate() + Math.max(1, destination.days - 1));
    return d;
  });

  // Hotel / Other fields
  const [hotelPlace, setHotelPlace] = useState<PlaceResult | null>(null);
  const [hotelName, setHotelName] = useState('');
  const [hotelAddress, setHotelAddress] = useState('');
  const [hotelPlaceId, setHotelPlaceId] = useState('');

  // House/Apt fields
  const [houseAddressPlace, setHouseAddressPlace] = useState<PlaceResult | null>(null);
  const [houseAddress, setHouseAddress] = useState('');

  // Other name (free text)
  const [otherName, setOtherName] = useState('');

  // Common fields
  const [confirmationCode, setConfirmationCode] = useState('');
  const [confirmationDocUri, setConfirmationDocUri] = useState<string | null>(null);

  // Fetch hotel details (address) when a hotel place is selected
  const preferredLanguage = useAuthStore((s) => s.preferredLanguage);
  const detailsQuery = trpc.places.details.useQuery(
    { placeId: hotelPlaceId, language: preferredLanguage },
    { enabled: hotelPlaceId.length > 0, staleTime: 1000 * 60 * 60 * 24 }
  );

  React.useEffect(() => {
    if (detailsQuery.data?.address) {
      setHotelAddress(detailsQuery.data.address);
    }
  }, [detailsQuery.data]);

  const isHouse = type === 'house';
  const isHotelOrOther = type === 'hotel' || type === 'other';

  const canSave = isHouse
    ? houseAddress.trim().length > 0
    : (hotelName.trim().length > 0 || otherName.trim().length > 0);

  const handleSave = async () => {
    if (!canSave) return;

    const acc: Accommodation = {
      id: generateId(),
      destinationId: destination.id,
      name: isHouse ? houseAddress.trim() : (type === 'other' ? otherName.trim() : hotelName.trim()),
      type,
      address: isHouse ? houseAddress.trim() : hotelAddress.trim() || undefined,
      checkIn: checkIn.toISOString(),
      checkOut: checkOut.toISOString(),
      confirmationCode: confirmationCode.trim() || undefined,
      confirmationDocUri: confirmationDocUri || undefined,
    };
    await addAccommodation(tripId, acc);
    handleClose();
  };

  const handleClose = () => {
    setType('hotel');
    setHotelPlace(null); setHotelName(''); setHotelAddress(''); setHotelPlaceId('');
    setHouseAddressPlace(null); setHouseAddress('');
    setOtherName('');
    setConfirmationCode(''); setConfirmationDocUri(null);
    onClose();
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={handleClose}>
      <KeyboardAvoidingView
        style={{ flex: 1, justifyContent: 'flex-end' }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
      <View style={styles.overlay}>
        <View style={[styles.addSheet, { backgroundColor: colors.background }]}>
          <View style={[styles.handle, { backgroundColor: colors.border }]} />

          <View style={styles.addHeader}>
            <Text style={[styles.addTitle, { color: colors.foreground }]}>
              {t.accommodation.addTitle} {destination.name}
            </Text>
            <Pressable onPress={handleClose} style={[styles.closeBtn, { backgroundColor: colors.surface }]}>
              <Ionicons name="close" size={16} color={colors.foreground} />
            </Pressable>
          </View>

          <ScrollView
            style={styles.addScroll}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            {/* 1. Type */}
            <Text style={[styles.fieldLabel, { color: colors.muted }]}>{t.accommodation.type.toUpperCase()}</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.typeRow} keyboardShouldPersistTaps="handled">
              {getTypeOptions(t).map((opt) => (
                <Pressable
                  key={opt.id}
                  onPress={() => setType(opt.id)}
                  style={({ pressed }) => [
                    styles.typeChip,
                    {
                      backgroundColor: type === opt.id ? colors.primary : colors.surface,
                      borderColor: type === opt.id ? colors.primary : colors.border,
                      opacity: pressed ? 0.8 : 1,
                    },
                  ]}
                >
                  <Text style={styles.typeChipEmoji}>{opt.icon}</Text>
                  <Text style={[styles.typeChipLabel, { color: type === opt.id ? colors.textOnPrimary : colors.foreground }]}>
                    {opt.label}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>

            {/* 2. Check-in / Check-out */}
            <View style={styles.dateRow}>
              <View style={{ flex: 1 }}>
                <DatePickerField
                  label={t.accommodation.checkIn.toUpperCase()}
                  value={checkIn}
                  onChange={(d) => {
                    setCheckIn(d);
                    if (d >= checkOut) {
                      const next = new Date(d);
                      next.setDate(next.getDate() + 1);
                      setCheckOut(next);
                    }
                  }}
                />
              </View>
              <View style={[styles.nightsBadge, { backgroundColor: colors.primary }]}>
                <Text style={styles.nightsNum}>
                  {nightsBetween(checkIn.toISOString(), checkOut.toISOString())}
                </Text>
                <Text style={styles.nightsLabel}>{t.accommodation.nights}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <DatePickerField
                  label={t.accommodation.checkOut.toUpperCase()}
                  value={checkOut}
                  onChange={(d) => {
                    if (d > checkIn) setCheckOut(d);
                  }}
                />
              </View>
            </View>

            {/* 3a. Hotel / Other: name via Google Places */}
            {isHotelOrOther && type === 'hotel' && (
              <View style={{ marginBottom: 14 }}>
                <Text style={[styles.fieldLabel, { color: colors.muted }]}>{t.accommodation.hotelName.toUpperCase()} *</Text>
                <PlacesAutocompleteInput
                  placeholder={t.accommodation.hotelSearchPlaceholder}
                  value={hotelPlace?.name || ''}
                  onSelect={(p) => {
                    setHotelPlace(p);
                    setHotelName(p.name);
                    setHotelPlaceId(p.placeId);
                  }}
                  searchTypes="establishment"
                  biasLat={destination.lat}
                  biasLng={destination.lng}
                />
              </View>
            )}

            {/* 3b. Other type: free text name */}
            {type === 'other' && (
              <View style={{ marginBottom: 14 }}>
                <Text style={[styles.fieldLabel, { color: colors.muted }]}>{t.accommodation.localName.toUpperCase()} *</Text>
                <TextInput
                  style={[styles.input, { backgroundColor: colors.surface, color: colors.foreground }]}
                  placeholder={t.accommodation.localNamePlaceholder}
                  placeholderTextColor={colors.muted}
                  value={otherName}
                  onChangeText={setOtherName}
                />
              </View>
            )}

            {/* 3c. Hotel: address auto-filled from Google, editable */}
            {type === 'hotel' && (
              <View style={{ marginBottom: 14 }}>
                <Text style={[styles.fieldLabel, { color: colors.muted }]}>{t.accommodation.address.toUpperCase()}</Text>
                {detailsQuery.isFetching ? (
                  <View style={[styles.input, { backgroundColor: colors.surface, justifyContent: 'center' }]}>
                    <Text style={{ color: colors.muted, fontSize: 13 }}>{t.accommodation.fetchingAddress}</Text>
                  </View>
                ) : (
                  <TextInput
                    style={[styles.input, { backgroundColor: colors.surface, color: colors.foreground }]}
                    placeholder={t.accommodation.addressAutoFilled}
                    placeholderTextColor={colors.muted}
                    value={hotelAddress}
                    onChangeText={setHotelAddress}
                  />
                )}
              </View>
            )}

            {/* 3d. House/Apt: only address via Google Places */}
            {isHouse && (
              <View style={{ marginBottom: 14 }}>
                <Text style={[styles.fieldLabel, { color: colors.muted }]}>{t.accommodation.address.toUpperCase()} *</Text>
                <PlacesAutocompleteInput
                  placeholder={t.accommodation.addressSearchPlaceholder}
                  value={houseAddressPlace?.fullDescription || ''}
                  onSelect={(p) => {
                    setHouseAddressPlace(p);
                    setHouseAddress(p.fullDescription);
                  }}
                  searchTypes="address"
                  biasLat={destination.lat}
                  biasLng={destination.lng}
                />
              </View>
            )}

            {/* 4. Confirmation code */}
            <Text style={[styles.fieldLabel, { color: colors.muted }]}>{t.accommodation.confirmationCode.toUpperCase()}</Text>
            <TextInput
              style={[styles.input, { backgroundColor: colors.surface, color: colors.foreground }]}
              placeholder={t.accommodation.confirmationCodePlaceholder}
              placeholderTextColor={colors.muted}
              value={confirmationCode}
              onChangeText={setConfirmationCode}
              autoCapitalize="characters"
            />

            {/* 5. Confirmation document */}
            <DocAttachField
              label={`${t.accommodation.confirmationDoc.toUpperCase()} (${t.common.optional.toUpperCase()})`}
              uri={confirmationDocUri}
              onPick={setConfirmationDocUri}
              onRemove={() => setConfirmationDocUri(null)}
            />

            <TouchableOpacity
              onPress={handleSave}
              disabled={!canSave}
              activeOpacity={0.7}
              style={[styles.saveBtn, { backgroundColor: canSave ? colors.primary : colors.border }]}
            >
              <Text style={[styles.saveBtnText, { color: canSave ? colors.textOnPrimary : colors.muted }]}>
                {t.accommodation.save}
              </Text>
            </TouchableOpacity>

            <View style={{ height: 40 }} />
          </ScrollView>
        </View>
      </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// ─── Main Block ───────────────────────────────────────────────────────────────

interface AccommodationBlockProps {
  trip: Trip;
  permissions: TripPermissions;
}

export function AccommodationBlock({ trip, permissions }: AccommodationBlockProps) {
  const t = useTranslation();
  const preferredLanguage = useAuthStore((s) => s.preferredLanguage);
  const colors = useColors();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { canEdit } = permissions;
  const removeAccommodation = useTripsStore((s) => s.removeAccommodation);
  const [addingForDest, setAddingForDest] = useState<Destination | null>(null);

  return (
    <View style={styles.container}>
      <View style={styles.blockHeader}>
        <View style={styles.blockTitleRow}>
          <Ionicons name="bed-outline" size={16} color={colors.textAccent} />
          <Text style={styles.blockTitle}>{t.accommodation.title.toUpperCase()}</Text>
        </View>
      </View>

      {trip.destinations.map((dest) => {
        const destAccommodations = trip.accommodations.filter((a) => a.destinationId === dest.id);
        return (
          <View key={dest.id} style={styles.destSection}>
            <View style={styles.destHeaderRow}>
              <Text style={styles.destName}>{dest.name}</Text>
              <Text style={styles.destDays}>{dest.days} {dest.days !== 1 ? t.common.days : t.common.day}</Text>
            </View>

            {destAccommodations.length === 0 ? (
              <Text style={styles.noAccText}>{t.accommodation.noAccommodation}</Text>
            ) : (
              destAccommodations.map((acc) => {
                const typeInfo = getTypeOptions(t).find((opt) => opt.id === acc.type);
                const nights = nightsBetween(acc.checkIn, acc.checkOut);
                return (
                  <View key={acc.id} style={styles.accCard}>
                    <View style={styles.accCardHeader}>
                      <Text style={styles.accTypeEmoji}>{typeInfo?.icon || '🏨'}</Text>
                      <View style={styles.accInfo}>
                        <Text style={styles.accName}>{acc.name}</Text>
                        <Text style={styles.accDates}>
                          {formatDate(acc.checkIn, 'short', preferredLanguage)} → {formatDate(acc.checkOut, 'short', preferredLanguage)} ·                           {nights} {t.accommodation.nights}
                        </Text>
                        {acc.confirmationCode && (
                          <Text style={styles.accCode}>{t.accommodation.bookingRef}: {acc.confirmationCode}</Text>
                        )}
                        {acc.address && (
                          <Text style={styles.accAddress} numberOfLines={1}>{acc.address}</Text>
                        )}
                        {acc.confirmationDocUri && (
                          <TouchableOpacity
                            style={styles.docBadge}
                            activeOpacity={0.7}
                            onPress={() => {
                              WebBrowser.openBrowserAsync(acc.confirmationDocUri!, {
                                presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET,
                              }).catch(() =>
                                Alert.alert(t.common.error, t.documentsExtra.openError)
                              );
                            }}
                          >
                            <Ionicons name="document-attach-outline" size={11} color={colors.textAccent} />
                            <Text style={styles.docBadgeText}>{t.accommodation.confirmationAttached}</Text>
                            <Ionicons name="open-outline" size={10} color={withAlpha(colors.primary, 0.7)} />
                          </TouchableOpacity>
                        )}
                      </View>
                      {canEdit ? (
                        <Pressable
                          onPress={() => removeAccommodation(trip.id, acc.id)}
                          style={({ pressed }) => [styles.removeBtn, { opacity: pressed ? 0.7 : 1 }]}
                        >
                          <Ionicons name="trash-outline" size={14} color={colors.error} />
                        </Pressable>
                      ) : null}
                    </View>
                  </View>
                );
              })
            )}

            {canEdit ? (
              <Pressable
                onPress={() => setAddingForDest(dest)}
                style={({ pressed }) => [styles.addAccBtn, { opacity: pressed ? 0.8 : 1 }]}
              >
                <Ionicons name="add" size={14} color={colors.textAccent} />
                <Text style={styles.addAccBtnText}>{t.accommodation.addAccommodation}</Text>
              </Pressable>
            ) : null}
          </View>
        );
      })}

      {addingForDest && (
        <AddAccommodationModal
          visible={true}
          onClose={() => setAddingForDest(null)}
          destination={addingForDest}
          tripId={trip.id}
          tripStartDate={trip.startDate}
        />
      )}
    </View>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const createStyles = (colors: ThemeColorPalette) => StyleSheet.create({
  container: {
    borderRadius: 16,
    padding: 16,
    marginBottom: 12,
  },
  blockHeader: {
    marginBottom: 12,
  },
  blockTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  blockTitle: {
    color: colors.textAccent,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1,
  },
  destSection: {
    marginBottom: 16,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    paddingTop: 12,
  },
  destHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  destName: {
    color: colors.foreground,
    fontSize: 14,
    fontWeight: '600',
  },
  destDays: {
    color: colors.textAccent,
    fontSize: 12,
  },
  noAccText: {
    color: colors.muted,
    fontSize: 13,
    marginBottom: 8,
  },
  accCard: {
    backgroundColor: colors.surface,
    borderRadius: 10,
    padding: 12,
    marginBottom: 8,
  },
  accCardHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  accTypeEmoji: {
    fontSize: 22,
    marginTop: 2,
  },
  accInfo: {
    flex: 1,
    gap: 2,
  },
  accName: {
    color: colors.foreground,
    fontSize: 14,
    fontWeight: '600',
  },
  accDates: {
    color: colors.textAccent,
    fontSize: 12,
  },
  accCode: {
    color: colors.muted,
    fontSize: 11,
  },
  accAddress: {
    color: colors.muted,
    fontSize: 11,
    marginTop: 2,
  },
  docBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 4,
  },
  docBadgeText: {
    color: colors.textAccent,
    fontSize: 11,
  },
  removeBtn: {
    padding: 4,
  },
  addAccBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: withAlpha(colors.primary, 0.3),
    borderStyle: 'dashed',
    alignSelf: 'flex-start',
  },
  addAccBtnText: {
    color: colors.textAccent,
    fontSize: 13,
    fontWeight: '500',
  },
  // Modal
  // Full-screen backdrop scrim behind the bottom sheet — universal UI
  // pattern, intentionally theme-independent.
  overlay: {
    flex: 1,
    backgroundColor: colors.overlayModal,
    justifyContent: 'flex-end',
  },
  addSheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingTop: 12,
    maxHeight: '92%',
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: 16,
  },
  addHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    marginBottom: 16,
  },
  addTitle: {
    fontSize: 16,
    fontWeight: '700',
    flex: 1,
  },
  closeBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addScroll: {
    paddingHorizontal: 20,
  },
  typeRow: {
    marginBottom: 16,
  },
  typeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 20,
    borderWidth: 1,
    marginRight: 8,
  },
  typeChipEmoji: {
    fontSize: 16,
  },
  typeChipLabel: {
    fontSize: 13,
    fontWeight: '500',
  },
  fieldLabel: {
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 1,
    marginBottom: 8,
  },
  input: {
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14,
    marginBottom: 16,
  },
  dateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 16,
  },
  nightsBadge: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    minWidth: 44,
  },
  nightsNum: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '700',
  },
  nightsLabel: {
    color: 'rgba(255,255,255,0.7)',
    fontSize: 9,
    fontWeight: '600',
  },
  saveBtn: {
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 8,
    marginBottom: 8,
  },
  saveBtnText: {
    fontSize: 15,
    fontWeight: '700',
  },
});
