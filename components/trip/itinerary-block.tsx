import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, ScrollView,
  Linking, ActivityIndicator, Modal, Alert, TextInput, FlatList,
  Platform, Animated, Image, KeyboardAvoidingView,
} from 'react-native';
import { Image as ExpoImage } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { Swipeable } from 'react-native-gesture-handler';
import * as Haptics from 'expo-haptics';
import * as WebBrowser from 'expo-web-browser';
import { router } from 'expo-router';
import { ScalePressable } from '@/components/ui/scale-pressable';
import { useTripsStore } from '@/store/trips';
import { useShallow } from 'zustand/react/shallow';
import { useAuthStore } from '@/store/auth';
import { handlePaywallError } from '@/hooks/use-paywall-guard';
import { usePlacePhotoBackfill } from '@/hooks/use-place-photo-backfill';
import { trpc } from '@/lib/trpc';
import { CityTransportSection } from '@/components/trip/transport-block';
import { PlacesAutocompleteInput, type PlaceResult } from '@/components/ui/places-autocomplete-input';
import { generateId } from '@/utils/trip-helpers';
import { buildStopMapsUrl, buildDirectionsUrl } from '@/utils/maps-url';
import { buildConsecutiveLegs, chunkLegs } from '@/utils/route-legs';
import { toDateLocale } from '@/utils/date-locale';
import type { Trip, DayItinerary, TravelPace, Accommodation, Place, ItineraryStop, CityTransportMode } from '@/types/voyage';
import type { TripPermissions } from '@/hooks/use-trip-permissions';
import { useTranslation } from '@/hooks/use-translation';
import type { Translations } from '@/i18n';
import { useColors } from '@/hooks/use-colors';
import { SchemeColors, type ThemeColorPalette } from '@/constants/theme';

// `colors.error` is tuned to work as TEXT on background/surface — its dark-
// scheme value is too light to hold white/cream text as a solid button fill
// (3.12:1). Destructive-action buttons (swipe-to-delete) use the fixed
// light-scheme error red instead, which passes in both cases.
const ERROR_FILL = SchemeColors.light.error;

function withAlpha(hex: string, alpha: number): string {
  const a = Math.round(alpha * 255).toString(16).padStart(2, '0');
  return `${hex}${a}`;
}

// ─── Stop timeline layout constants ────────────────────────────────────────────
// Single source of truth for the left-hand timeline column shared by every
// stop's icon circle, the continuous connector line, and the transit pill's
// own icon circle — all three must sit on the exact same vertical axis.
const TIMELINE_COL_WIDTH = 40;
const TIMELINE_CIRCLE_SIZE = 30;
const TIMELINE_LINE_WIDTH = 1.5;
const TIMELINE_PILL_ICON_SIZE = 28;
const TIMELINE_PILL_VERTICAL_GAP = 12; // equal space above/below the pill, regardless of card height
const TIMELINE_PILL_MIN_WIDTH = 92;
// stopRow's own paddingVertical (6) + gmIconCol's paddingTop (2) + the
// circle's own height — i.e. exactly where the circle's bottom edge sits,
// so the connector line starts flush against it, never overlapping into it
// or leaving a gap below it.
const TIMELINE_ROW_TOP_PADDING = 6;
const TIMELINE_COL_TOP_PADDING = 2;
const TIMELINE_LINE_TOP = TIMELINE_ROW_TOP_PADDING + TIMELINE_COL_TOP_PADDING + TIMELINE_CIRCLE_SIZE;
// Column's horizontal inset shared by the header row and the transit row
// (stopRow's paddingHorizontal) — both rows' content starts from this same
// x, which is what keeps the stop circle and the pill's icon circle (each
// centered within a TIMELINE_COL_WIDTH-wide box) on the same vertical axis.
const TIMELINE_ROW_LEFT_PADDING = 4;
const TIMELINE_LINE_LEFT = TIMELINE_ROW_LEFT_PADDING + TIMELINE_COL_WIDTH / 2 - TIMELINE_LINE_WIDTH / 2;
// Pill's own internal left padding so its first child (the icon circle) ends
// up centered at the same local x as the main column's center.
const TIMELINE_PILL_PADDING_LEFT = TIMELINE_COL_WIDTH / 2 - TIMELINE_PILL_ICON_SIZE / 2;

// ─── Category helpers ─────────────────────────────────────────────────────────

const CATEGORY_ICONS: Record<string, string> = {
  attraction: 'camera-outline',
  restaurant: 'restaurant-outline',
  cafe: 'cafe-outline',
  museum: 'book-outline',
  park: 'leaf-outline',
  beach: 'sunny-outline',
  market: 'basket-outline',
  neighborhood: 'navigate-outline',
  hidden_gem: 'diamond-outline',
  hotel: 'bed-outline',
  other: 'location-outline',
};

const CATEGORY_COLORS: Record<string, string> = {
  attraction: '#3D5A2E',
  restaurant: '#E07B5A',
  cafe: '#C4A35A',
  museum: '#7B9FD4',
  park: '#52B788',
  beach: '#4FA8D8',
  market: '#D9A441',
  neighborhood: '#9B7EDE',
  hidden_gem: '#B88BF5',
  hotel: '#7B9FD4',
  other: '#A8D5B5',
};

function CATEGORY_LABEL_MAP(t: Translations): Record<string, string> {
  return {
    attraction: t.places.categories.attraction,
    restaurant: t.places.categories.restaurant,
    cafe: t.places.categories.cafe,
    museum: t.places.categories.museum,
    park: t.places.categories.park,
    beach: t.places.categories.beach,
    market: t.places.categories.market,
    neighborhood: t.places.categories.neighborhood,
    hidden_gem: t.places.categories.hiddenGem,
    hotel: t.places.categories.hotel,
    other: t.places.categories.other,
  };
}

function getPaceOptions(t: Translations): { id: TravelPace; label: string; icon: string; desc: string }[] {
  return [
    { id: 'relaxado', label: t.itinerary.paceOptionsLabels.relaxado, icon: 'sunny-outline', desc: t.itinerary.paceOptionsDesc.relaxado },
    { id: 'moderado', label: t.itinerary.paceOptionsLabels.moderado, icon: 'partly-sunny-outline', desc: t.itinerary.paceOptionsDesc.moderado },
    { id: 'intenso', label: t.itinerary.paceOptionsLabels.intenso, icon: 'flash-outline', desc: t.itinerary.paceOptionsDesc.intenso },
  ];
}

// ─── Build empty day placeholders ─────────────────────────────────────────────

function buildEmptyDays(totalDays: number, startDate: string): DayItinerary[] {
  return Array.from({ length: totalDays }, (_, i) => {
    const d = new Date(startDate);
    d.setDate(d.getDate() + i);
    return {
      date: d.toISOString().split('T')[0],
      destination: '',
      title: '',
      tips: '',
      estimatedCost: 0,
    } as DayItinerary;
  });
}

function getGenerationErrorMessage(e: any, fallback: string): string {
  return e?.message || e?.shape?.message || fallback;
}

// ─── Day Selector ─────────────────────────────────────────────────────────────

function DaySelector({
  totalDays, selectedIndex, onSelect, startDate,
}: {
  totalDays: number; selectedIndex: number; onSelect: (i: number) => void; startDate: string;
}) {
  const colors = useColors();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const preferredLanguage = useAuthStore((s) => s.preferredLanguage);
  const dateLocale = toDateLocale(preferredLanguage);
  const weekdayFormatter = useMemo(() => new Intl.DateTimeFormat(dateLocale, { weekday: 'short' }), [dateLocale]);
  const monthFormatter = useMemo(() => new Intl.DateTimeFormat(dateLocale, { month: 'short' }), [dateLocale]);
  return (
    <ScrollView
      horizontal showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ gap: 8, paddingHorizontal: 2, paddingBottom: 4 }}
      style={{ marginBottom: 16 }}
      keyboardShouldPersistTaps="handled"
    >
      {Array.from({ length: totalDays }, (_, i) => {
        const base = new Date(startDate);
        base.setDate(base.getDate() + i);
        const isSelected = i === selectedIndex;
        return (
          <TouchableOpacity
            key={i} onPress={() => { Haptics.selectionAsync(); onSelect(i); }}
            style={[styles.dayChip, isSelected && styles.dayChipActive]}
          >
            <Text style={[styles.dayChipName, isSelected && styles.dayChipNameActive]}>
              {weekdayFormatter.format(base)}
            </Text>
            <Text style={[styles.dayChipNum, isSelected && styles.dayChipNumActive]}>
              {base.getDate()}
            </Text>
            <Text style={[styles.dayChipMonth, isSelected && styles.dayChipMonthActive]}>
              {monthFormatter.format(base)}
            </Text>
          </TouchableOpacity>
        );
      })}
    </ScrollView>
  );
}

// ─── Hotel helper ───────────────────────────────────────────────────────────

/**
 * Returns the active accommodation for a given date (YYYY-MM-DD).
 * An accommodation is active if checkIn <= date <= checkOut.
 */
function getHotelForDay(date: string, accommodations: Accommodation[]): Accommodation | null {
  if (!date || !accommodations?.length) return null;
  const d = date.split('T')[0];
  for (const acc of accommodations) {
    const ci = acc.checkIn?.split('T')[0];
    const co = acc.checkOut?.split('T')[0];
    if (!ci || !co) continue;
    if (d >= ci && d <= co && acc.address) return acc;
  }
  return null;
}

// Builds the full stops list for a day (real stops + virtual hotel stop, if any),
// supporting both the new stops[] format and the legacy morning/afternoon/evening one.
function computeDayStops(
  day: DayItinerary | undefined,
  accommodations?: Accommodation[]
): { rawStops: StopLike[]; hotelStop: StopLike | null; stops: StopLike[] } {
  const rawStops: StopLike[] = day
    ? ((day as any).stops && (day as any).stops.length > 0
        ? (day as any).stops
        : [
            day.morning   ? { id: 'm', time: day.morning.time   || '09:00', placeName: day.morning.activity,   placeCategory: 'attraction', description: day.morning.tip   } : null,
            day.afternoon ? { id: 'a', time: day.afternoon.time || '14:00', placeName: day.afternoon.activity, placeCategory: 'restaurant', description: day.afternoon.tip } : null,
            day.evening   ? { id: 'e', time: day.evening.time   || '19:00', placeName: day.evening.activity,   placeCategory: 'other',      description: day.evening.tip   } : null,
          ].filter(Boolean) as StopLike[])
    : [];

  const dayDate = day?.date || '';
  const hotelForDay = getHotelForDay(dayDate, accommodations || []);
  const hotelStop: StopLike | null = hotelForDay ? {
    id: undefined, // virtual — not persisted
    time: '',
    placeName: hotelForDay.name || 'Hospedagem',
    placeCategory: 'hotel' as any,
    description: hotelForDay.address,
    address: hotelForDay.address,
  } : null;

  const stops: StopLike[] = hotelStop ? [hotelStop, ...rawStops] : rawStops;
  return { rawStops, hotelStop, stops };
}

// ─── Stop Item ────────────────────────────────────────────────────────────────

interface StopLike {
  id?: string;
  time: string;
  placeName?: string;
  activity?: string;
  placeCategory?: string;
  description?: string;
  tip?: string;
  hours?: string;
  address?: string;
  website?: string;
  lat?: number;
  lng?: number;
  imageUrl?: string;
  placeId?: string;
  googlePlaceId?: string;
  travelTimeToNext?: string;
  travelModeToNext?: string;
  mapsUrlToNext?: string;
}

function StopItem({
  stop,
  isLast,
  nextStop,
  cityTransportMode,
  routesSettled = true,
  destinationContext,
  onDelete,
  onTimeChange,
  onMove,
  onEdit,
  animIndex = 0,
  linkedPlace,
}: {
  stop: StopLike;
  isLast: boolean;
  nextStop?: StopLike | null;
  cityTransportMode?: string;
  routesSettled?: boolean;
  destinationContext?: string;
  onDelete?: () => void;
  onTimeChange?: (t: string) => void;
  onMove?: () => void;
  onEdit?: (updates: Partial<ItineraryStop>) => void;
  animIndex?: number;
  linkedPlace?: Place | null;
}) {
  const t = useTranslation();
  const colors = useColors();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [expanded, setExpanded] = useState(false);
  const [editingTime, setEditingTime] = useState(false);
  const [timeInput, setTimeInput] = useState(stop.time || '');
  const [showEditModal, setShowEditModal] = useState(false);
  const [editName, setEditName] = useState(stop.placeName || stop.activity || '');
  const [editDesc, setEditDesc] = useState(stop.description || stop.tip || '');
  const [editCat, setEditCat] = useState(stop.placeCategory || 'other');
  const [editNotes, setEditNotes] = useState((stop as any).notes || '');
  const swipeableRef = useRef<Swipeable>(null);

  // Animated entry: fade + slide-in from right
  const fadeAnim = useRef(new Animated.Value(0)).current;
  const slideAnim = useRef(new Animated.Value(20)).current;
  useEffect(() => {
    Animated.parallel([
      Animated.timing(fadeAnim, { toValue: 1, duration: 280, delay: animIndex * 80, useNativeDriver: true }),
      Animated.timing(slideAnim, { toValue: 0, duration: 280, delay: animIndex * 80, useNativeDriver: true }),
    ]).start();
  }, []);

  const name = stop.placeName || stop.activity || '';
  const desc = stop.description || stop.tip || '';
  const cat  = stop.placeCategory || 'other';
  const catIcon  = CATEGORY_ICONS[cat] || 'location-outline';
  const catColor = CATEGORY_COLORS[cat] || colors.textAccent;

  // Always opens the PLACE itself (a search, never directions) — Maps shows
  // it by name/card, not as a bare coordinate pin. The separate "trajeto"
  // link between consecutive stops is openMapsToNext below.
  const openMaps = () => {
    Linking.openURL(buildStopMapsUrl(stop, destinationContext));
  };

  const openMapsToNext = () => {
    if (!nextStop) return;
    const travelmode = toDirectionsMode(stop.travelModeToNext || cityTransportMode);
    const url = stop.mapsUrlToNext || buildDirectionsUrl(stop, nextStop, travelmode, destinationContext);
    Linking.openURL(url);
  };

  // Swipe-left reveals the delete button on the right
  const renderRightActions = () => (
    <TouchableOpacity
      onPress={() => {
        swipeableRef.current?.close();
        onDelete?.();
      }}
      style={styles.swipeDeleteAction}
    >
      <Ionicons name="trash-outline" size={20} color="#fff" />
      <Text style={styles.swipeDeleteText}>{t.common.delete}</Text>
    </TouchableOpacity>
  );

  const stopContent = (
    <Animated.View style={[styles.stopAnimatedBg, { opacity: fadeAnim, transform: [{ translateX: slideAnim }] }]}>
      {/* Continuous connector from this stop's icon circle down to the next
          stop's — spans the WHOLE wrapper (header + expanded content + the
          transit pill below), not just the header row, so it never looks
          cut short; the pill is painted after it, on top, as it slides over
          this same column. */}
      {!isLast && <View style={styles.gmContinuousLine} />}

      {/* ── Main row: icon-col | content-col | time+move-col ── */}
      <TouchableOpacity
        onPress={() => setExpanded(!expanded)}
        activeOpacity={0.75}
        style={styles.stopRow}
      >
        {/* Left: icon circle — opaque backing first, so the continuous
            connector line never shows through the circle's own semi-
            transparent category tint. */}
        <View style={styles.gmIconCol}>
          <View style={styles.gmIconCircleBacking}>
            <View style={[styles.gmIconCircle, { backgroundColor: `${catColor}20`, borderColor: `${catColor}50` }]}>
              <Ionicons name={catIcon as any} size={15} color={catColor} />
            </View>
          </View>
        </View>

        {/* Center: name + description */}
        <View style={styles.gmContent}>
          <Text style={styles.stopName}>{name}</Text>
          {desc ? (
            <Text style={styles.stopDesc} numberOfLines={expanded ? undefined : 1}>{desc}</Text>
          ) : null}
          {expanded && (
            <View style={styles.stopExpanded}>
              {/* Place photo — from stop or linked Place */}
              {(stop.imageUrl || linkedPlace?.imageUrl) ? (
                <ExpoImage
                  source={{ uri: stop.imageUrl || linkedPlace?.imageUrl }}
                  style={styles.stopPhoto}
                  contentFit="cover"
                  cachePolicy="memory-disk"
                  transition={150}
                />
              ) : null}

              {stop.hours ? (
                <View style={styles.stopDetail}>
                  <Ionicons name="time-outline" size={12} color={colors.muted} />
                  <Text style={styles.stopDetailText}>{stop.hours}</Text>
                </View>
              ) : null}
              {stop.address ? (
                <View style={styles.stopDetail}>
                  <Ionicons name="location-outline" size={12} color={colors.muted} />
                  <Text style={styles.stopDetailText}>{stop.address}</Text>
                </View>
              ) : null}

              {/* Attachments from linked Place */}
              {(linkedPlace?.attachments && linkedPlace.attachments.length > 0) ? (
                <View style={styles.stopAttachList}>
                  {linkedPlace.attachments.map((att) => (
                    <TouchableOpacity
                      key={att.id}
                      style={styles.stopAttachChip}
                      onPress={() => att.url ? WebBrowser.openBrowserAsync(att.url, {
                        presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET,
                      }) : null}
                    >
                      <Ionicons
                        name={att.type === 'pdf' ? 'document-text-outline' : 'image-outline'}
                        size={12}
                        color={withAlpha(colors.accent, 0.8)}
                      />
                      <Text style={styles.stopAttachChipText} numberOfLines={1}>{att.name}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              ) : null}

              <View style={styles.stopActions}>
                {name ? (
                  <TouchableOpacity onPress={openMaps} style={styles.stopActionBtn}>
                    <Ionicons name="map-outline" size={13} color={colors.textAccent} />
                    <Text style={styles.stopActionText}>{t.places.details.maps}</Text>
                  </TouchableOpacity>
                ) : null}
                {/* Website — from stop or linked Place */}
                {(stop.website || linkedPlace?.website) ? (
                  <TouchableOpacity
                    onPress={() => Linking.openURL(stop.website || linkedPlace?.website || '')}
                    style={styles.stopActionBtn}
                  >
                    <Ionicons name="globe-outline" size={13} color={colors.textAccent} />
                    <Text style={styles.stopActionText}>{t.places.details.website}</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            </View>
          )}
        </View>

        {/* Right: time (tap to edit) + move button */}
        <View style={styles.gmRightCol}>
          {/* Time — tap to edit (only when editing is allowed) */}
          {stop.time ? (
            onTimeChange ? (
              <TouchableOpacity
                onPress={(e) => { e.stopPropagation?.(); setTimeInput(stop.time || ''); setEditingTime(true); }}
                style={styles.gmTimeBtn}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Text style={styles.gmTimeText}>{stop.time}</Text>
              </TouchableOpacity>
            ) : (
              <View style={styles.gmTimeBtn}>
                <Text style={styles.gmTimeText}>{stop.time}</Text>
              </View>
            )
          ) : null}
          {/* Move button — only for real stops */}
          {onMove ? (
            <TouchableOpacity
              onPress={(e) => { e.stopPropagation?.(); onMove(); }}
              style={styles.gmMoveBtn}
              hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            >
              <Ionicons name="swap-vertical-outline" size={16} color={colors.muted} />
            </TouchableOpacity>
          ) : null}
        </View>
      </TouchableOpacity>

      {/* Time Edit Modal */}
      <Modal visible={editingTime} transparent animationType="fade" onRequestClose={() => setEditingTime(false)}>
        <View style={styles.timeModalOverlay}>
          <View style={styles.timeModalSheet}>
            <Text style={styles.timeModalTitle}>{t.itinerary.stopTime}</Text>
            <TextInput
              style={styles.timeModalInput}
              value={timeInput}
              onChangeText={setTimeInput}
              placeholder="09:30"
              placeholderTextColor={colors.muted}
              keyboardType="numbers-and-punctuation"
              maxLength={5}
              autoFocus
              returnKeyType="done"
              onSubmitEditing={() => {
                if (onTimeChange && timeInput.match(/^\d{1,2}:\d{2}$/)) {
                  onTimeChange(timeInput);
                }
                setEditingTime(false);
              }}
            />
            <Text style={styles.timeModalHint}>{t.itinerary.stopTime}: HH:MM</Text>
            <View style={styles.timeModalActions}>
              <TouchableOpacity style={styles.timeModalCancel} onPress={() => setEditingTime(false)}>
                <Text style={styles.timeModalCancelText}>{t.common.cancel}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.timeModalConfirm}
                activeOpacity={0.7}
                onPress={() => {
                  if (onTimeChange && timeInput.trim()) {
                    onTimeChange(timeInput.trim());
                  }
                  setEditingTime(false);
                }}
              >
                <Text style={styles.timeModalConfirmText}>{t.common.save}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Transit connector to next stop — the Maps link is always available
          (built locally, falling back to name+city when unresolved yet).
          The duration shows a spinner only while route enrichment is still
          actively trying (routesSettled === false); once that pass settles
          (success, failure, or its own 10s timeout) an unresolved leg falls
          back to icon-only — never an infinite spinner — but the pill stays
          tappable either way. */}
      {!isLast && nextStop ? (
        <View style={styles.gmTransitRow}>
          <TouchableOpacity
            style={styles.gmTransitPill}
            onPress={openMapsToNext}
            activeOpacity={0.6}
          >
            <View style={styles.gmTransitIconCircle}>
              <Ionicons
                name={travelModeIcon(stop.travelModeToNext || cityTransportMode) as any}
                size={13}
                color={colors.muted}
              />
            </View>
            {stop.travelTimeToNext ? (
              <Text style={styles.gmTransitText}>{stop.travelTimeToNext}</Text>
            ) : !routesSettled ? (
              <ActivityIndicator size="small" color={colors.muted} />
            ) : null}
            <Ionicons name="chevron-forward" size={12} color={colors.muted} style={{ opacity: 0.6 }} />
          </TouchableOpacity>
        </View>
      ) : null}

      {/* ── Edit Stop Modal ── */}
      {onEdit ? (
        <Modal visible={showEditModal} transparent animationType="slide" onRequestClose={() => setShowEditModal(false)}>
          <KeyboardAvoidingView
            style={{ flex: 1, justifyContent: 'flex-end' }}
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          >
          <View style={styles.editStopOverlay}>
            <View style={styles.editStopSheet}>
              {/* Header */}
              <View style={styles.editStopHeader}>
                <Text style={styles.editStopTitle}>{t.itinerary.editStop}</Text>
                <TouchableOpacity onPress={() => setShowEditModal(false)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                  <Ionicons name="close" size={22} color={colors.muted} />
                </TouchableOpacity>
              </View>

              <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ maxHeight: 420 }}>
                {/* Name */}
                <Text style={styles.editStopLabel}>{t.itinerary.stopName}</Text>
                <TextInput
                  style={styles.editStopInput}
                  value={editName}
                  onChangeText={setEditName}
                  placeholder={t.itinerary.stopNamePlaceholder}
                  placeholderTextColor={colors.muted}
                  returnKeyType="next"
                />

                {/* Category */}
                <Text style={styles.editStopLabel}>{t.expenses.category}</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 12 }} keyboardShouldPersistTaps="handled">
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    {Object.entries(CATEGORY_ICONS).map(([key, icon]) => {
                      const color = CATEGORY_COLORS[key] || colors.textAccent;
                      const isActive = editCat === key;
                      return (
                        <TouchableOpacity
                          key={key}
                          onPress={() => setEditCat(key)}
                          style={[styles.editCatChip, { borderColor: isActive ? color : withAlpha(colors.foreground, 0.12), backgroundColor: isActive ? `${color}20` : 'transparent' }]}
                        >
                          <Ionicons name={icon as any} size={14} color={isActive ? color : colors.muted} />
                          <Text style={[styles.editCatChipText, { color: isActive ? color : colors.muted }]}>
                            {CATEGORY_LABEL_MAP(t)[key] || t.places.categories.all}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </ScrollView>

                {/* Description */}
                <Text style={styles.editStopLabel}>{t.places.details.description}</Text>
                <TextInput
                  style={[styles.editStopInput, { height: 72, textAlignVertical: 'top' }]}
                  value={editDesc}
                  onChangeText={setEditDesc}
                  placeholder={t.places.details.description + '...'}
                  placeholderTextColor={colors.muted}
                  multiline
                  numberOfLines={3}
                />

                {/* Notes */}
                <Text style={styles.editStopLabel}>{t.itinerary.stopNotes}</Text>
                <TextInput
                  style={[styles.editStopInput, { height: 72, textAlignVertical: 'top' }]}
                  value={editNotes}
                  onChangeText={setEditNotes}
                  placeholder={t.itinerary.stopNotesPlaceholder}
                  placeholderTextColor={colors.muted}
                  multiline
                  numberOfLines={3}
                />
              </ScrollView>

              {/* Actions */}
              <View style={styles.editStopActions}>
                <TouchableOpacity
                  style={styles.editStopCancel}
                  onPress={() => setShowEditModal(false)}
                >
                  <Text style={styles.editStopCancelText}>{t.common.cancel}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.editStopSave}
                  activeOpacity={0.7}
                  onPress={() => {
                    onEdit({
                      placeName: editName.trim() || undefined,
                      placeCategory: editCat as any,
                      description: editDesc.trim() || undefined,
                    });
                    setShowEditModal(false);
                  }}
                >
                  <Ionicons name="checkmark" size={16} color={colors.textOnPrimary} />
                  <Text style={styles.editStopSaveText}>{t.common.save}</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
          </KeyboardAvoidingView>
        </Modal>
      ) : null}
    </Animated.View>
  );

  // Virtual stops (hotel) are not swipeable
  if (!stop.id || !onDelete) {
    return stopContent;
  }

  return (
    <Swipeable
      ref={swipeableRef}
      renderRightActions={renderRightActions}
      rightThreshold={40}
      overshootRight={false}
      friction={2}
    >
      {stopContent}
    </Swipeable>
  );
}

// ─── Day View ─────────────────────────────────────────────────────────────────

// Map CityTransportMode to Google Directions travel mode
function toDirectionsMode(mode?: string): 'driving' | 'walking' | 'transit' | 'bicycling' {
  if (mode === 'walk' || mode === 'walking') return 'walking';
  if (mode === 'bike' || mode === 'bicycling') return 'bicycling';
  if (mode === 'car' || mode === 'driving') return 'driving';
  // Trip's own transport mode, defaulting to public transit when unset.
  return 'transit';
}

// Map travel mode to display icon
function travelModeIcon(mode?: string): string {
  if (mode === 'walking' || mode === 'walk') return 'walk-outline';
  if (mode === 'bicycling' || mode === 'bike') return 'bicycle-outline';
  if (mode === 'car' || mode === 'driving') return 'car-outline';
  return 'bus-outline';
}

function DayView({
  day,
  dayIndex,
  tripId,
  totalDays,
  allDays,
  cityTransportMode,
  routesSettled,
  accommodations,
  startDate,
  places,
  permissions,
}: {
  day: DayItinerary | undefined;
  dayIndex: number;
  tripId: string;
  totalDays: number;
  allDays: DayItinerary[];
  cityTransportMode?: string;
  routesSettled?: boolean;
  accommodations?: Accommodation[];
  startDate: string;
  places?: Place[];
  permissions: TripPermissions;
}) {
  const t = useTranslation();
  const colors = useColors();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const preferredLanguage = useAuthStore((s) => s.preferredLanguage);
  const { removeItineraryStop, updateItineraryStop, moveItineraryStop, reorderItineraryStops, removeItineraryStopAndPlace } = useTripsStore(
    useShallow((s) => ({
      removeItineraryStop: s.removeItineraryStop,
      updateItineraryStop: s.updateItineraryStop,
      moveItineraryStop: s.moveItineraryStop,
      reorderItineraryStops: s.reorderItineraryStops,
      removeItineraryStopAndPlace: s.removeItineraryStopAndPlace,
    })),
  );
  const batchRoute = trpc.directions.batchRoute.useMutation();
  const [updatingRoutes, setUpdatingRoutes] = useState(false);
  const [stopToMove, setStopToMove] = useState<StopLike | null>(null);
  const [showMoveModal, setShowMoveModal] = useState(false);
  // 'position' = move within same day (before/after), 'day' = move to another day
  const [moveMode, setMoveMode] = useState<'position' | 'day'>('position');
  const { rawStops, hotelStop, stops } = computeDayStops(day, accommodations);

  if (stops.length === 0) {
    return (
      <View style={styles.emptyDay}>
        <Text style={styles.emptyDayText}>{t.itinerary.noStops}</Text>
      </View>
    );
  }

  const handleDeleteStop = (stop: StopLike) => {
    if (!stop.id) return;
    // Find the placeId to also remove from Places tab
    const placeId = (stop as any).placeId as string | undefined;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    Alert.alert(
      t.itinerary.deleteStop,
      `${t.itinerary.deleteStop} "${stop.placeName || stop.activity || ''}"?`,
      [
        { text: t.common.cancel, style: 'cancel' },
        {
          text: t.common.delete,
          style: 'destructive',
          onPress: () => removeItineraryStopAndPlace(tripId, dayIndex, stop.id!, placeId),
        },
      ]
    );
  };

  const handleTimeChange = async (stop: StopLike, newTime: string) => {
    if (!stop.id) return;
    await updateItineraryStop(tripId, dayIndex, stop.id, { time: newTime });
    // Keep the day chronological: re-sort stops by their (possibly just-changed) time.
    const updated = rawStops.map((s) => (s.id === stop.id ? { ...s, time: newTime } : s)) as ItineraryStop[];
    const sorted = [...updated].sort((a, b) => (a.time || '').localeCompare(b.time || ''));
    await reorderItineraryStops(tripId, dayIndex, sorted);
  };

  const handleMoveStop = async (toDayIndex: number) => {
    if (!stopToMove?.id) return;
    setShowMoveModal(false);
    await moveItineraryStop(tripId, dayIndex, toDayIndex, stopToMove.id);
    setStopToMove(null);
    // Recalculate routes for both days after a brief delay
    setTimeout(() => handleUpdateRoutes(), 300);
  };

  const handleUpdateRoutes = async () => {
    const mode = toDirectionsMode(cityTransportMode);
    // Build origin/destination pairs for every day in the itinerary, tracking
    // which day + stop each pair belongs to so results can be applied back correctly.
    const pairs: { origin: string; destination: string; mode: typeof mode }[] = [];
    const pairMeta: { dayIdx: number; stopId?: string }[] = [];

    allDays.forEach((d, dIdx) => {
      const { stops: dayStops } = computeDayStops(d, accommodations);
      const stopsWithLocation = dayStops.filter((s) => (s.lat && s.lng) || s.address);
      for (let i = 0; i < stopsWithLocation.length - 1; i++) {
        const from = stopsWithLocation[i];
        const to   = stopsWithLocation[i + 1];
        const origin      = from.lat && from.lng ? `${from.lat},${from.lng}` : (from.address || '');
        const destination = to.lat   && to.lng   ? `${to.lat},${to.lng}`     : (to.address   || '');
        if (origin && destination) {
          pairs.push({ origin, destination, mode });
          pairMeta.push({ dayIdx: dIdx, stopId: from.id });
        }
      }
    });

    if (pairs.length === 0) return;
    setUpdatingRoutes(true);
    try {
      const result = await batchRoute.mutateAsync({ pairs, language: preferredLanguage });
      result.results.forEach((r, i) => {
        const meta = pairMeta[i];
        if (!meta?.stopId) return; // virtual hotel stop as origin — nothing to persist
        if (r?.found) {
          updateItineraryStop(tripId, meta.dayIdx, meta.stopId, {
            travelTimeToNext: r.durationText,
            travelModeToNext: mode as any,
            mapsUrlToNext: r.mapsUrl,
          });
        }
      });
    } catch (e) {
      console.error('Directions error:', e);
      handlePaywallError(e);
    } finally {
      setUpdatingRoutes(false);
    }
  };

  return (
    <View>
      {/* Update routes button — AI-equivalent write action, Pro-only server-side */}
      {stops.length >= 2 && permissions.canEdit && (
        <TouchableOpacity
          onPress={handleUpdateRoutes}
          disabled={updatingRoutes}
          style={styles.updateRoutesBtn}
        >
          {updatingRoutes ? (
            <ActivityIndicator size="small" color={colors.textAccent} />
          ) : (
            <Ionicons name="navigate-outline" size={13} color={colors.textAccent} />
          )}
          <Text style={styles.updateRoutesBtnText}>
            {updatingRoutes ? t.common.loading : t.itinerary.updateRoute}
          </Text>
        </TouchableOpacity>
      )}
      {/* Day summary header */}
      {rawStops.length > 0 && (
        <View style={styles.daySummaryRow}>
          <View style={styles.daySummaryStat}>
            <Ionicons name="location-outline" size={13} color={withAlpha(colors.primary, 0.7)} />
            <Text style={styles.daySummaryStatText}>{t.itinerary.stopsCount(rawStops.length)}</Text>
          </View>
          {rawStops.some(s => s.travelTimeToNext) && (
            <View style={styles.daySummaryStat}>
              <Ionicons name="time-outline" size={13} color={withAlpha(colors.primary, 0.7)} />
              <Text style={styles.daySummaryStatText}>
                {t.itinerary.transitMinutes(rawStops.reduce((acc, s) => {
                  if (!s.travelTimeToNext) return acc;
                  const m = s.travelTimeToNext.match(/(\d+)\s*h/i);
                  const min = s.travelTimeToNext.match(/(\d+)\s*min/i);
                  return acc + (m ? parseInt(m[1]) * 60 : 0) + (min ? parseInt(min[1]) : 0);
                }, 0))}
              </Text>
            </View>
          )}
          {rawStops.some(s => (s as any).estimatedCost) && (
            <View style={styles.daySummaryStat}>
              <Ionicons name="wallet-outline" size={13} color={withAlpha(colors.accent, 0.7)} />
              <Text style={styles.daySummaryStatText}>
                ~{rawStops.reduce((acc, s) => acc + ((s as any).estimatedCost || 0), 0).toFixed(0)}
              </Text>
            </View>
          )}
        </View>
      )}

      {/* Day theme + tip — shown once at the top, above the stops */}
      {(day?.title || day?.tip || day?.tips) ? (
        <View style={styles.dayThemeBlock}>
          {day?.title ? <Text style={styles.dayThemeTitle}>{day.title}</Text> : null}
          {(day?.tip || day?.tips) ? (
            <View style={styles.dayTip}>
              <Ionicons name="bulb-outline" size={14} color={colors.accent} />
              <Text style={styles.dayTipText}>{day?.tip ?? day?.tips}</Text>
            </View>
          ) : null}
        </View>
      ) : null}

      {/* Hotel stop (virtual, not draggable) */}
      {hotelStop && (
        <StopItem
          stop={hotelStop}
          isLast={rawStops.length === 0}
          nextStop={rawStops[0] ?? null}
          cityTransportMode={cityTransportMode}
          routesSettled={routesSettled}
          destinationContext={day?.destination}
          animIndex={0}
          linkedPlace={places?.find((p) => (p.category as string) === 'hotel') ?? null}
        />
      )}

      {/* Real stops — simple list (no drag) */}
      {rawStops.map((s, idx) => {
        const i = idx + (hotelStop ? 1 : 0);
        const nextS = i < stops.length - 1 ? stops[i + 1] : null;
        const linked = s.placeId ? (places?.find((p) => p.id === s.placeId) ?? null) : null;
        return (
          <StopItem
            key={s.id || `stop-${idx}`}
            stop={s}
            isLast={idx === rawStops.length - 1}
            nextStop={nextS}
            destinationContext={day?.destination}
            cityTransportMode={cityTransportMode}
            routesSettled={routesSettled}
            onDelete={s.id && permissions.canEdit ? () => handleDeleteStop(s) : undefined}
            onTimeChange={s.id && permissions.canEdit ? (t) => handleTimeChange(s, t) : undefined}
            onMove={s.id && permissions.canEdit ? () => { setStopToMove(s); setMoveMode('position'); setShowMoveModal(true); } : undefined}
            onEdit={s.id && permissions.canEdit ? (updates) => updateItineraryStop(tripId, dayIndex, s.id!, updates) : undefined}
            animIndex={hotelStop ? idx + 1 : idx}
            linkedPlace={linked}
          />
        );
      })}

      {/* Move stop modal — position (before/after) or change day */}
      <Modal visible={showMoveModal} transparent animationType="fade" onRequestClose={() => { setShowMoveModal(false); setStopToMove(null); }}>
        <View style={styles.paceModalOverlay}>
          <View style={styles.paceModalCard}>
            {/* Header */}
            <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 4 }}>
              <Text style={[styles.paceModalTitle, { flex: 1 }]}>{t.itinerary.moveStopTitle}</Text>
              <TouchableOpacity onPress={() => { setShowMoveModal(false); setStopToMove(null); }} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <Ionicons name="close" size={22} color={colors.muted} />
              </TouchableOpacity>
            </View>
            <Text style={styles.paceModalSubtitle}>
              {stopToMove ? `"${stopToMove.placeName || stopToMove.activity || t.itinerary.stopFallbackName}"` : ''}
            </Text>

            {/* Mode tabs */}
            <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12, marginTop: 4 }}>
              <TouchableOpacity
                onPress={() => setMoveMode('position')}
                style={[styles.paceModalBtn, { flex: 1, backgroundColor: moveMode === 'position' ? withAlpha(colors.primary, 0.15) : withAlpha(colors.foreground, 0.06), borderWidth: 1, borderColor: moveMode === 'position' ? colors.primary : 'transparent' }]}
              >
                <Ionicons name="swap-vertical-outline" size={14} color={moveMode === 'position' ? colors.textAccent : colors.muted} />
                <Text style={{ color: moveMode === 'position' ? colors.textAccent : colors.muted, fontWeight: '600', fontSize: 13 }}>{t.itinerary.position}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => setMoveMode('day')}
                style={[styles.paceModalBtn, { flex: 1, backgroundColor: moveMode === 'day' ? withAlpha(colors.primary, 0.15) : withAlpha(colors.foreground, 0.06), borderWidth: 1, borderColor: moveMode === 'day' ? colors.primary : 'transparent' }]}
              >
                <Ionicons name="calendar-outline" size={14} color={moveMode === 'day' ? colors.textAccent : colors.muted} />
                <Text style={{ color: moveMode === 'day' ? colors.textAccent : colors.muted, fontWeight: '600', fontSize: 13 }}>{t.itinerary.otherDay}</Text>
              </TouchableOpacity>
            </View>

            {moveMode === 'position' ? (
              // Position options: move before/after within the same day
              <View style={{ gap: 8 }}>
                {(() => {
                  const idx = rawStops.findIndex((s) => s.id === stopToMove?.id);
                  const canUp   = idx > 0;
                  const canDown = idx < rawStops.length - 1;
                  return (
                    <>
                      <TouchableOpacity
                        onPress={() => {
                          if (!stopToMove?.id || !canUp) return;
                          const newOrder = [...rawStops] as ItineraryStop[];
                          const [item] = newOrder.splice(idx, 1);
                          newOrder.splice(idx - 1, 0, item);
                          reorderItineraryStops(tripId, dayIndex, newOrder);
                          setTimeout(() => handleUpdateRoutes(), 300);
                          setShowMoveModal(false);
                          setStopToMove(null);
                        }}
                        style={[styles.paceModalOption, { opacity: canUp ? 1 : 0.35 }]}
                        disabled={!canUp}
                      >
                        <Ionicons name="arrow-up-outline" size={18} color={colors.textAccent} />
                        <View style={{ flex: 1 }}>
                          <Text style={styles.paceModalOptionLabel}>{t.itinerary.moveBefore}</Text>
                          {canUp && rawStops[idx - 1] && (
                            <Text style={styles.paceModalOptionDesc}>{t.itinerary.beforeOf(rawStops[idx - 1].placeName || rawStops[idx - 1].activity || '')}</Text>
                          )}
                        </View>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => {
                          if (!stopToMove?.id || !canDown) return;
                          const newOrder = [...rawStops] as ItineraryStop[];
                          const [item] = newOrder.splice(idx, 1);
                          newOrder.splice(idx + 1, 0, item);
                          reorderItineraryStops(tripId, dayIndex, newOrder);
                          setTimeout(() => handleUpdateRoutes(), 300);
                          setShowMoveModal(false);
                          setStopToMove(null);
                        }}
                        style={[styles.paceModalOption, { opacity: canDown ? 1 : 0.35 }]}
                        disabled={!canDown}
                      >
                        <Ionicons name="arrow-down-outline" size={18} color={colors.textAccent} />
                        <View style={{ flex: 1 }}>
                          <Text style={styles.paceModalOptionLabel}>{t.itinerary.moveAfter}</Text>
                          {canDown && rawStops[idx + 1] && (
                            <Text style={styles.paceModalOptionDesc}>{t.itinerary.afterOf(rawStops[idx + 1].placeName || rawStops[idx + 1].activity || '')}</Text>
                          )}
                        </View>
                      </TouchableOpacity>
                    </>
                  );
                })()}
              </View>
            ) : (
              // Day options: move to another day
              <ScrollView style={{ maxHeight: 240 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
                {Array.from({ length: totalDays }, (_, i) => {
                  if (i === dayIndex) return null;
                  const base = new Date(startDate);
                  base.setDate(base.getDate() + i);
                  const dateLocale = toDateLocale(preferredLanguage);
                  const weekday = new Intl.DateTimeFormat(dateLocale, { weekday: 'short' }).format(base);
                  const month = new Intl.DateTimeFormat(dateLocale, { month: 'short' }).format(base);
                  const label = `${t.itinerary.day} ${i + 1} — ${weekday}, ${base.getDate()} ${month}`;
                  return (
                    <TouchableOpacity
                      key={i}
                      onPress={() => handleMoveStop(i)}
                      style={[styles.paceModalOption, { marginBottom: 8 }]}
                    >
                      <Ionicons name="calendar-outline" size={16} color={colors.textAccent} />
                      <Text style={[styles.paceModalOptionLabel, { flex: 1 }]}>{label}</Text>
                      <Ionicons name="chevron-forward" size={16} color={colors.muted} />
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}

// ─── Main Component ───────────────────────────────────────────────────────────

interface ItineraryBlockProps {
  trip: Trip;
  onGoToPlaces: () => void;
  cityTransportMode?: string;
  permissions: TripPermissions;
}

// ─── Unscheduled Place Row ──────────────────────────────────────────────────────

function UnscheduledPlaceRow({ place, onAdd, onRemove, canEdit }: { place: Place; onAdd: () => void; onRemove: () => void; canEdit: boolean }) {
  const t = useTranslation();
  const colors = useColors();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const cat = place.category || 'other';
  const catIcon = CATEGORY_ICONS[cat] || 'location-outline';
  const catColor = CATEGORY_COLORS[cat] || colors.textAccent;
  const catLabels: Record<string, string> = {
    attraction: t.places.categorySingular.attraction,
    restaurant: t.places.categorySingular.restaurant,
    cafe: t.places.categorySingular.cafe,
    museum: t.places.categorySingular.museum,
    park: t.places.categorySingular.park,
    beach: t.places.categorySingular.beach,
    market: t.places.categorySingular.market,
    neighborhood: t.places.categorySingular.neighborhood,
    hidden_gem: t.places.categorySingular.hiddenGem,
    hotel: t.places.categorySingular.hotel,
    other: t.places.categorySingular.other,
  };
  return (
    <View style={styles.unscheduledRow}>
      <View style={[styles.unscheduledIcon, { backgroundColor: `${catColor}22` }]}>
        <Ionicons name={catIcon as any} size={15} color={catColor} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={styles.unscheduledName} numberOfLines={1}>{place.name}</Text>
        <Text style={styles.unscheduledCat}>{catLabels[cat] || cat}</Text>
      </View>
      {canEdit && (
        <>
          <TouchableOpacity onPress={onAdd} style={styles.unscheduledAddBtn}>
            <Ionicons name="add" size={18} color={colors.textAccent} />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={onRemove}
            style={styles.unscheduledAddBtn}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Ionicons name="trash-outline" size={16} color={colors.muted} />
          </TouchableOpacity>
        </>
      )}
    </View>
  );
}

// ─── Travel style options for profile questions ───────────────────────────────
function getTravelStyles(t: Translations) {
  return [
    { id: 'cultura', label: t.itinerary.travelStyleOptions.cultura, icon: 'library-outline' },
    { id: 'gastronomia', label: t.itinerary.travelStyleOptions.gastronomia, icon: 'restaurant-outline' },
    { id: 'natureza', label: t.itinerary.travelStyleOptions.natureza, icon: 'leaf-outline' },
    { id: 'aventura', label: t.itinerary.travelStyleOptions.aventura, icon: 'bicycle-outline' },
    { id: 'compras', label: t.itinerary.travelStyleOptions.compras, icon: 'bag-outline' },
    { id: 'relaxamento', label: t.itinerary.travelStyleOptions.relaxamento, icon: 'sunny-outline' },
    { id: 'vida_noturna', label: t.itinerary.travelStyleOptions.vida_noturna, icon: 'moon-outline' },
    { id: 'arte', label: t.itinerary.travelStyleOptions.arte, icon: 'color-palette-outline' },
  ];
}

function getAttractionsBudgetOptions(t: Translations) {
  return [
    { id: 'econômico', label: t.itinerary.budgetLabels['econômico'], desc: t.itinerary.attractionsBudgetDesc['econômico'], icon: 'wallet-outline' },
    { id: 'moderado', label: t.itinerary.budgetLabels.moderado, desc: t.itinerary.attractionsBudgetDesc.moderado, icon: 'card-outline' },
    { id: 'luxo', label: t.itinerary.budgetLabels.luxo, desc: t.itinerary.attractionsBudgetDesc.luxo, icon: 'diamond-outline' },
  ];
}

function getRestaurantsBudgetOptions(t: Translations) {
  return [
    { id: 'econômico', label: t.itinerary.budgetLabels['econômico'], desc: t.itinerary.restaurantsBudgetDesc['econômico'], icon: 'wallet-outline' },
    { id: 'moderado', label: t.itinerary.budgetLabels.moderado, desc: t.itinerary.restaurantsBudgetDesc.moderado, icon: 'card-outline' },
    { id: 'luxo', label: t.itinerary.budgetLabels.luxo, desc: t.itinerary.restaurantsBudgetDesc.luxo, icon: 'diamond-outline' },
  ];
}

function getProfileOptions(t: Translations) {
  return [
    { id: 'casal', label: t.itinerary.travelProfileOptions.casal, icon: 'heart-outline' },
    { id: 'família', label: t.itinerary.travelProfileOptions['família'], icon: 'people-outline' },
    { id: 'solo', label: t.itinerary.travelProfileOptions.solo, icon: 'person-outline' },
    { id: 'amigos', label: t.itinerary.travelProfileOptions.amigos, icon: 'happy-outline' },
    { id: 'negócios', label: t.itinerary.travelProfileOptions['negócios'], icon: 'briefcase-outline' },
  ];
}

export function ItineraryBlock({ trip, onGoToPlaces, cityTransportMode, permissions }: ItineraryBlockProps) {
  const t = useTranslation();
  const colors = useColors();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const TRAVEL_STYLES = useMemo(() => getTravelStyles(t), [t]);
  const ATTRACTIONS_BUDGET_OPTIONS = useMemo(() => getAttractionsBudgetOptions(t), [t]);
  const RESTAURANTS_BUDGET_OPTIONS = useMemo(() => getRestaurantsBudgetOptions(t), [t]);
  const PROFILE_OPTIONS = useMemo(() => getProfileOptions(t), [t]);
  const PACE_OPTIONS = useMemo(() => getPaceOptions(t), [t]);
  const { setItinerary, addItineraryStop, setPlaces, removePlace, upsertPlace, addAccommodation, updateTrip, updateItineraryStop, updatePlace, dedupePlaces } = useTripsStore(
    useShallow((s) => ({
      setItinerary: s.setItinerary,
      addItineraryStop: s.addItineraryStop,
      setPlaces: s.setPlaces,
      removePlace: s.removePlace,
      upsertPlace: s.upsertPlace,
      addAccommodation: s.addAccommodation,
      updateTrip: s.updateTrip,
      updateItineraryStop: s.updateItineraryStop,
      updatePlace: s.updatePlace,
      dedupePlaces: s.dedupePlaces,
    })),
  );
  const [selectedDay, setSelectedDay] = useState(0);
  const [pace, setPace] = useState<TravelPace>('moderado');
  const [generating, setGenerating] = useState(false);

  // Lazily backfill photo/address (same Google Places pipeline the
  // recommendations tab uses) for this trip's saved places — this is what
  // gives itinerary stops added by the AI generator a photo, since they're
  // deliberately saved without one (see ai.generateFromScratch).
  usePlacePhotoBackfill(trip.id, trip.places);

  // Opportunistically clean up any places that already ended up duplicated
  // under the same Google place_id (e.g. from a past regeneration) — a
  // pure local merge, no network cost, and a no-op when there's nothing to
  // merge, so it's safe to run on every mount.
  useEffect(() => {
    dedupePlaces(trip.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trip.id]);

  // Three-mode creation modal
  const [showCreateModal, setShowCreateModal] = useState(false);
  // Profile questions modal (for AI from scratch)
  const [showProfileModal, setShowProfileModal] = useState(false);
  // Manual mode: show inline place picker
  const [showManualPicker, setShowManualPicker] = useState(false);
  // Manual mode: selected day for each place (placeId -> dayIndex)
  const [manualPickerDays, setManualPickerDays] = useState<Record<string, number>>({});
  // Unscheduled panel: place awaiting day confirmation via the day-picker modal
  const [dayPickPlace, setDayPickPlace] = useState<Place | null>(null);
  const [dayPickIndex, setDayPickIndex] = useState(0);
  // Unscheduled panel: collapsed by default when there are many places
  const [unscheduledExpanded, setUnscheduledExpanded] = useState(false);
  // Profile state — initialized from trip.draftItineraryProfile when present
  // (see the autosave effect below) so in-progress answers survive the user
  // navigating away to the Lugares tab and back: that navigation unmounts
  // this component (app/trip/[id].tsx renders tabs via `{activeTab === 'x' && <...>}`,
  // not a persistent tab navigator), which previously reset every field below
  // to its bare default since they were local-only useState.
  const draft = trip.draftItineraryProfile;
  const [profileTravelStyles, setProfileTravelStyles] = useState<string[]>(draft?.travelStyles ?? []);
  const [profileAttractionsBudget, setProfileAttractionsBudget] = useState<'econômico' | 'moderado' | 'luxo'>(draft?.attractionsBudget ?? 'moderado');
  const [profileRestaurantsBudget, setProfileRestaurantsBudget] = useState<'econômico' | 'moderado' | 'luxo'>(draft?.restaurantsBudget ?? 'moderado');
  const [profileTravelProfile, setProfileTravelProfile] = useState<'casal' | 'família' | 'solo' | 'amigos' | 'negócios'>(draft?.travelProfile ?? 'casal');
  const [profileInterests, setProfileInterests] = useState(draft?.interests ?? '');
  const [profileWakeUp, setProfileWakeUp] = useState(draft?.wakeUpTime ?? '08:00');
  const [profileBedtime, setProfileBedtime] = useState(draft?.bedtime ?? '23:00');
  const [profileArrivalTime, setProfileArrivalTime] = useState(draft?.arrivalTime ?? '15:00');
  const [profileDepartureTime, setProfileDepartureTime] = useState(draft?.departureTime ?? '15:00');
  const [profileTripPurpose, setProfileTripPurpose] = useState(draft?.tripPurpose ?? '');
  const [profileConsiderSelectedPlaces, setProfileConsiderSelectedPlaces] = useState(draft?.considerSelectedPlaces ?? true);
  // Accommodation step: only shown when the trip has none saved yet.
  const [profileHotelPlace, setProfileHotelPlace] = useState<PlaceResult | null>(
    draft?.hotelPlaceId ? { placeId: draft.hotelPlaceId, name: draft.hotelName, fullDescription: draft.hotelName, country: '' } : null
  );
  const [profileHotelName, setProfileHotelName] = useState(draft?.hotelName ?? '');
  const [profileHotelAddress, setProfileHotelAddress] = useState(draft?.hotelAddress ?? '');
  const [profileHotelPlaceId, setProfileHotelPlaceId] = useState(draft?.hotelPlaceId ?? '');
  const [profileSkipAccommodation, setProfileSkipAccommodation] = useState(draft?.skipAccommodation ?? false);

  // Autosaves the in-progress questionnaire onto the trip itself (debounced)
  // so it survives this component unmounting/remounting on tab switches.
  // Skips the very first render (nothing actually changed yet — just loaded).
  const draftSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const skippedFirstDraftSave = useRef(false);
  useEffect(() => {
    if (!skippedFirstDraftSave.current) {
      skippedFirstDraftSave.current = true;
      return;
    }
    if (draftSaveTimer.current) clearTimeout(draftSaveTimer.current);
    draftSaveTimer.current = setTimeout(() => {
      updateTrip(trip.id, {
        draftItineraryProfile: {
          travelStyles: profileTravelStyles,
          attractionsBudget: profileAttractionsBudget,
          restaurantsBudget: profileRestaurantsBudget,
          travelProfile: profileTravelProfile,
          interests: profileInterests,
          wakeUpTime: profileWakeUp,
          bedtime: profileBedtime,
          arrivalTime: profileArrivalTime,
          departureTime: profileDepartureTime,
          tripPurpose: profileTripPurpose,
          considerSelectedPlaces: profileConsiderSelectedPlaces,
          hotelName: profileHotelName,
          hotelAddress: profileHotelAddress,
          hotelPlaceId: profileHotelPlaceId,
          skipAccommodation: profileSkipAccommodation,
        },
      });
    }, 400);
    return () => { if (draftSaveTimer.current) clearTimeout(draftSaveTimer.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    profileTravelStyles, profileAttractionsBudget, profileRestaurantsBudget, profileTravelProfile,
    profileInterests, profileWakeUp, profileBedtime, profileArrivalTime, profileDepartureTime,
    profileTripPurpose, profileConsiderSelectedPlaces, profileHotelName, profileHotelAddress,
    profileHotelPlaceId, profileSkipAccommodation,
  ]);

  const generateFromScratch = trpc.ai.generateFromScratch.useMutation();
  // On-demand place resolution (AI-first itinerary architecture): generation
  // itself never calls Google Places for the model's own proposed stops, so
  // this batch call fills in real lat/lng/address/googlePlaceId afterward,
  // in the background, without delaying the itinerary's initial display.
  const resolveItineraryStops = trpc.ai.resolveItineraryStops.useMutation();
  // Same batch-route integration "Atualizar rotas" already uses (see
  // DayView.handleUpdateRoutes) — reused here to fill in travel durations
  // automatically in the background right after generation.
  const batchRouteMutation = trpc.directions.batchRoute.useMutation();
  const preferredLanguage = useAuthStore((s) => s.preferredLanguage);
  const profileHotelDetailsQuery = trpc.places.details.useQuery(
    { placeId: profileHotelPlaceId, language: preferredLanguage },
    { enabled: profileHotelPlaceId.length > 0, staleTime: 1000 * 60 * 60 * 24 }
  );
  useEffect(() => {
    if (profileHotelDetailsQuery.data?.address) {
      setProfileHotelAddress(profileHotelDetailsQuery.data.address);
    }
  }, [profileHotelDetailsQuery.data]);

  // ── Weather forecast ────────────────────────────────────────────────────────
  const destLat = trip.destinations?.[0]?.lat;
  const destLng = trip.destinations?.[0]?.lng;
  const weatherQuery = trpc.weather.forecast.useQuery(
    { lat: destLat ?? 0, lon: destLng ?? 0, days: Math.min(trip.totalDays || 1, 5), language: preferredLanguage },
    { enabled: !!(destLat && destLng), staleTime: 1000 * 60 * 30 }
  );

  const hasItinerary = trip.itinerary && trip.itinerary.length > 0;
  const totalDays = trip.totalDays || 1;

  // Merge real itinerary days with empty placeholders
  const displayDays: (DayItinerary | undefined)[] = Array.from({ length: totalDays }, (_, i) => {
    return trip.itinerary?.[i] ?? undefined;
  });

  // Compute unscheduled places: places saved in the trip but not yet in any itinerary stop
  const scheduledPlaceIds = useMemo(() => {
    const ids = new Set<string>();
    for (const day of trip.itinerary || []) {
      for (const stop of (day as any).stops || []) {
        if (stop.placeId) ids.add(stop.placeId);
      }
    }
    return ids;
  }, [trip.itinerary]);

  const unscheduledPlaces = useMemo(
    () => trip.places.filter((p) => !scheduledPlaceIds.has(p.id)),
    [trip.places, scheduledPlaceIds]
  );

  // ── Background place resolution bookkeeping ───────────────────────────────
  // isMountedRef: this component unmounts on tab switches (see the draft-
  // autosave comment above) — guards against applying a resolution result
  // after that happens.
  // generationTokenRef: bumped on every successful generation; a resolution
  // response is only applied if it still matches the generation it was
  // requested for, so an older, slower-to-resolve batch can never overwrite
  // stops from a newer generation with stale data.
  // resolvingTokensRef: tokens currently being resolved — guards against
  // firing the exact same batch twice (e.g. a future caller accidentally
  // invoking this twice for one generation) WITHOUT blocking a genuinely
  // newer generation's own resolution, which must always be allowed to run
  // even if an older one is still in flight.
  const isMountedRef = useRef(true);
  const generationTokenRef = useRef(0);
  const resolvingTokensRef = useRef<Set<number>>(new Set());
  // Same dedupe convention, separate set: route enrichment runs independently
  // of place resolution (it doesn't need lat/lng — see resolveRoutesInBackground)
  // and must not be blocked by, or block, that other background pass.
  const resolvingRouteTokensRef = useRef<Set<number>>(new Set());
  // routesSettled: false while a route-enrichment pass is in flight, true once
  // it finishes (success, failure, or the 10s safety timeout below) — lets the
  // transit pill stop spinning and fall back to icon-only instead of spinning
  // forever when the API/paywall silently returns nothing for a leg.
  const [routesSettled, setRoutesSettled] = useState(true);
  const routesSettledTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      isMountedRef.current = false;
      if (routesSettledTimeoutRef.current) clearTimeout(routesSettledTimeoutRef.current);
    };
  }, []);

  /**
   * Fire-and-forget: resolves every just-generated stop that has no real
   * lat/lng yet against Google Places, then gap-fills the result onto the
   * stop AND its linked Place record — never overwriting a value that's
   * already there (same philosophy as upsertPlace's own gap-fill, and never
   * applied to a stop a user may have edited/removed in the meantime, since
   * both the stop and its current lat/lng are re-checked against the LIVE
   * store state at apply time, not the snapshot taken when this started).
   * Never throws into its caller — a failure here must never surface as an
   * itinerary-generation error, since the itinerary is already saved and
   * showing by the time this runs.
   */
  const resolveNewStopsInBackground = useCallback(async (generationToken: number, days: DayItinerary[]) => {
    if (resolvingTokensRef.current.has(generationToken)) return; // this exact batch is already in flight
    type Target = { dayIndex: number; stopId: string; placeNameLower: string };
    const targets: Target[] = [];
    const uniqueNamesLower = new Map<string, string>(); // lowercased -> original-case name to send
    days.forEach((day, dayIndex) => {
      for (const stop of day.stops || []) {
        if (!stop.id || !stop.placeName) continue;
        if (stop.lat != null && stop.lng != null) continue; // already resolved (e.g. a selected/must-see place)
        const lower = stop.placeName.toLowerCase();
        targets.push({ dayIndex, stopId: stop.id, placeNameLower: lower });
        if (!uniqueNamesLower.has(lower)) uniqueNamesLower.set(lower, stop.placeName);
      }
    });
    if (uniqueNamesLower.size === 0) return;

    resolvingTokensRef.current.add(generationToken);
    try {
      // The endpoint caps a single batch at 50 places — chunk defensively
      // even though a normal trip (up to ~40 unique stops at "intenso"
      // pace) stays under that on its own.
      const allNames = Array.from(uniqueNamesLower.values());
      const resolvedByNameLower = new Map<string, { googlePlaceId?: string; lat?: number; lng?: number; address?: string }>();
      for (let i = 0; i < allNames.length; i += 50) {
        const chunk = allNames.slice(i, i + 50);
        try {
          const response = await resolveItineraryStops.mutateAsync({
            tripId: trip.id,
            places: chunk.map((name) => ({ placeName: name, lat: destLat, lng: destLng })),
            language: preferredLanguage,
          });
          for (const p of response.places) {
            if (p.resolved) resolvedByNameLower.set(p.placeName.toLowerCase(), { googlePlaceId: p.googlePlaceId, lat: p.lat, lng: p.lng, address: p.address });
          }
        } catch (chunkErr) {
          // Partial failure isolation: one batch failing never blocks the
          // others, and never fabricates data for the names it couldn't
          // resolve — they just stay unresolved, same as if this call never
          // ran at all.
          console.error('[itinerary] resolveItineraryStops batch failed:', chunkErr);
          handlePaywallError(chunkErr);
        }
      }
      if (resolvedByNameLower.size === 0) return;

      // Stale-response guard: a newer generation (or this component having
      // unmounted) means these results are no longer relevant to apply.
      if (!isMountedRef.current || generationTokenRef.current !== generationToken) return;

      const liveTrip = useTripsStore.getState().trips.find((tr) => tr.id === trip.id);
      if (!liveTrip) return;

      for (const target of targets) {
        const resolved = resolvedByNameLower.get(target.placeNameLower);
        if (!resolved) continue;
        const liveDay = liveTrip.itinerary[target.dayIndex];
        const liveStop = liveDay?.stops.find((s) => s.id === target.stopId);
        if (!liveStop) continue; // stop no longer exists (deleted, or the itinerary was regenerated again)
        if (liveStop.lat != null && liveStop.lng != null) continue; // already has coordinates — never overwrite

        const stopUpdates: Partial<ItineraryStop> = {};
        if (resolved.lat != null && resolved.lng != null) {
          stopUpdates.lat = resolved.lat;
          stopUpdates.lng = resolved.lng;
        }
        if (liveStop.address == null && resolved.address != null) stopUpdates.address = resolved.address;
        if (liveStop.googlePlaceId == null && resolved.googlePlaceId != null) stopUpdates.googlePlaceId = resolved.googlePlaceId;
        if (Object.keys(stopUpdates).length > 0) {
          await updateItineraryStop(trip.id, target.dayIndex, target.stopId, stopUpdates);
        }

        // Gap-fill the linked Place record too, so the Lugares tab and any
        // other place-detail view also picks up the resolved location.
        if (liveStop.placeId) {
          const livePlace = liveTrip.places.find((p) => p.id === liveStop.placeId);
          if (livePlace) {
            const placeUpdates: Partial<Place> = {};
            if (livePlace.lat == null && resolved.lat != null) placeUpdates.lat = resolved.lat;
            if (livePlace.lng == null && resolved.lng != null) placeUpdates.lng = resolved.lng;
            if (livePlace.address == null && resolved.address != null) placeUpdates.address = resolved.address;
            if (livePlace.placeId == null && resolved.googlePlaceId != null) placeUpdates.placeId = resolved.googlePlaceId;
            if (Object.keys(placeUpdates).length > 0) {
              await updatePlace(trip.id, livePlace.id, placeUpdates);
            }
          }
        }
      }

      // Newly-resolved googlePlaceIds can now reveal that a stop upserted
      // earlier (before it had one) refers to the same real place as
      // another record (e.g. one already added from recommendations) —
      // merge those before they linger as visible duplicates.
      await dedupePlaces(trip.id);
    } catch (err) {
      // Belt-and-suspenders: this function must never throw into a
      // fire-and-forget caller.
      console.error('[itinerary] resolveNewStopsInBackground failed:', err);
    } finally {
      resolvingTokensRef.current.delete(generationToken);
    }
  }, [resolveItineraryStops, destLat, destLng, preferredLanguage, trip.id, updateItineraryStop, updatePlace, dedupePlaces]);

  /**
   * Fire-and-forget: computes travel time + a Google Maps directions link
   * for every consecutive stop pair within each day, using the same
   * directions.batchRoute integration "Atualizar rotas" already uses (see
   * DayView.handleUpdateRoutes). Runs right after generation, in parallel
   * with resolveNewStopsInBackground — it does NOT wait for that pass,
   * since a stop with no lat/lng/address yet can still be located by name
   * + destination city (locatorFor), the same fallback the Maps links use.
   * Never overwrites a leg already resolved for the current travel mode,
   * and never throws into its fire-and-forget caller — a failed batch just
   * leaves those legs unresolved, same as if "Atualizar rotas" were never
   * tapped.
   */
  const resolveRoutesInBackground = useCallback(async (generationToken: number, days: DayItinerary[]) => {
    if (resolvingRouteTokensRef.current.has(generationToken)) return;
    const mode = toDirectionsMode(cityTransportMode || trip.cityTransportMode);
    const legs = buildConsecutiveLegs(days, mode);
    if (legs.length === 0) { setRoutesSettled(true); return; }

    resolvingRouteTokensRef.current.add(generationToken);
    setRoutesSettled(false);
    if (routesSettledTimeoutRef.current) clearTimeout(routesSettledTimeoutRef.current);
    // Safety net: never let the transit pill spin forever — after 10s, treat
    // whatever's still unresolved as failed (icon-only, still tappable).
    routesSettledTimeoutRef.current = setTimeout(() => {
      if (isMountedRef.current) setRoutesSettled(true);
    }, 10000);
    const startedAt = Date.now();
    let resolvedCount = 0;
    let errorCount = 0;
    try {
      // directions.batchRoute caps a single call at 20 pairs — chunk and
      // run a few chunks at a time rather than one unbounded Promise.all.
      const chunks = chunkLegs(legs, 20);
      const CONCURRENCY = 3;
      let nextChunkIdx = 0;
      const worker = async () => {
        while (nextChunkIdx < chunks.length) {
          const chunk = chunks[nextChunkIdx++];
          try {
            const result = await batchRouteMutation.mutateAsync({
              pairs: chunk.map((leg) => ({ origin: leg.origin, destination: leg.destination, mode: leg.mode })),
              language: preferredLanguage,
            });
            if (!isMountedRef.current || generationTokenRef.current !== generationToken) return;
            result.results.forEach((r, i) => {
              const leg = chunk[i];
              if (r?.found) {
                resolvedCount++;
                updateItineraryStop(trip.id, leg.dayIdx, leg.stopId, {
                  travelTimeToNext: r.durationText,
                  travelModeToNext: mode as any,
                  mapsUrlToNext: r.mapsUrl,
                });
              }
            });
          } catch (chunkErr) {
            errorCount++;
            console.error('[itinerary] route enrichment batch failed:', chunkErr);
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, chunks.length) }, worker));
    } finally {
      resolvingRouteTokensRef.current.delete(generationToken);
      if (routesSettledTimeoutRef.current) {
        clearTimeout(routesSettledTimeoutRef.current);
        routesSettledTimeoutRef.current = null;
      }
      if (isMountedRef.current) setRoutesSettled(true);
      // Lightweight telemetry for route enrichment, separate from
      // itinerary-generation latency.
      console.info(`[itinerary] route enrichment: ${resolvedCount}/${legs.length} legs resolved in ${Date.now() - startedAt}ms (${errorCount} batch errors)`);
    }
  }, [batchRouteMutation, cityTransportMode, trip.cityTransportMode, trip.id, preferredLanguage, updateItineraryStop]);

  // Also retry route enrichment when an already-generated itinerary is
  // simply opened (not just right after a fresh generation) — otherwise a
  // leg that failed to resolve in a past session (API hiccup, paywall, …)
  // would stay stuck forever with nothing left to ever retry it.
  // buildConsecutiveLegs skips legs already resolved for the current mode,
  // so this is a cheap no-op once everything's filled in.
  useEffect(() => {
    if (hasItinerary && trip.itinerary) {
      resolveRoutesInBackground(generationTokenRef.current, trip.itinerary);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trip.id, hasItinerary]);

  const handleGenerateFromScratch = async () => {
    setShowProfileModal(false);
    setGenerating(true);
    try {
      // If the trip has no accommodation yet and the user filled one in during
      // the profile questionnaire, save it as the trip's real accommodation
      // (same shape as accommodation-block.tsx) so it also shows up normally
      // in the Acomodação tab afterward.
      let primaryAccommodation = trip.accommodations?.[0];
      if (!primaryAccommodation && !profileSkipAccommodation && profileHotelName.trim().length > 0) {
        const destId = trip.destinations[0]?.id || '';
        const checkIn = new Date(trip.startDate);
        const checkOut = new Date(trip.startDate);
        checkOut.setDate(checkOut.getDate() + Math.max(1, totalDays - 1));
        const newAccommodation: Accommodation = {
          id: generateId(),
          destinationId: destId,
          name: profileHotelName.trim(),
          type: 'hotel',
          address: profileHotelAddress.trim() || undefined,
          checkIn: checkIn.toISOString(),
          checkOut: checkOut.toISOString(),
        };
        await addAccommodation(trip.id, newAccommodation);
        primaryAccommodation = newAccommodation;
      }
      const result = await generateFromScratch.mutateAsync({
        tripId: trip.id,
        startDate: trip.startDate,
        totalDays,
        destinations: trip.destinations.map((d) => ({ name: d.name, country: d.country, days: d.days, lat: d.lat, lng: d.lng })),
        accommodation: primaryAccommodation ? {
          name: primaryAccommodation.name,
          address: primaryAccommodation.address,
        } : undefined,
        cityTransportMode: cityTransportMode || trip.cityTransportMode,
        selectedPlaces: (profileConsiderSelectedPlaces && trip.places.length > 0)
          ? trip.places.map((p) => ({
              name: p.name,
              category: p.category,
              destinationName: trip.destinations.find((d) => d.id === p.destinationId)?.name || '',
              hours: p.hours,
              address: p.address,
              lat: p.lat,
              lng: p.lng,
            }))
          : undefined,
        profile: {
          travelStyle: profileTravelStyles.length > 0 ? profileTravelStyles : ['cultura', 'gastronomia'],
          pace,
          travelProfile: profileTravelProfile,
          interests: profileInterests || undefined,
          wakeUpTime: profileWakeUp,
          attractionsBudget: profileAttractionsBudget,
          restaurantsBudget: profileRestaurantsBudget,
          bedtime: profileBedtime,
          arrivalTime: profileArrivalTime,
          departureTime: profileDepartureTime,
          tripPurpose: profileTripPurpose || undefined,
        },
        language: preferredLanguage,
      });
      if (result?.days && result.days.length > 0) {
        // suggestedPlaces only carries enrichment data (photo/address/hours) —
        // it's keyed by googlePlaceId (or lowercased name as fallback) so it
        // can be looked up per stop below.
        const suggestedByKey = new Map<string, any>();
        for (const sp of result.suggestedPlaces || []) {
          suggestedByKey.set(sp.googlePlaceId || sp.name.toLowerCase(), sp);
        }
        // Upsert every stop into trip.places — Google's place_id is the
        // identity key, so a stop referring to an already-selected place
        // reuses its existing record instead of creating a duplicate.
        const patchedDays = await Promise.all(result.days.map(async (day: any) => ({
          ...day,
          stops: await Promise.all((day.stops || []).map(async (stop: any) => {
            const sp = suggestedByKey.get(stop.googlePlaceId || (stop.placeName || '').toLowerCase());
            const destId = trip.destinations.find(
              (d) => d.name.toLowerCase() === (sp?.destinationName || day.destination || '').toLowerCase()
            )?.id || trip.destinations[0]?.id || '';
            const localPlaceId = await upsertPlace(trip.id, {
              name: stop.placeName || sp?.name || 'Lugar',
              category: (stop.placeCategory || sp?.category || 'attraction') as Place['category'],
              destinationId: destId,
              googlePlaceId: stop.googlePlaceId,
              address: stop.address || sp?.address,
              hours: stop.hours || sp?.hours,
              description: stop.description || sp?.description,
              lat: stop.lat ?? sp?.lat,
              lng: stop.lng ?? sp?.lng,
              imageUrl: sp?.imageUrl,
              addedByAI: true,
            });
            // Every stop needs a stable id — the backend's minimal stop
            // schema never includes one (see server/itinerary/schema.ts),
            // and a stable id is what lets the background place-resolution
            // pass below (and "Update Routes"/edit/delete) safely target
            // this exact stop later without relying on array position.
            return { ...stop, id: stop.id || generateId(), placeId: localPlaceId };
          })),
        })));
        await setItinerary(trip.id, patchedDays);
        // Name/places/descriptions were (re)generated in the user's current
        // language, so the trip's content language now matches it.
        // Itinerary generated successfully from this questionnaire — the
        // autosaved in-progress draft (see the autosave effect above) has
        // served its purpose and should not resurface on a future "gerar
        // outro roteiro" pass.
        await updateTrip(trip.id, { contentLanguage: preferredLanguage, draftItineraryProfile: null });
        setSelectedDay(0);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);

        // Deliberately NOT awaited: the itinerary is already saved and on
        // screen above this line — real coordinates/addresses are resolved
        // in the background (AI-first architecture) and must never delay
        // showing the generated itinerary.
        const myGenerationToken = ++generationTokenRef.current;
        resolveNewStopsInBackground(myGenerationToken, patchedDays);
        // Independent of place resolution above — route enrichment locates
        // unresolved stops by name + destination city, so it doesn't need
        // to wait for lat/lng to arrive first.
        resolveRoutesInBackground(myGenerationToken, patchedDays);
      }
    } catch (e) {
      console.error('Generate from scratch error:', e);
      if (!handlePaywallError(e)) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        Alert.alert(t.common.error, getGenerationErrorMessage(e, t.ai.error));
      }
    } finally {
      setGenerating(false);
    }
  };

  const toggleTravelStyle = (id: string) => {
    setProfileTravelStyles((prev) =>
      prev.includes(id) ? prev.filter((s) => s !== id) : [...prev, id]
    );
  };

  const handleAddUnscheduledPlace = (place: Place, targetDay?: number) => {
    const dayIdx = targetDay !== undefined ? targetDay : selectedDay;
    // Auto-suggest time: last stop time + 1h30, or 09:00 if no stops
    const dayStops: ItineraryStop[] = (trip.itinerary?.[dayIdx] as any)?.stops || [];
    let suggestedTime = '09:00';
    if (dayStops.length > 0) {
      const lastTime = dayStops[dayStops.length - 1].time || '09:00';
      const [hStr, mStr] = lastTime.split(':');
      const totalMins = parseInt(hStr || '9', 10) * 60 + parseInt(mStr || '0', 10) + 90;
      const h = Math.min(Math.floor(totalMins / 60), 22);
      const m = totalMins % 60;
      suggestedTime = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    }
    const newStop: ItineraryStop = {
      id: `stop-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      time: suggestedTime,
      placeId: place.id,
      placeName: place.name,
      placeCategory: place.category as any,
      description: place.description,
      address: place.address,
      lat: place.lat,
      lng: place.lng,
      website: place.website,
      hours: place.hours,
    };
    addItineraryStop(trip.id, dayIdx, newStop);
  };

  const handleRemoveUnscheduledPlace = (place: Place) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    Alert.alert(
      t.itinerary.removePlaceTitle,
      t.itinerary.removePlaceMsg,
      [
        { text: t.common.cancel, style: 'cancel' },
        { text: t.common.delete, style: 'destructive', onPress: () => removePlace(trip.id, place.id) },
      ]
    );
  };

  const handleDeleteAllItinerary = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    Alert.alert(
      t.itinerary.deleteItineraryTitle,
      t.itinerary.deleteItineraryMsg,
      [
        { text: t.common.cancel, style: 'cancel' },
        {
          text: t.common.delete,
          style: 'destructive',
          onPress: () => {
            setItinerary(trip.id, []);
            const manualPlaces = trip.places.filter((p) => !p.addedByAI);
            setPlaces(trip.id, manualPlaces);
          },
        },
      ]
    );
  };

  return (
    <View style={styles.container}>
      {/* Header — no Regerar button */}
      <View style={styles.sectionHeader}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Ionicons name="calendar-outline" size={15} color={colors.textAccent} />
          <Text style={styles.sectionTitle}>{t.itinerary.dayByDayTitle}</Text>
        </View>
        {hasItinerary && permissions.canEdit && (
          <TouchableOpacity
            onPress={handleDeleteAllItinerary}
            style={styles.deleteAllBtn}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Ionicons name="trash-outline" size={15} color={colors.muted} />
          </TouchableOpacity>
        )}
      </View>

      {/* Day selector — always visible */}
      <View style={styles.itineraryCard}>
        <DaySelector
          totalDays={totalDays}
          selectedIndex={selectedDay}
          onSelect={setSelectedDay}
          startDate={trip.startDate}
        />

        {/* ── Weather strip ── */}
        {weatherQuery.data?.available && weatherQuery.data.days.length > 0 && (() => {
          const currentDay = displayDays[selectedDay];
          const dayDate = currentDay?.date ?? (() => {
            const d = new Date(trip.startDate);
            d.setDate(d.getDate() + selectedDay);
            return d.toISOString().split('T')[0];
          })();
          const weatherDay = weatherQuery.data.days.find((d: any) => d.date === dayDate) ?? weatherQuery.data.days[Math.min(selectedDay, weatherQuery.data.days.length - 1)];
          if (!weatherDay) return null;
          return (
            <View style={styles.weatherStrip}>
              <Image
                source={{ uri: `https://openweathermap.org/img/wn/${weatherDay.icon}@2x.png` }}
                style={styles.weatherIcon}
              />
              <View style={{ flex: 1 }}>
                <Text style={styles.weatherDesc} numberOfLines={1}>
                  {weatherDay.description.charAt(0).toUpperCase() + weatherDay.description.slice(1)}
                </Text>
                <Text style={styles.weatherTemp}>
                  {weatherDay.tempMin}° – {weatherDay.tempMax}°C
                  {weatherDay.rainProbability > 0 ? `  💧 ${weatherDay.rainProbability}%` : ''}
                </Text>
              </View>
            </View>
          );
        })()}

        <DayView
          key={`day-${selectedDay}-${(displayDays[selectedDay] as any)?.stops?.length ?? 0}-${displayDays[selectedDay]?.date ?? ''}`}
          day={displayDays[selectedDay]}
          dayIndex={selectedDay}
          tripId={trip.id}
          totalDays={totalDays}
          allDays={trip.itinerary}
          startDate={trip.startDate}
          cityTransportMode={cityTransportMode || trip.cityTransportMode}
          routesSettled={routesSettled}
          accommodations={trip.accommodations}
          places={trip.places}
          permissions={permissions}
        />

        {/* Create/Edit button — at the BOTTOM of the itinerary content */}
        {permissions.canEdit && (
          <TouchableOpacity
            onPress={() => {
              if (hasItinerary) {
                Alert.alert(
                  t.itinerary.recreateTitle,
                  t.itinerary.recreateMsg,
                  [
                    { text: t.common.cancel, style: 'cancel' },
                    { text: t.common.confirm, onPress: () => setShowCreateModal(true) },
                  ]
                );
              } else {
                setShowCreateModal(true);
              }
            }}
            style={[
              styles.createItineraryBtn,
              { marginTop: computeDayStops(displayDays[selectedDay], trip.accommodations).stops.length === 0 ? 12 : 16, marginBottom: 0 },
            ]}
            disabled={generating}
          >
            {generating ? (
              <>
                <ActivityIndicator size="small" color={colors.textOnPrimary} />
                <Text style={styles.createItineraryBtnText}>{t.ai.generatingItinerary}</Text>
              </>
            ) : (
              <>
                <Ionicons name="sparkles" size={15} color={colors.textOnPrimary} />
                <Text style={styles.createItineraryBtnText}>
                  {hasItinerary ? t.itinerary.editItinerary : t.itinerary.createItinerary}
                </Text>
              </>
            )}
          </TouchableOpacity>
        )}
      </View>

      {/* Unscheduled places panel */}
      {unscheduledPlaces.length > 0 && (() => {
        const shouldCollapse = unscheduledPlaces.length > 4;
        const visiblePlaces = (shouldCollapse && !unscheduledExpanded)
          ? unscheduledPlaces.slice(0, 3)
          : unscheduledPlaces;
        const hiddenCount = unscheduledPlaces.length - visiblePlaces.length;
        return (
          <View style={styles.unscheduledPanel}>
            <View style={styles.unscheduledHeader}>
              <Ionicons name="location-outline" size={14} color={colors.accent} />
              <Text style={styles.unscheduledTitle}>{t.itinerary.unscheduled.toUpperCase()}</Text>
              <Text style={styles.unscheduledCount}>{unscheduledPlaces.length}</Text>
            </View>
            <Text style={styles.unscheduledSubtitle}>{t.itinerary.unscheduledHint}</Text>
            {visiblePlaces.map((place) => (
              <UnscheduledPlaceRow
                key={place.id}
                place={place}
                onAdd={() => { setDayPickIndex(selectedDay); setDayPickPlace(place); }}
                onRemove={() => handleRemoveUnscheduledPlace(place)}
                canEdit={permissions.canEdit}
              />
            ))}
            {shouldCollapse && (
              <TouchableOpacity
                onPress={() => setUnscheduledExpanded((v) => !v)}
                style={styles.unscheduledToggleBtn}
              >
                <Text style={styles.unscheduledToggleText}>
                  {unscheduledExpanded ? 'Ver menos' : `Ver mais ${hiddenCount} lugares`}
                </Text>
                <Ionicons name={unscheduledExpanded ? 'chevron-up' : 'chevron-down'} size={13} color={colors.accent} />
              </TouchableOpacity>
            )}
          </View>
        );
      })()}

      {/* ── Three-mode creation modal ── */}
      <Modal visible={showCreateModal} transparent animationType="fade" onRequestClose={() => setShowCreateModal(false)}>
        <View style={styles.paceModalOverlay}>
          <View style={styles.paceModalCard}>
            {/* Header with close button */}
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 2 }}>
              <Text style={styles.paceModalTitle}>{t.itinerary.createTitle}</Text>
              <TouchableOpacity
                onPress={() => setShowCreateModal(false)}
                style={{ padding: 4, borderRadius: 20, backgroundColor: withAlpha(colors.foreground, 0.08) }}
              >
                <Ionicons name="close" size={18} color={colors.muted} />
              </TouchableOpacity>
            </View>
            <Text style={styles.paceModalSubtitle}>{t.itinerary.createSubtitle}</Text>

            {/* Mode options */}
            {permissions.canEdit && (
              <TouchableOpacity
                onPress={() => {
                  setShowCreateModal(false);
                  setShowProfileModal(true);
                }}
                style={styles.createModeOption}
              >
                <View style={[styles.createModeIcon, { backgroundColor: withAlpha(colors.primary, 0.12) }]}>
                  <Ionicons name="sparkles" size={20} color={colors.textAccent} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.createModeLabel}>{t.itinerary.createModeAutoLabel}</Text>
                  <Text style={styles.createModeDesc}>{t.itinerary.createModeAutoDesc}</Text>
                </View>
                <Ionicons name="chevron-forward" size={16} color={colors.muted} />
              </TouchableOpacity>
            )}

            {permissions.canEdit && (
              <TouchableOpacity
                onPress={() => {
                  setShowCreateModal(false);
                  if (trip.places.length > 0) {
                    // Has saved places — open inline picker
                    setShowManualPicker(true);
                  } else {
                    // No places — redirect to Lugares tab
                    onGoToPlaces();
                  }
                }}
                style={styles.createModeOption}
              >
                <View style={[styles.createModeIcon, { backgroundColor: withAlpha(colors.info, 0.15) }]}>
                  <Ionicons name="list" size={20} color={colors.info} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.createModeLabel}>{t.itinerary.createModeManualLabel}</Text>
                  <Text style={styles.createModeDesc}>
                    {trip.places.length > 0
                      ? t.itinerary.createModeManualDescFilled(trip.places.length)
                      : t.itinerary.createModeManualDescEmpty}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={16} color={colors.muted} />
              </TouchableOpacity>
            )}
          </View>
        </View>
      </Modal>

      {/* ── Profile questions modal (AI from scratch) ── */}
      <Modal visible={showProfileModal} transparent animationType="slide" onRequestClose={() => setShowProfileModal(false)}>
        <KeyboardAvoidingView
          style={{ flex: 1, justifyContent: 'flex-end' }}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
        <View style={[styles.paceModalOverlay, { justifyContent: 'flex-end', padding: 0 }]}>
          <View style={[styles.paceModalCard, { borderBottomLeftRadius: 0, borderBottomRightRadius: 0, maxHeight: '90%' }]}>
            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 2 }}>
                <Text style={styles.paceModalTitle}>{t.itinerary.profileTitle}</Text>
                <TouchableOpacity
                  onPress={() => setShowProfileModal(false)}
                  style={{ padding: 4, borderRadius: 20, backgroundColor: withAlpha(colors.foreground, 0.08) }}
                >
                  <Ionicons name="close" size={18} color={colors.muted} />
                </TouchableOpacity>
              </View>
              <Text style={styles.paceModalSubtitle}>{t.itinerary.profileSubtitle}</Text>

              {/* Travel styles */}
              <Text style={styles.profileSectionLabel}>{t.itinerary.profileTravelStyle}</Text>
              <View style={styles.profileChipRow}>
                {TRAVEL_STYLES.map((s) => {
                  const active = profileTravelStyles.includes(s.id);
                  return (
                    <TouchableOpacity
                      key={s.id}
                      onPress={() => toggleTravelStyle(s.id)}
                      style={[styles.profileChip, active && styles.profileChipActive]}
                    >
                      <Ionicons name={s.icon as any} size={13} color={active ? colors.textOnPrimary : colors.textAccent} />
                      <Text style={[styles.profileChipText, active && { color: colors.textOnPrimary }]}>{s.label}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {/* Attractions budget */}
              <Text style={styles.profileSectionLabel}>{t.itinerary.profileAttractionsBudget}</Text>
              {ATTRACTIONS_BUDGET_OPTIONS.map((b) => (
                <TouchableOpacity
                  key={b.id}
                  onPress={() => setProfileAttractionsBudget(b.id as any)}
                  style={[styles.paceModalOption, profileAttractionsBudget === b.id && styles.paceModalOptionActive, { marginBottom: 8 }]}
                >
                  <Ionicons name={b.icon as any} size={18} color={profileAttractionsBudget === b.id ? colors.textOnPrimary : colors.textAccent} />
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.paceModalOptionLabel, profileAttractionsBudget === b.id && { color: colors.textOnPrimary }]}>{b.label}</Text>
                    <Text style={[styles.paceModalOptionDesc, profileAttractionsBudget === b.id && { color: withAlpha(colors.textOnPrimary, 0.5) }]}>{b.desc}</Text>
                  </View>
                  {profileAttractionsBudget === b.id && <Ionicons name="checkmark" size={18} color={colors.textOnPrimary} />}
                </TouchableOpacity>
              ))}

              {/* Restaurants budget */}
              <Text style={styles.profileSectionLabel}>{t.itinerary.profileRestaurantsBudget}</Text>
              {RESTAURANTS_BUDGET_OPTIONS.map((b) => (
                <TouchableOpacity
                  key={b.id}
                  onPress={() => setProfileRestaurantsBudget(b.id as any)}
                  style={[styles.paceModalOption, profileRestaurantsBudget === b.id && styles.paceModalOptionActive, { marginBottom: 8 }]}
                >
                  <Ionicons name={b.icon as any} size={18} color={profileRestaurantsBudget === b.id ? colors.textOnPrimary : colors.textAccent} />
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.paceModalOptionLabel, profileRestaurantsBudget === b.id && { color: colors.textOnPrimary }]}>{b.label}</Text>
                    <Text style={[styles.paceModalOptionDesc, profileRestaurantsBudget === b.id && { color: withAlpha(colors.textOnPrimary, 0.5) }]}>{b.desc}</Text>
                  </View>
                  {profileRestaurantsBudget === b.id && <Ionicons name="checkmark" size={18} color={colors.textOnPrimary} />}
                </TouchableOpacity>
              ))}

              {/* Travel profile */}
              <Text style={styles.profileSectionLabel}>{t.itinerary.profileTravelType}</Text>
              <View style={styles.profileChipRow}>
                {PROFILE_OPTIONS.map((p) => {
                  const active = profileTravelProfile === p.id;
                  return (
                    <TouchableOpacity
                      key={p.id}
                      onPress={() => setProfileTravelProfile(p.id as any)}
                      style={[styles.profileChip, active && styles.profileChipActive]}
                    >
                      <Ionicons name={p.icon as any} size={13} color={active ? colors.textOnPrimary : colors.textAccent} />
                      <Text style={[styles.profileChipText, active && { color: colors.textOnPrimary }]}>{p.label}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {/* Pace */}
              <Text style={styles.profileSectionLabel}>{t.itinerary.pace}</Text>
              <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
                {PACE_OPTIONS.map((p) => (
                  <TouchableOpacity
                    key={p.id}
                    onPress={() => setPace(p.id)}
                    style={[styles.paceMiniChip, { flex: 1 }, pace === p.id && styles.paceMiniChipActive]}
                  >
                    <Ionicons name={p.icon as any} size={14} color={pace === p.id ? colors.textOnPrimary : colors.textAccent} />
                    <Text style={[styles.paceMiniChipText, pace === p.id && { color: colors.textOnPrimary }]}>{p.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              {/* Wake up time */}
              <Text style={styles.profileSectionLabel}>{t.itinerary.profileWakeUp}</Text>
              <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
                {['07:00', '08:00', '09:00', '10:00'].map((t) => (
                  <TouchableOpacity
                    key={t}
                    onPress={() => setProfileWakeUp(t)}
                    style={[styles.paceMiniChip, profileWakeUp === t && styles.paceMiniChipActive]}
                  >
                    <Text style={[styles.paceMiniChipText, profileWakeUp === t && { color: colors.textOnPrimary }]}>{t}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              {/* Bedtime */}
              <Text style={styles.profileSectionLabel}>{t.itinerary.profileBedtime}</Text>
              <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
                {['22:00', '23:00', '00:00', '01:00'].map((t) => (
                  <TouchableOpacity
                    key={t}
                    onPress={() => setProfileBedtime(t)}
                    style={[styles.paceMiniChip, profileBedtime === t && styles.paceMiniChipActive]}
                  >
                    <Text style={[styles.paceMiniChipText, profileBedtime === t && { color: colors.textOnPrimary }]}>{t}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              {/* Arrival time (day 1) */}
              <Text style={styles.profileSectionLabel}>{t.itinerary.profileArrival}</Text>
              <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
                {['09:00', '12:00', '15:00', '18:00', '21:00'].map((t) => (
                  <TouchableOpacity
                    key={t}
                    onPress={() => setProfileArrivalTime(t)}
                    style={[styles.paceMiniChip, profileArrivalTime === t && styles.paceMiniChipActive]}
                  >
                    <Text style={[styles.paceMiniChipText, profileArrivalTime === t && { color: colors.textOnPrimary }]}>{t}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              {/* Departure time (last day) */}
              <Text style={styles.profileSectionLabel}>{t.itinerary.profileDeparture}</Text>
              <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
                {['09:00', '12:00', '15:00', '18:00', '21:00'].map((t) => (
                  <TouchableOpacity
                    key={t}
                    onPress={() => setProfileDepartureTime(t)}
                    style={[styles.paceMiniChip, profileDepartureTime === t && styles.paceMiniChipActive]}
                  >
                    <Text style={[styles.paceMiniChipText, profileDepartureTime === t && { color: colors.textOnPrimary }]}>{t}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              {/* City transport mode — synced with the Transportes tab */}
              <CityTransportSection tripId={trip.id} cityMode={(cityTransportMode || trip.cityTransportMode) as CityTransportMode | undefined} />

              {/* Interests */}
              <Text style={styles.profileSectionLabel}>{t.itinerary.profileInterests}</Text>
              <TextInput
                value={profileInterests}
                onChangeText={setProfileInterests}
                placeholder={t.itinerary.profileInterestsPlaceholder}
                placeholderTextColor={colors.muted}
                style={styles.profileTextInput}
                multiline
                numberOfLines={2}
                returnKeyType="done"
              />

              {/* Trip purpose */}
              <Text style={styles.profileSectionLabel}>{t.itinerary.profileTripPurpose}</Text>
              <TextInput
                value={profileTripPurpose}
                onChangeText={setProfileTripPurpose}
                placeholder={t.itinerary.profileTripPurposePlaceholder}
                placeholderTextColor={colors.muted}
                style={styles.profileTextInput}
                multiline
                numberOfLines={2}
                returnKeyType="done"
              />

              {/* Must-see places */}
              {trip.places.length > 0 ? (
                <>
                  <Text style={styles.profileSectionLabel}>{t.itinerary.profileMustSee}</Text>
                  <Text style={styles.profileHintText}>
                    {t.itinerary.profileMustSeeHint(trip.places.length)}
                  </Text>
                  <View style={{ gap: 8, marginTop: 8 }}>
                    <TouchableOpacity
                      onPress={() => setProfileConsiderSelectedPlaces(true)}
                      style={[styles.paceModalOption, profileConsiderSelectedPlaces && styles.paceModalOptionActive]}
                    >
                      <Ionicons name="checkmark-circle-outline" size={18} color={profileConsiderSelectedPlaces ? colors.textOnPrimary : colors.textAccent} />
                      <Text style={[styles.paceModalOptionLabel, { flex: 1 }, profileConsiderSelectedPlaces && { color: colors.textOnPrimary }]}>
                        {t.itinerary.profileMustSeeYes}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => setProfileConsiderSelectedPlaces(false)}
                      style={[styles.paceModalOption, !profileConsiderSelectedPlaces && styles.paceModalOptionActive]}
                    >
                      <Ionicons name="close-circle-outline" size={18} color={!profileConsiderSelectedPlaces ? colors.textOnPrimary : colors.textAccent} />
                      <Text style={[styles.paceModalOptionLabel, { flex: 1 }, !profileConsiderSelectedPlaces && { color: colors.textOnPrimary }]}>
                        {t.itinerary.profileMustSeeNo}
                      </Text>
                    </TouchableOpacity>
                  </View>
                </>
              ) : (
                <>
                  <Text style={styles.profileSectionLabel}>{t.itinerary.profileMustSeeEmpty}</Text>
                  <TouchableOpacity
                    onPress={() => { setShowProfileModal(false); onGoToPlaces(); }}
                    style={[styles.goToPlacesBtn, { alignSelf: 'flex-start' }]}
                  >
                    <Ionicons name="location-outline" size={14} color={colors.textOnPrimary} />
                    <Text style={styles.goToPlacesBtnText}>{t.itinerary.selectPlacesBtn}</Text>
                  </TouchableOpacity>
                </>
              )}

              {/* Accommodation — only asked when the trip has none saved yet */}
              {(trip.accommodations?.length ?? 0) === 0 && (
                <>
                  <Text style={styles.profileSectionLabel}>{t.itinerary.profileAccommodation}</Text>
                  {profileSkipAccommodation ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 }}>
                      <Text style={[styles.profileHintText, { flex: 1 }]}>
                        {t.itinerary.profileAccommodationSkippedNote}
                      </Text>
                      <TouchableOpacity onPress={() => setProfileSkipAccommodation(false)}>
                        <Text style={{ color: colors.textAccent, fontWeight: '700', fontSize: 12 }}>
                          {t.itinerary.profileAccommodationFillNow}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  ) : (
                    <>
                      <Text style={styles.profileHintText}>{t.itinerary.profileAccommodationHint}</Text>
                      <View style={{ marginTop: 8, marginBottom: 4 }}>
                        <PlacesAutocompleteInput
                          placeholder={t.accommodation.hotelSearchPlaceholder}
                          value={profileHotelPlace?.name || ''}
                          onSelect={(p) => {
                            setProfileHotelPlace(p);
                            setProfileHotelName(p.name);
                            setProfileHotelPlaceId(p.placeId);
                          }}
                          searchTypes="establishment"
                          biasLat={destLat}
                          biasLng={destLng}
                        />
                      </View>
                      {profileHotelPlaceId.length > 0 && (
                        profileHotelDetailsQuery.isFetching ? (
                          <Text style={[styles.profileHintText, { marginBottom: 4 }]}>{t.accommodation.fetchingAddress}</Text>
                        ) : profileHotelAddress ? (
                          <Text style={[styles.profileHintText, { marginBottom: 4 }]}>{profileHotelAddress}</Text>
                        ) : null
                      )}
                      <TouchableOpacity onPress={() => setProfileSkipAccommodation(true)} style={{ marginTop: 4 }}>
                        <Text style={{ color: colors.muted, fontSize: 12, textDecorationLine: 'underline' }}>
                          {t.itinerary.profileAccommodationSkip}
                        </Text>
                      </TouchableOpacity>
                    </>
                  )}
                </>
              )}

              <View style={{ flexDirection: 'row', gap: 10, marginTop: 16, marginBottom: 8 }}>
                <TouchableOpacity
                  onPress={() => setShowProfileModal(false)}
                  style={[styles.paceModalBtn, { backgroundColor: withAlpha(colors.foreground, 0.08), flex: 1 }]}
                >
                  <Text style={{ color: colors.muted, fontWeight: '600' }}>{t.common.back}</Text>
                </TouchableOpacity>
                <ScalePressable
                  onPress={handleGenerateFromScratch}
                  style={[styles.paceModalBtn, { backgroundColor: colors.primary, flex: 1.5 }]}
                  disabled={generating}
                >
                  <Ionicons name="sparkles-outline" size={15} color={colors.textOnPrimary} />
                  <Text style={{ color: colors.textOnPrimary, fontWeight: '700' }}>{t.itinerary.createItinerary}</Text>
                </ScalePressable>
              </View>
            </ScrollView>
          </View>
        </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* ── Manual place picker modal ── */}
      <Modal visible={showManualPicker} transparent animationType="slide" onRequestClose={() => setShowManualPicker(false)}>
        <View style={[styles.paceModalOverlay, { justifyContent: 'flex-end', padding: 0 }]}>
          <View style={[styles.paceModalCard, { borderBottomLeftRadius: 0, borderBottomRightRadius: 0, maxHeight: '85%' }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
              <Text style={styles.paceModalTitle}>{t.itinerary.addToDay(selectedDay + 1)}</Text>
              <TouchableOpacity onPress={() => setShowManualPicker(false)}>
                <Ionicons name="close" size={22} color={colors.muted} />
              </TouchableOpacity>
            </View>
            <Text style={styles.paceModalSubtitle}>
              {t.itinerary.manualPickerHint}
            </Text>
            <ScrollView showsVerticalScrollIndicator={false} style={{ marginTop: 8 }} keyboardShouldPersistTaps="handled">
              {trip.places.length === 0 ? (
                <Text style={[styles.paceModalSubtitle, { textAlign: 'center', marginTop: 24 }]}>
                  {t.itinerary.noPlacesManual}
                </Text>
              ) : (
                trip.places.map((place) => {
                  const alreadyScheduled = scheduledPlaceIds.has(place.id);
                  const cat = place.category || 'other';
                  const catIcon = CATEGORY_ICONS[cat] || 'location-outline';
                  const catColor = CATEGORY_COLORS[cat] || colors.textAccent;
                  const pickerDay = manualPickerDays[place.id] ?? 0;
                  return (
                    <View key={place.id} style={[styles.manualPickerRow, { flexDirection: 'column', alignItems: 'stretch', gap: 8 }]}>
                      {/* Place info row */}
                      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                        <View style={[styles.stopIconBg, { backgroundColor: `${catColor}22`, marginRight: 10 }]}>
                          <Ionicons name={catIcon as any} size={15} color={catColor} />
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.stopName}>{place.name}</Text>
                          {place.address ? <Text style={styles.stopDesc} numberOfLines={1}>{place.address}</Text> : null}
                        </View>
                        {alreadyScheduled && (
                          <View style={styles.manualPickerScheduled}>
                            <Ionicons name="checkmark-circle" size={16} color={colors.textAccent} />
                            <Text style={{ fontSize: 11, color: colors.textAccent, marginLeft: 3 }}>{t.itinerary.scheduledLabel}</Text>
                          </View>
                        )}
                      </View>
                      {/* Day selector + add button */}
                      {!alreadyScheduled && (
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flex: 1 }} contentContainerStyle={{ gap: 6 }} keyboardShouldPersistTaps="handled">
                            {Array.from({ length: totalDays }, (_, di) => {
                              const base = new Date(trip.startDate);
                              base.setDate(base.getDate() + di);
                              const isSelected = pickerDay === di;
                              return (
                                <TouchableOpacity
                                  key={di}
                                  onPress={() => setManualPickerDays((prev) => ({ ...prev, [place.id]: di }))}
                                  style={[
                                    styles.manualDayChip,
                                    isSelected && styles.manualDayChipActive,
                                  ]}
                                >
                                  <Text style={[styles.manualDayChipText, isSelected && { color: colors.textOnPrimary }]}>
                                    {t.itinerary.day} {di + 1}
                                  </Text>
                                </TouchableOpacity>
                              );
                            })}
                          </ScrollView>
                          <TouchableOpacity
                            onPress={() => { handleAddUnscheduledPlace(place, pickerDay); }}
                            style={styles.unscheduledAddBtn}
                          >
                            <Ionicons name="add" size={18} color={colors.textAccent} />
                          </TouchableOpacity>
                        </View>
                      )}
                    </View>
                  );
                })
              )}
              <View style={{ height: 24 }} />
            </ScrollView>
            <TouchableOpacity
              onPress={() => setShowManualPicker(false)}
              style={[styles.paceModalBtn, { backgroundColor: colors.primary, marginTop: 8 }]}
            >
              <Text style={{ color: colors.textOnPrimary, fontWeight: '700' }}>{t.common.done}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* ── Day picker modal for adding an unscheduled place ── */}
      <Modal visible={!!dayPickPlace} transparent animationType="fade" onRequestClose={() => setDayPickPlace(null)}>
        <View style={styles.paceModalOverlay}>
          <View style={styles.paceModalCard}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 2 }}>
              <Text style={[styles.paceModalTitle, { flex: 1 }]} numberOfLines={1}>
                {dayPickPlace?.name}
              </Text>
              <TouchableOpacity onPress={() => setDayPickPlace(null)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <Ionicons name="close" size={22} color={colors.muted} />
              </TouchableOpacity>
            </View>
            <Text style={styles.paceModalSubtitle}>{t.itinerary.chooseDayForPlace}</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 4 }} keyboardShouldPersistTaps="handled">
              {Array.from({ length: totalDays }, (_, di) => {
                const isSelected = dayPickIndex === di;
                return (
                  <TouchableOpacity
                    key={di}
                    onPress={() => setDayPickIndex(di)}
                    style={[styles.manualDayChip, isSelected && styles.manualDayChipActive]}
                  >
                    <Text style={[styles.manualDayChipText, isSelected && { color: colors.textOnPrimary }]}>
                      {t.itinerary.day} {di + 1}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
            <TouchableOpacity
              onPress={() => {
                if (dayPickPlace) handleAddUnscheduledPlace(dayPickPlace, dayPickIndex);
                setDayPickPlace(null);
              }}
              style={[styles.paceModalBtn, { flex: 0, backgroundColor: colors.primary, marginTop: 8, paddingVertical: 16 }]}
            >
              <Ionicons name="add" size={16} color={colors.textOnPrimary} />
              <Text style={{ color: colors.textOnPrimary, fontWeight: '700' }}>{t.common.add}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const createStyles = (colors: ThemeColorPalette) => StyleSheet.create({
  container: { marginBottom: 16 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  sectionTitle: { fontSize: 11, fontWeight: '700', letterSpacing: 1.5, color: colors.muted },
  regenBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12, backgroundColor: withAlpha(colors.primary, 0.10), minWidth: 80, justifyContent: 'center' },
  regenBtnText: { fontSize: 12, color: colors.textAccent, fontWeight: '600' },
  deleteAllBtn: { padding: 4, borderRadius: 10 },

  itineraryCard: { backgroundColor: colors.surface, borderRadius: 20, padding: 16, borderWidth: 1, borderColor: withAlpha(colors.primary, 0.1) },

  // Day selector chips
  dayChip: { alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 14, backgroundColor: withAlpha(colors.foreground, 0.06), minWidth: 52 },
  dayChipActive: { backgroundColor: colors.primary },
  dayChipName: { fontSize: 11, color: colors.muted, fontWeight: '600', marginBottom: 2 },
  dayChipNameActive: { color: colors.textOnPrimary },
  dayChipNum: { fontSize: 20, fontWeight: '800', color: colors.foreground, lineHeight: 24 },
  dayChipNumActive: { color: colors.textOnPrimary },
  dayChipMonth: { fontSize: 10, color: colors.muted, marginTop: 1 },
  dayChipMonthActive: { color: withAlpha(colors.textOnPrimary, 0.5) },

  // Stop item — Google Maps-style
  stopAnimatedBg: { backgroundColor: colors.surface, position: 'relative' }, // opaque so swipe-delete bg doesn't show through; relative so gmContinuousLine can span it
  stopRow: { flexDirection: 'row', alignItems: 'flex-start', paddingVertical: TIMELINE_ROW_TOP_PADDING, paddingHorizontal: TIMELINE_ROW_LEFT_PADDING },
  // Legacy (kept for fallback references)
  timeCol: { width: 44, alignItems: 'flex-end', paddingRight: 10, paddingTop: 6 },
  stopTime: { fontSize: 12, color: colors.muted, fontWeight: '500' },
  iconCol: { width: 36, alignItems: 'center' },
  stopIconBg: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  vertLine: { flex: 1, width: 1, backgroundColor: withAlpha(colors.primary, 0.15), marginTop: 4, minHeight: 16 },
  stopContent: { flex: 1, paddingLeft: 10, paddingBottom: 8 },
  // Google Maps-style columns
  gmIconCol: { width: TIMELINE_COL_WIDTH, alignItems: 'center', paddingTop: TIMELINE_COL_TOP_PADDING },
  // Opaque backing (card color) directly behind the circle — the circle
  // itself keeps its semi-transparent category tint, but this backing
  // blocks gmContinuousLine from ever showing through it.
  gmIconCircleBacking: { width: TIMELINE_CIRCLE_SIZE, height: TIMELINE_CIRCLE_SIZE, borderRadius: TIMELINE_CIRCLE_SIZE / 2, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  gmIconCircle: { width: TIMELINE_CIRCLE_SIZE, height: TIMELINE_CIRCLE_SIZE, borderRadius: TIMELINE_CIRCLE_SIZE / 2, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5 },
  // Continuous connector from this stop's circle to the next one's — absolute
  // so its height always spans the FULL wrapper (header + expanded content +
  // the transit pill below), regardless of how tall any of those get, instead
  // of a flex line confined to just the header row's own height. Sits BEHIND
  // the opaque circle backing and the opaque pill (both painted after it).
  gmContinuousLine: { position: 'absolute', left: TIMELINE_LINE_LEFT, top: TIMELINE_LINE_TOP, bottom: 0, width: TIMELINE_LINE_WIDTH, backgroundColor: colors.border },
  gmContent: { flex: 1, paddingLeft: 10, paddingBottom: 10, paddingTop: 3 },
  gmRightCol: { alignItems: 'flex-end', paddingLeft: 6, paddingTop: 3, gap: 6, minWidth: 52 },
  gmTimeBtn: { paddingHorizontal: 6, paddingVertical: 3, borderRadius: 8, backgroundColor: withAlpha(colors.primary, 0.1), borderWidth: 1, borderColor: withAlpha(colors.primary, 0.15) },
  gmTimeText: { fontSize: 12, color: colors.textAccent, fontWeight: '600', letterSpacing: 0.3 },
  gmMoveBtn: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: withAlpha(colors.foreground, 0.06) },
  // Transit connector — one opaque pill (icon badge + time + chevron), the
  // pill itself is the tappable "open in Maps" button. paddingVertical here
  // is the ONLY thing controlling the gap above/below it, so it stays fixed
  // regardless of the surrounding cards' height.
  gmTransitRow: { paddingVertical: TIMELINE_PILL_VERTICAL_GAP, paddingHorizontal: TIMELINE_ROW_LEFT_PADDING },
  gmTransitPill: {
    flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'flex-start',
    minWidth: TIMELINE_PILL_MIN_WIDTH,
    paddingLeft: TIMELINE_PILL_PADDING_LEFT, paddingRight: 12, paddingVertical: 5,
    borderRadius: 18,
    backgroundColor: colors.cardElevated,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  // The bus/travel-mode icon's own small opaque disc, centered on the same
  // vertical axis as every stop's icon circle (see TIMELINE_PILL_PADDING_LEFT).
  gmTransitIconCircle: { width: TIMELINE_PILL_ICON_SIZE, height: TIMELINE_PILL_ICON_SIZE, borderRadius: TIMELINE_PILL_ICON_SIZE / 2, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  gmTransitText: { fontSize: 12, color: colors.foreground, fontWeight: '600' },
  stopName: { fontSize: 15, fontWeight: '700', color: colors.foreground, lineHeight: 20 },
  stopDesc: { fontSize: 13, color: colors.muted, marginTop: 2, lineHeight: 18 },
  stopExpanded: { marginTop: 8, gap: 6 },
  stopDetail: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  stopDetailText: { fontSize: 12, color: colors.muted, flex: 1, lineHeight: 16 },
  stopActions: { flexDirection: 'row', gap: 8, marginTop: 6 },
  stopActionBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 10, backgroundColor: withAlpha(colors.primary, 0.10) },
  stopActionText: { fontSize: 12, color: colors.textAccent, fontWeight: '600' },

  // Travel between stops
  travelRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 2 },
  travelIconBg: { width: 20, height: 20, borderRadius: 10, backgroundColor: withAlpha(colors.foreground, 0.06), alignItems: 'center', justifyContent: 'center' },
  travelText: { fontSize: 11, color: colors.muted, paddingLeft: 10 },

  // Day theme + tip
  dayThemeBlock: { marginBottom: 8 },
  dayThemeTitle: { fontSize: 14, fontWeight: '700', color: colors.text, marginBottom: 6 },
  dayTip: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, padding: 10, backgroundColor: withAlpha(colors.accent, 0.1), borderRadius: 10, borderLeftWidth: 2, borderLeftColor: colors.accent },
  dayTipText: { flex: 1, fontSize: 12, color: colors.muted, lineHeight: 18 },

  // Empty day
  emptyDay: { paddingVertical: 8, alignItems: 'center' },
  emptyDayText: { fontSize: 14, color: colors.muted, textAlign: 'center' },
  goToPlacesBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: colors.primary, borderRadius: 20,
    paddingHorizontal: 16, paddingVertical: 8,
  },
  goToPlacesBtnText: { fontSize: 13, fontWeight: '700', color: colors.textOnPrimary },

  // Generating
  generatingRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 12, justifyContent: 'center' },
  loadingText: { fontSize: 12, color: colors.muted, textAlign: 'center' },

  // Pace modal
  paceModalOverlay: { flex: 1, backgroundColor: colors.overlayModal, justifyContent: 'center', padding: 24 },
  paceModalCard: { backgroundColor: colors.surface, borderRadius: 20, padding: 20, gap: 10 },
  paceModalTitle: { fontSize: 18, fontWeight: '700', color: colors.foreground, fontStyle: 'italic', marginBottom: 2 },
  paceModalSubtitle: { fontSize: 13, color: colors.muted, lineHeight: 18, marginBottom: 4 },
  paceModalOption: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 12, backgroundColor: withAlpha(colors.foreground, 0.05) },
  paceModalOptionActive: { backgroundColor: colors.primary },
  paceModalOptionLabel: { fontSize: 15, fontWeight: '700', color: colors.foreground },
  paceModalOptionDesc: { fontSize: 12, color: colors.muted, marginTop: 1 },
  paceModalBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, padding: 12, borderRadius: 12 },

  // Time edit
  timeBtn: { paddingHorizontal: 4, paddingVertical: 2, borderRadius: 6, borderWidth: 1, borderColor: withAlpha(colors.primary, 0.15) },
  timeModalOverlay: { flex: 1, backgroundColor: colors.overlayModal, justifyContent: 'center', padding: 32 },
  timeModalSheet: { backgroundColor: colors.surface, borderRadius: 20, padding: 20, gap: 12 },
  timeModalTitle: { fontSize: 17, fontWeight: '700', color: colors.foreground, textAlign: 'center' },
  timeModalInput: { backgroundColor: withAlpha(colors.foreground, 0.08), borderRadius: 12, padding: 14, fontSize: 28, fontWeight: '700', color: colors.foreground, textAlign: 'center', borderWidth: 1, borderColor: withAlpha(colors.primary, 0.25), letterSpacing: 4 },
  timeModalHint: { fontSize: 12, color: colors.muted, textAlign: 'center' },
  timeModalActions: { flexDirection: 'row', gap: 10, marginTop: 4 },
  timeModalCancel: { flex: 1, paddingVertical: 13, borderRadius: 14, backgroundColor: withAlpha(colors.foreground, 0.07), alignItems: 'center' },
  timeModalCancelText: { color: colors.muted, fontSize: 15, fontWeight: '500' },
  timeModalConfirm: { flex: 2, paddingVertical: 13, borderRadius: 14, backgroundColor: colors.primary, alignItems: 'center' },
  timeModalConfirmText: { color: colors.textOnPrimary, fontSize: 15, fontWeight: '700' },

  // Update routes button
  updateRoutesBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, alignSelf: 'flex-end', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 12, backgroundColor: withAlpha(colors.primary, 0.1), marginBottom: 10, borderWidth: 1, borderColor: withAlpha(colors.primary, 0.15) },
  updateRoutesBtnText: { fontSize: 11, color: colors.textAccent, fontWeight: '600' },

  // Create mode options
  createModeOption: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 14, backgroundColor: withAlpha(colors.foreground, 0.05), marginBottom: 8 },
  createModeIcon: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  createModeLabel: { fontSize: 15, fontWeight: '700', color: colors.foreground, marginBottom: 2 },
  createModeDesc: { fontSize: 12, color: colors.muted, lineHeight: 16 },

  // Pace mini chips (for create modal)
  paceMiniChip: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, backgroundColor: withAlpha(colors.foreground, 0.06), justifyContent: 'center' },
  paceMiniChipActive: { backgroundColor: colors.primary },
  paceMiniChipText: { fontSize: 12, fontWeight: '600', color: colors.textAccent },

  // Profile questions
  profileSectionLabel: { fontSize: 12, fontWeight: '700', letterSpacing: 0.8, color: colors.muted, marginTop: 12, marginBottom: 8 },
  profileChipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 4 },
  profileChip: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 20, backgroundColor: withAlpha(colors.foreground, 0.06) },
  profileChipActive: { backgroundColor: colors.primary },
  profileChipText: { fontSize: 13, fontWeight: '600', color: colors.textAccent },
  profileTextInput: { backgroundColor: withAlpha(colors.foreground, 0.07), borderRadius: 12, padding: 12, fontSize: 14, color: colors.foreground, borderWidth: 1, borderColor: withAlpha(colors.primary, 0.15), lineHeight: 20, minHeight: 64 },
  profileHintText: { fontSize: 11, color: colors.muted, lineHeight: 15, marginTop: 6 },

  // Manual picker
  manualDayChip: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 10, backgroundColor: withAlpha(colors.foreground, 0.07), borderWidth: 1, borderColor: withAlpha(colors.primary, 0.15) },
  manualDayChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  manualDayChipText: { fontSize: 12, fontWeight: '600', color: colors.muted },
  manualPickerRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.muted },
  manualPickerScheduled: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 10, backgroundColor: withAlpha(colors.primary, 0.1) },

  // Drag handle
  dragHandle: { width: 20, alignItems: 'center', justifyContent: 'center', paddingVertical: 8, flexWrap: 'wrap', flexDirection: 'row', gap: 3, marginRight: 2 },
  dragDot: { width: 4, height: 4, borderRadius: 2, backgroundColor: colors.muted },

  // Swipe-to-delete
  swipeDeleteAction: { backgroundColor: ERROR_FILL, alignItems: 'center', justifyContent: 'center', width: 80, borderRadius: 12, gap: 4 },
  swipeDeleteText: { fontSize: 11, fontWeight: '700', color: '#fff' },

  // Create itinerary button (below day selector)
  createItineraryBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: colors.primary, borderRadius: 14, paddingVertical: 11, paddingHorizontal: 16, marginBottom: 16 },
  createItineraryBtnText: { fontSize: 14, fontWeight: '700', color: colors.textOnPrimary },

  // Unscheduled places panel
  unscheduledPanel: { marginTop: 12, backgroundColor: withAlpha(colors.accent, 0.06), borderRadius: 16, padding: 14, borderWidth: 1, borderColor: withAlpha(colors.accent, 0.15) },
  unscheduledHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 },
  unscheduledTitle: { fontSize: 10, fontWeight: '700', letterSpacing: 1.2, color: colors.accent, flex: 1 },
  unscheduledCount: { fontSize: 11, fontWeight: '700', color: colors.accent, backgroundColor: withAlpha(colors.accent, 0.2), paddingHorizontal: 7, paddingVertical: 2, borderRadius: 8 },
  unscheduledSubtitle: { fontSize: 12, color: colors.muted, marginBottom: 10, lineHeight: 16 },
  unscheduledRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderTopWidth: 1, borderTopColor: withAlpha(colors.foreground, 0.05) },
  unscheduledIcon: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  unscheduledName: { fontSize: 14, fontWeight: '600', color: colors.foreground },
  unscheduledCat: { fontSize: 11, color: colors.muted, marginTop: 1 },
  unscheduledAddBtn: { width: 32, height: 32, borderRadius: 16, backgroundColor: withAlpha(colors.primary, 0.12), alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: withAlpha(colors.primary, 0.25) },
  unscheduledToggleBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, paddingVertical: 8, marginTop: 4 },
  unscheduledToggleText: { fontSize: 12, fontWeight: '700', color: colors.accent },

  // Edit stop modal
  editStopOverlay: { flex: 1, backgroundColor: colors.overlayModal, justifyContent: 'flex-end' },
  editStopSheet: { backgroundColor: colors.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, paddingBottom: 36 },
  editStopHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 },
  editStopTitle: { fontSize: 18, fontWeight: '700', color: colors.foreground },
  editStopLabel: { fontSize: 12, fontWeight: '700', letterSpacing: 0.8, color: colors.muted, marginBottom: 6, marginTop: 4 },
  editStopInput: { backgroundColor: withAlpha(colors.foreground, 0.07), borderRadius: 12, padding: 12, fontSize: 14, color: colors.foreground, borderWidth: 1, borderColor: withAlpha(colors.primary, 0.15), marginBottom: 12 },
  editCatChip: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 20, borderWidth: 1 },
  editCatChipText: { fontSize: 12, fontWeight: '600' },
  editStopActions: { flexDirection: 'row', gap: 10, marginTop: 16 },
  editStopCancel: { flex: 1, paddingVertical: 12, borderRadius: 14, backgroundColor: withAlpha(colors.foreground, 0.07), alignItems: 'center' },
  editStopCancelText: { fontSize: 14, fontWeight: '600', color: colors.muted },
  editStopSave: { flex: 2, flexDirection: 'row', gap: 6, paddingVertical: 12, borderRadius: 14, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  editStopSaveText: { fontSize: 14, fontWeight: '700', color: colors.textOnPrimary },

  // Day summary header
  daySummaryRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, paddingHorizontal: 4, marginBottom: 8, borderBottomWidth: 1, borderBottomColor: withAlpha(colors.primary, 0.1) },
  daySummaryStat: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  daySummaryStatText: { fontSize: 12, color: colors.muted, fontWeight: '500' },

  // Weather strip
  weatherStrip: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: withAlpha(colors.primary, 0.08), borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8, marginBottom: 10, borderWidth: 1, borderColor: withAlpha(colors.primary, 0.12) },
  weatherIcon: { width: 40, height: 40 },
  weatherDesc: { fontSize: 13, color: colors.muted, fontWeight: '500', lineHeight: 17 },
  weatherTemp: { fontSize: 12, color: colors.muted, marginTop: 2 },

  // Stop photo & attachments
  stopPhoto: { width: '100%', height: 130, borderRadius: 12, marginBottom: 10, marginTop: 4 },
  stopAttachList: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 8 },
  stopAttachChip: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 10, backgroundColor: withAlpha(colors.accent, 0.1), borderWidth: 1, borderColor: withAlpha(colors.accent, 0.25) },
  stopAttachChipText: { fontSize: 11, fontWeight: '600', color: withAlpha(colors.accent, 0.85), maxWidth: 120 },
});
