import React, { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, ScrollView,
  TextInput, Modal, Linking, ActivityIndicator,
  FlatList, KeyboardAvoidingView, Platform, Alert,
} from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import * as WebBrowser from 'expo-web-browser';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  useAnimatedScrollHandler,
  withTiming,
  withSpring,
  runOnJS,
} from 'react-native-reanimated';
import { router } from 'expo-router';
import { useTripsStore } from '@/store/trips';
import { useAuthStore } from '@/store/auth';
import { useShallow } from 'zustand/react/shallow';
import { useTranslation } from '@/hooks/use-translation';
import { handlePaywallError } from '@/hooks/use-paywall-guard';
import { usePlacePhotoBackfill } from '@/hooks/use-place-photo-backfill';
import { trpc } from '@/lib/trpc';
import { trpcVanilla } from '@/lib/trpc-vanilla';
import type { Place, Destination, PlaceAttachment } from '@/types/voyage';
import { generateId } from '@/utils/trip-helpers';
import { DocAttachField } from '@/components/ui/doc-attach-field';
import { useState as useLocalState } from 'react';
import { useColors } from '@/hooks/use-colors';
import { type ThemeColorPalette } from '@/constants/theme';
import type { TripPermissions } from '@/hooks/use-trip-permissions';

function withAlpha(hex: string, alpha: number): string {
  const a = Math.round(alpha * 255).toString(16).padStart(2, '0');
  return `${hex}${a}`;
}

// A secondary decorative accent (teal-green) used only for low-opacity icon/
// background tints — distinct from colors.primary, kept fixed across themes.
const ACCENT_TEAL = '#52B788';

// ─── Constants ────────────────────────────────────────────────────────────────

function getCategories(t: ReturnType<typeof useTranslation>) {
  return [
    { key: 'all',          label: t.places.categories.all,        icon: 'grid-outline' },
    { key: 'attraction',   label: t.places.categories.attraction, icon: 'camera-outline' },
    { key: 'restaurant',   label: t.places.categories.restaurant, icon: 'restaurant-outline' },
    { key: 'cafe',         label: t.places.categories.cafe,       icon: 'cafe-outline' },
    { key: 'museum',       label: t.places.categories.museum,     icon: 'book-outline' },
    { key: 'park',         label: t.places.categories.park,         icon: 'leaf-outline' },
    { key: 'beach',        label: t.places.categories.beach,        icon: 'sunny-outline' },
    { key: 'market',       label: t.places.categories.market,       icon: 'basket-outline' },
    { key: 'neighborhood', label: t.places.categories.neighborhood, icon: 'navigate-outline' },
    { key: 'hidden_gem',   label: t.places.categories.hiddenGem,  icon: 'diamond-outline' },
    { key: 'other',        label: t.places.categories.other,      icon: 'location-outline' },
  ];
}

function getCategoryLabel(t: ReturnType<typeof useTranslation>, category: string): string {
  const map: Record<string, string> = {
    attraction: t.places.categories.attraction,
    restaurant: t.places.categories.restaurant,
    cafe: t.places.categories.cafe,
    museum: t.places.categories.museum,
    park: t.places.categories.park,
    beach: t.places.categories.beach,
    market: t.places.categories.market,
    neighborhood: t.places.categories.neighborhood,
    hidden_gem: t.places.categories.hiddenGem,
    other: t.places.categories.other,
  };
  return map[category] || category;
}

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
  other: 'location-outline',
};

// How many AI-suggested places are rendered (and eligible for the
// places.catalogDetails backfill) at a time in AIPanel, before the user
// taps "Show more" — keeps Google Place Details calls bounded to what's
// actually visible instead of the whole suggestion list.
const VISIBLE_PAGE_SIZE = 24;

// Category keys only (excludes 'all'), for logic that doesn't need the
// translated label — e.g. grouping places by category.
const CATEGORY_KEYS = ['attraction', 'restaurant', 'cafe', 'museum', 'park', 'beach', 'market', 'neighborhood', 'hidden_gem', 'other'];

// ─── Place Detail Modal ───────────────────────────────────────────────────────

function PlaceDetailModal({
  place,
  tripId,
  onClose,
  isAdded,
  onAdd,
  onRemove,
  canEdit,
}: {
  place: Place;
  tripId: string;
  onClose: () => void;
  isAdded: boolean;
  onAdd: () => void;
  onRemove: () => void;
  canEdit: boolean;
}) {
  const updatePlace = useTripsStore((s) => s.updatePlace);
  const colors = useColors();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const t = useTranslation();
  const [docPickerIdx, setDocPickerIdx] = useLocalState<number | null>(null);

  const handleAddAttachment = async (uri: string) => {
    const newAtt: PlaceAttachment = {
      id: generateId(),
      name: uri.split('/').pop() || t.documents.title,
      url: uri,
      type: uri.endsWith('.pdf') ? 'pdf' : 'image',
    };
    const current = place.attachments || [];
    await updatePlace(tripId, place.id, { attachments: [...current, newAtt] });
    setDocPickerIdx(null);
  };

  const handleRemoveAttachment = async (attId: string) => {
    const updated = (place.attachments || []).filter((a) => a.id !== attId);
    await updatePlace(tripId, place.id, { attachments: updated });
  };

  const openMaps = () => {
    if (place.lat && place.lng) {
      Linking.openURL(`https://maps.google.com/?q=${place.lat},${place.lng}`);
    } else if (place.address) {
      Linking.openURL(`https://maps.google.com/?q=${encodeURIComponent(place.address)}`);
    }
  };

  // Drag-to-dismiss: a plain Pan gesture runs simultaneously with the
  // ScrollView's own native gesture (via Gesture.Native()) instead of
  // competing with it, so normal scrolling is untouched — the pan only
  // ever moves the sheet (and only downward) once scrollY is already at
  // the top, tracked via the scroll handler below.
  const translateY = useSharedValue(0);
  const scrollY = useSharedValue(0);
  const DISMISS_THRESHOLD = 120;

  const scrollHandler = useAnimatedScrollHandler({
    onScroll: (e) => { scrollY.value = e.contentOffset.y; },
  });

  const nativeGesture = Gesture.Native();
  const panGesture = Gesture.Pan()
    .simultaneousWithExternalGesture(nativeGesture)
    .onChange((e) => {
      if (scrollY.value > 0 || e.changeY < 0) return;
      translateY.value = Math.max(0, translateY.value + e.changeY);
    })
    .onEnd((e) => {
      if (translateY.value > DISMISS_THRESHOLD || e.velocityY > 800) {
        translateY.value = withTiming(800, { duration: 200 }, () => runOnJS(onClose)());
      } else {
        translateY.value = withSpring(0, { damping: 18 });
      }
    });

  const sheetAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.modalOverlay}>
        <GestureDetector gesture={panGesture}>
          <Animated.View style={[styles.detailSheet, sheetAnimatedStyle]}>
            <View style={styles.handle} />
            <GestureDetector gesture={nativeGesture}>
              <Animated.ScrollView
                onScroll={scrollHandler}
                scrollEventThrottle={16}
                bounces={false}
                showsVerticalScrollIndicator={false}
              >
                {/* Photo */}
                {place.imageUrl ? (
                  <Image source={{ uri: place.imageUrl }} style={styles.placePhoto} contentFit="cover" cachePolicy="memory-disk" transition={150} />
                ) : (
                  <View style={[styles.placePhotoPlaceholder, { backgroundColor: withAlpha(colors.primary, 0.10) }]}>
                    <Ionicons name={CATEGORY_ICONS[place.category] as any || 'location-outline'} size={40} color={withAlpha(ACCENT_TEAL, 0.4)} />
                  </View>
                )}

          <View style={styles.detailContent}>

            <Text style={styles.detailName}>{place.name}</Text>
            <Text style={styles.detailCategory}>{getCategoryLabel(t, place.category)}</Text>

            {place.description ? (
              <Text style={styles.detailDesc}>{place.description}</Text>
            ) : null}

            {place.hours ? (
              <View style={styles.detailRow}>
                <Ionicons name="time-outline" size={15} color={colors.muted} />
                <View>
                  <Text style={styles.detailRowLabel}>{t.places.details.hours.toUpperCase()}</Text>
                  <Text style={styles.detailRowValue}>{place.hours}</Text>
                </View>
              </View>
            ) : null}

            {place.address ? (
              <View style={styles.detailRow}>
                <Ionicons name="location-outline" size={15} color={colors.muted} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.detailRowLabel}>{t.places.details.address.toUpperCase()}</Text>
                  <Text style={styles.detailRowValue}>{place.address}</Text>
                </View>
              </View>
            ) : null}

            {place.phone ? (
              <View style={styles.detailRow}>
                <Ionicons name="call-outline" size={15} color={colors.muted} />
                <View>
                  <Text style={styles.detailRowLabel}>{t.places.details.phone.toUpperCase()}</Text>
                  <Text style={styles.detailRowValue}>{place.phone}</Text>
                </View>
              </View>
            ) : null}

            {(place.website || place.address || (place.lat && place.lng)) ? (
              <View style={styles.detailActions}>
                {place.website ? (
                  <TouchableOpacity onPress={() => Linking.openURL(place.website!)} style={styles.detailActionBtn}>
                    <Ionicons name="globe-outline" size={16} color={colors.foreground} />
                    <Text style={styles.detailActionText}>{t.places.details.website}</Text>
                  </TouchableOpacity>
                ) : null}
                {(place.address || (place.lat && place.lng)) ? (
                  <TouchableOpacity onPress={openMaps} style={styles.detailActionBtn}>
                    <Ionicons name="map-outline" size={16} color={colors.foreground} />
                    <Text style={styles.detailActionText}>{t.places.details.maps}</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            ) : null}

            {/* Attachments section */}
            {isAdded && (place.attachments || []).length > 0 ? (
              <View style={styles.attachSection}>
                <Text style={styles.attachSectionLabel}>{t.places.attachedDocuments}</Text>
                {(place.attachments || []).map((att, idx) => (
                  <TouchableOpacity
                    key={att.id}
                    style={styles.attachRow}
                    activeOpacity={0.7}
                    onPress={() => {
                      if (att.url) {
                        WebBrowser.openBrowserAsync(att.url, {
                          presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET,
                        }).catch(() =>
                          Alert.alert(t.common.error, t.documentsExtra.openError)
                        );
                      }
                    }}
                  >
                    <Ionicons
                      name={att.type === 'pdf' ? 'document-text-outline' : 'image-outline'}
                      size={16} color={colors.muted}
                    />
                    <Text style={styles.attachName} numberOfLines={1}>{att.name}</Text>
                    {att.url ? (
                      <Ionicons name="open-outline" size={13} color={withAlpha(ACCENT_TEAL, 0.6)} style={{ marginRight: 4 }} />
                    ) : null}
                    {canEdit ? (
                      <TouchableOpacity onPress={(e) => { e.stopPropagation?.(); handleRemoveAttachment(att.id); }} style={styles.attachRemove}>
                        <Ionicons name="trash-outline" size={14} color={colors.error} />
                      </TouchableOpacity>
                    ) : null}
                  </TouchableOpacity>
                ))}
              </View>
            ) : null}

            {isAdded && canEdit ? (
              <View style={styles.attachSection}>
                <DocAttachField
                  label={t.documents.addDocument}
                  uri={null}
                  onPick={handleAddAttachment}
                  onRemove={() => {}}
                />
              </View>
            ) : null}

            {canEdit && (isAdded ? (
              <TouchableOpacity
                onPress={() => { onRemove(); onClose(); }}
                style={styles.removeActionBtn}
              >
                <Ionicons name="trash-outline" size={16} color={colors.error} />
                <Text style={styles.removeActionText}>{t.places.removeFromTrip}</Text>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                onPress={() => { onAdd(); onClose(); }}
                style={styles.addActionBtn}
              >
                <Ionicons name="add" size={18} color={colors.textOnPrimary} />
                <Text style={styles.addActionText}>{t.places.addToTrip}</Text>
              </TouchableOpacity>
            ))}
          </View>
              </Animated.ScrollView>
            </GestureDetector>
          </Animated.View>
        </GestureDetector>
      </View>
    </Modal>
  );
}

// ─── My Place Row ─────────────────────────────────────────────────────────────

function MyPlaceRow({
  place,
  onPress,
  onRemove,
  canEdit,
}: {
  place: Place;
  onPress: () => void;
  onRemove: () => void;
  canEdit: boolean;
}) {
  const colors = useColors();
  const styles = useMemo(() => createStyles(colors), [colors]);
  return (
    <TouchableOpacity onPress={onPress} style={styles.myPlaceRow} activeOpacity={0.75}>
      {place.imageUrl ? (
        <Image source={{ uri: place.imageUrl }} style={styles.myPlaceThumb} contentFit="cover" cachePolicy="memory-disk" transition={150} />
      ) : (
        <View style={[styles.myPlaceThumb, { backgroundColor: withAlpha(colors.primary, 0.10), alignItems: 'center', justifyContent: 'center' }]}>
          <Ionicons name={CATEGORY_ICONS[place.category] as any || 'location-outline'} size={18} color={withAlpha(ACCENT_TEAL, 0.5)} />
        </View>
      )}
      <Text style={styles.myPlaceName} numberOfLines={1}>{place.name}</Text>
      {canEdit ? (
        <TouchableOpacity onPress={onRemove} style={styles.removeBtn}>
          <Ionicons name="trash-outline" size={15} color={colors.error} />
        </TouchableOpacity>
      ) : null}
    </TouchableOpacity>
  );
}

// ─── Available Place Row ──────────────────────────────────────────────────────

function AvailPlaceRow({
  place,
  isAdded,
  onAdd,
  onRemove,
  onPress,
  canEdit,
}: {
  place: Place;
  isAdded: boolean;
  onAdd: () => void;
  onRemove: () => void;
  onPress: () => void;
  canEdit: boolean;
}) {
  const colors = useColors();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const t = useTranslation();
  return (
    <TouchableOpacity onPress={onPress} style={styles.availRow} activeOpacity={0.75}>
      {place.imageUrl ? (
        <Image source={{ uri: place.imageUrl }} style={styles.availThumb} contentFit="cover" cachePolicy="memory-disk" transition={150} />
      ) : (
        <View style={[styles.availThumb, { backgroundColor: withAlpha(colors.primary, 0.10), alignItems: 'center', justifyContent: 'center' }]}>
          <Ionicons name={CATEGORY_ICONS[place.category] as any || 'location-outline'} size={20} color={withAlpha(ACCENT_TEAL, 0.5)} />
        </View>
      )}
      <View style={styles.availInfo}>
        <Text style={styles.availName} numberOfLines={1}>{place.name}</Text>
        {place.description ? (
          <Text style={styles.availDesc} numberOfLines={1}>{place.description}</Text>
        ) : null}
      </View>
      {isAdded ? (
        canEdit ? (
          <TouchableOpacity onPress={onRemove} style={styles.addedBadge}>
            <Ionicons name="checkmark" size={12} color={colors.textAccent} />
            <Text style={styles.addedBadgeText}>{t.common.added}</Text>
          </TouchableOpacity>
        ) : (
          <View style={styles.addedBadge}>
            <Ionicons name="checkmark" size={12} color={colors.textAccent} />
            <Text style={styles.addedBadgeText}>{t.common.added}</Text>
          </View>
        )
      ) : canEdit ? (
        <TouchableOpacity onPress={onAdd} style={styles.addChip}>
          <Text style={styles.addChipText}>{t.common.add}</Text>
        </TouchableOpacity>
      ) : null}
    </TouchableOpacity>
  );
}

// ─── AI Suggestions Panel (auto-loads) ───────────────────────────────────────

function AIPanel({
  destination,
  tripId,
  addedPlaces,
  onAdd,
  onRemove,
  activeCategory,
  searchQuery,
  permissions,
}: {
  destination: Destination;
  tripId: string;
  addedPlaces: Place[];
  onAdd: (place: Place) => void;
  onRemove: (id: string) => void;
  activeCategory: string;
  searchQuery: string;
  permissions: TripPermissions;
}) {
  const colors = useColors();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const t = useTranslation();
  const { canEdit } = permissions;
  const [suggestions, setSuggestions] = useState<Place[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingSlow, setLoadingSlow] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [selectedPlace, setSelectedPlace] = useState<Place | null>(null);
  // How many of the filtered suggestions are currently rendered — caps the
  // places.catalogDetails backfill to what's actually on screen, instead of
  // chasing the whole suggestion list. Grows by VISIBLE_PAGE_SIZE only on an
  // explicit "Show more" tap.
  const [visibleCount, setVisibleCount] = useState(VISIBLE_PAGE_SIZE);
  const fetchedRef = useRef(false);
  const detailsFetchedRef = useRef<Set<string>>(new Set());
  const updateDestinationSuggestedPlaces = useTripsStore((s) => s.updateDestinationSuggestedPlaces);
  const preferredLanguage = useAuthStore((s) => s.preferredLanguage);

  const suggestPlaces = trpc.ai.suggestPlaces.useMutation();

  const loadSuggestions = useCallback(async () => {
    if (fetchedRef.current) return;
    fetchedRef.current = true;
    setLoading(true);
    setLoadError(false);
    const slowTimer = setTimeout(() => setLoadingSlow(true), 10000);
    try {
      const result = await suggestPlaces.mutateAsync({
        tripId,
        destinationName: destination.name,
        country: destination.country || '',
        categories: ['attraction', 'restaurant', 'cafe', 'museum', 'park', 'beach', 'market', 'neighborhood', 'hidden_gem'],
        categoriesV2: true,
        existingPlaces: addedPlaces.map((p) => p.name),
        lat: destination.lat,
        lng: destination.lng,
        language: preferredLanguage,
      });
      if (result?.places) {
        const withIds = result.places.map((p: any) => ({ ...p, id: generateId() }));
        setSuggestions(withIds);
        await updateDestinationSuggestedPlaces(tripId, destination.id, withIds);
      }
    } catch (e) {
      console.error('AI suggest places error:', e);
      fetchedRef.current = false;
      if (!handlePaywallError(e)) setLoadError(true);
    } finally {
      clearTimeout(slowTimer);
      setLoading(false);
      setLoadingSlow(false);
      setLoaded(true);
    }
  }, [destination.name, destination.country, destination.id, destination.lat, destination.lng, tripId, preferredLanguage]);

  const filtered = useMemo(() => {
    return suggestions.filter((p) => {
      const matchCat = activeCategory === 'all' || p.category === activeCategory;
      const matchSearch = !searchQuery || p.name.toLowerCase().includes(searchQuery.toLowerCase()) || (p.description || '').toLowerCase().includes(searchQuery.toLowerCase());
      return matchCat && matchSearch;
    });
  }, [suggestions, activeCategory, searchQuery]);

  // Changing category/search starts a fresh "page" of results.
  useEffect(() => {
    setVisibleCount(VISIBLE_PAGE_SIZE);
  }, [activeCategory, searchQuery]);

  const visiblePlaces = useMemo(() => filtered.slice(0, visibleCount), [filtered, visibleCount]);

  // Backfill address/photo (from Google, via place_id) for catalog-sourced
  // suggestions that came back without them — but ONLY for places currently
  // rendered (visiblePlaces), in batches of up to 12 (places.catalogDetails'
  // input cap). Scrolling past the first page never fetches more on its
  // own — only an explicit "Show more" tap (which grows visibleCount) does.
  useEffect(() => {
    const needsDetails = visiblePlaces.filter(
      (p) => p.placeId && !detailsFetchedRef.current.has(p.placeId) && (!p.imageUrl || !p.address)
    );
    if (needsDetails.length === 0) return;
    const batch = needsDetails.slice(0, 12);
    batch.forEach((p) => detailsFetchedRef.current.add(p.placeId!));
    (async () => {
      try {
        const res = await trpcVanilla.places.catalogDetails.query({
          placeIds: batch.map((p) => p.placeId!),
          language: preferredLanguage,
        });
        const details = res?.details;
        if (!details) return;
        setSuggestions((prev) => prev.map((p) => {
          const d = p.placeId ? details[p.placeId] : undefined;
          if (!d) return p;
          return {
            ...p,
            address: p.address ?? d.address,
            hours: p.hours ?? d.hours,
            phone: p.phone ?? d.phone,
            imageUrl: p.imageUrl ?? d.imageUrl,
          };
        }));
      } catch (e) {
        console.error('[places.catalogDetails] batch fetch error:', e);
        handlePaywallError(e);
      }
    })();
  }, [visiblePlaces, preferredLanguage]);

  // Auto-load on mount: a cached result is always shown (viewing isn't a
  // write action), regardless of role. Only an editor may trigger a *new*
  // generation — whether that's actually allowed (Pro, or this trip's one
  // free use) is entirely the backend's call now; a 402 opens the paywall
  // via loadSuggestions' catch instead of a client-side locked state.
  useEffect(() => {
    if (destination.aiSuggestedPlaces && destination.aiSuggestedPlaces.length > 0) {
      fetchedRef.current = true;
      setSuggestions(destination.aiSuggestedPlaces);
      setLoaded(true);
      return;
    }
    if (!canEdit) return;
    loadSuggestions();
  }, [canEdit, destination.aiSuggestedPlaces]);

  const isAdded = (place: Place) =>
    addedPlaces.some((p) => (place.placeId && p.placeId === place.placeId) || p.name === place.name);
  const findAdded = (place: Place) =>
    addedPlaces.find((p) => (place.placeId && p.placeId === place.placeId) || p.name === place.name);

  if (loading) {
    return (
      <View style={styles.aiLoadingRow}>
        <ActivityIndicator size="small" color={colors.textAccent} />
        <Text style={styles.aiLoadingText}>{loadingSlow ? t.places.loadingPlacesSlow : t.places.loadingPlaces}</Text>
      </View>
    );
  }

  if (loadError && suggestions.length === 0) {
    return (
      <View style={styles.aiEmptyRow}>
        <Ionicons name="cloud-offline-outline" size={16} color={colors.error} />
        <Text style={styles.aiEmptyText}>{t.places.errorTitle}</Text>
        <Text style={styles.aiEmptyText}>{t.places.errorMessage}</Text>
        <TouchableOpacity
          onPress={() => { fetchedRef.current = false; loadSuggestions(); }}
          style={styles.aiRefreshBtn}
        >
          <Ionicons name="refresh-outline" size={14} color={colors.textAccent} />
          <Text style={styles.aiLoadingText}>{t.places.retry}</Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (loaded && filtered.length === 0) {
    return (
      <View style={styles.aiEmptyRow}>
        <Ionicons name="search-outline" size={16} color={colors.muted} />
        <Text style={styles.aiEmptyText}>
          {searchQuery ? `${t.places.noCustomResults}` : t.places.noAvailable}
        </Text>
        {canEdit ? (
          <TouchableOpacity
            onPress={() => { fetchedRef.current = false; loadSuggestions(); }}
            style={styles.aiRefreshBtn}
          >
            <Ionicons name="refresh-outline" size={14} color={colors.textAccent} />
          </TouchableOpacity>
        ) : null}
      </View>
    );
  }

  return (
    <View>
      {visiblePlaces.map((place) => (
        <AvailPlaceRow
          key={place.id}
          place={place}
          isAdded={isAdded(place)}
          onAdd={() => onAdd(place)}
          onRemove={() => {
            const added = findAdded(place);
            if (added) onRemove(added.id);
          }}
          onPress={() => setSelectedPlace(place)}
          canEdit={canEdit}
        />
      ))}
      {filtered.length > visibleCount && (
        <TouchableOpacity
          onPress={() => setVisibleCount((c) => c + VISIBLE_PAGE_SIZE)}
          style={styles.showMoreBtn}
        >
          <Text style={styles.showMoreBtnText}>{t.places.showMore}</Text>
        </TouchableOpacity>
      )}
      {selectedPlace && (
        <PlaceDetailModal
          place={selectedPlace}
          tripId=""
          onClose={() => setSelectedPlace(null)}
          isAdded={isAdded(selectedPlace)}
          onAdd={() => {
            onAdd(selectedPlace);
            setSelectedPlace(null);
          }}
          onRemove={() => {
            const added = findAdded(selectedPlace);
            if (added) onRemove(added.id);
            setSelectedPlace(null);
          }}
          canEdit={canEdit}
        />
      )}
    </View>
  );
}

// ─── Main Component ───────────────────────────────────────────────────────────

interface PlacesScreenProps {
  tripId: string;
  places: Place[];
  destinations: Destination[];
  permissions: TripPermissions;
}

// ─── Custom Place Search Result Row ─────────────────────────────────────────

function CustomSearchResultRow({
  result,
  onPress,
  isAdded,
}: {
  result: any;
  onPress: () => void;
  isAdded: boolean;
}) {
  const colors = useColors();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const t = useTranslation();
  return (
    <TouchableOpacity style={styles.customResultRow} onPress={onPress} activeOpacity={0.7} disabled={isAdded}>
      {result.imageUrl ? (
        <Image source={{ uri: result.imageUrl }} style={styles.customResultImg} contentFit="cover" cachePolicy="memory-disk" transition={150} />
      ) : (
        <View style={[styles.customResultImg, { backgroundColor: withAlpha(ACCENT_TEAL, 0.1), alignItems: 'center', justifyContent: 'center' }]}>
          <Ionicons name="location-outline" size={20} color={withAlpha(ACCENT_TEAL, 0.5)} />
        </View>
      )}
      <View style={{ flex: 1 }}>
        <Text style={styles.customResultName} numberOfLines={1}>{result.name}</Text>
        <Text style={styles.customResultAddr} numberOfLines={1}>{result.address}</Text>
        {result.rating ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3, marginTop: 2 }}>
            <Ionicons name="star" size={10} color={colors.accent} />
            <Text style={{ fontSize: 11, color: colors.accent }}>{result.rating.toFixed(1)}</Text>
          </View>
        ) : null}
      </View>
      {isAdded ? (
        <View style={styles.addedBadge}>
          <Ionicons name="checkmark" size={12} color={colors.textAccent} />
          <Text style={styles.addedBadgeText}>{t.common.added}</Text>
        </View>
      ) : (
        <View style={styles.customResultAddBtn}>
          <Ionicons name="add" size={16} color={colors.textOnPrimary} />
        </View>
      )}
    </TouchableOpacity>
  );
}

// ─── Custom Place Preview Modal (Place Details before confirming add) ──────

function CustomPlacePreviewModal({
  result,
  language,
  onClose,
  onConfirm,
}: {
  result: any;
  language?: string;
  onClose: () => void;
  onConfirm: (details: { address?: string; hours?: string; phone?: string }) => void;
}) {
  const colors = useColors();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const t = useTranslation();
  const detailsQuery = trpc.places.curatedDetails.useQuery(
    { placeId: result.placeId, language },
    { enabled: !!result.placeId, staleTime: 1000 * 60 * 60 * 24 }
  );
  const details = detailsQuery.data as { address?: string; hours?: string; phone?: string } | undefined;
  const address = details?.address || result.address;
  const hours = details?.hours;

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.modalOverlay}>
        <View style={styles.detailSheet}>
          <View style={styles.handle} />
          <View style={styles.detailContent}>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Ionicons name="close" size={16} color={colors.muted} />
            </TouchableOpacity>

            <Text style={styles.detailName}>{result.name}</Text>
            {result.rating ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2, marginBottom: 12 }}>
                <Ionicons name="star" size={12} color={colors.accent} />
                <Text style={{ fontSize: 13, color: colors.accent }}>{result.rating.toFixed(1)}</Text>
              </View>
            ) : null}

            {detailsQuery.isFetching ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 12 }}>
                <ActivityIndicator size="small" color={colors.textAccent} />
                <Text style={{ color: colors.muted, fontSize: 13 }}>{t.places.loadingDetails}</Text>
              </View>
            ) : (
              <>
                {address ? (
                  <View style={styles.detailRow}>
                    <Ionicons name="location-outline" size={15} color={colors.muted} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.detailRowLabel}>{t.places.details.address.toUpperCase()}</Text>
                      <Text style={styles.detailRowValue}>{address}</Text>
                    </View>
                  </View>
                ) : null}
                {hours ? (
                  <View style={styles.detailRow}>
                    <Ionicons name="time-outline" size={15} color={colors.muted} />
                    <View>
                      <Text style={styles.detailRowLabel}>{t.places.details.hours.toUpperCase()}</Text>
                      <Text style={styles.detailRowValue}>{hours}</Text>
                    </View>
                  </View>
                ) : null}
              </>
            )}

            <TouchableOpacity
              onPress={() => onConfirm({ address, hours, phone: details?.phone })}
              style={styles.addActionBtn}
            >
              <Ionicons name="add" size={18} color={colors.textOnPrimary} />
              <Text style={styles.addActionText}>{t.places.addToTrip}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

// ─── Main Component ───────────────────────────────────────────────────────────

export function PlacesScreen({ tripId, places, destinations, permissions }: PlacesScreenProps) {
  const colors = useColors();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const t = useTranslation();
  const { canEdit } = permissions;
  const { removePlace, setItinerary, upsertPlace, dedupePlaces } = useTripsStore(
    useShallow((s) => ({ removePlace: s.removePlace, setItinerary: s.setItinerary, upsertPlace: s.upsertPlace, dedupePlaces: s.dedupePlaces })),
  );
  // Opportunistically clean up places already duplicated under the same
  // Google place_id (e.g. an itinerary stop and a recommendation for the
  // same spot) — a pure local merge, no network cost, no-op if there's
  // nothing to merge, so it's safe on every mount.
  useEffect(() => {
    dedupePlaces(tripId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tripId]);
  const [activeCategory, setActiveCategory] = useState('all');
  const [activeDestFilter, setActiveDestFilter] = useState('all');
  const [selectedPlace, setSelectedPlace] = useState<Place | null>(null);
  const [customPreview, setCustomPreview] = useState<any | null>(null);
  const [generatingItinerary, setGeneratingItinerary] = useState(false);

  // Custom place search
  const [customQuery, setCustomQuery] = useState('');
  const [customDestId, setCustomDestId] = useState(destinations[0]?.id || '');
  const [customSearchEnabled, setCustomSearchEnabled] = useState(false);
  const preferredLanguage = useAuthStore((s) => s.preferredLanguage);
  const customSearchDest = destinations.find((d) => d.id === customDestId);
  const customSearchQuery = trpc.places.textSearch.useQuery(
    {
      query: customQuery,
      locationBias: customSearchDest?.name || undefined,
      countries: customSearchDest?.country ? [customSearchDest.country] : undefined,
      language: preferredLanguage,
    },
    { enabled: customSearchEnabled && customQuery.length >= 2 }
  );
  const customResults = customSearchQuery.data?.places || [];

  const handleCustomSearch = () => {
    if (customQuery.trim().length < 2) return;
    setCustomSearchEnabled(true);
  };

  const handleAddCustomPlace = async (
    result: any,
    destId: string,
    details?: { address?: string; hours?: string; phone?: string }
  ) => {
    if (!canEdit) return;
    Haptics.selectionAsync();
    await upsertPlace(tripId, {
      name: result.name,
      category: result.category as any,
      destinationId: destId,
      googlePlaceId: result.placeId,
      address: details?.address || result.address,
      hours: details?.hours,
      phone: details?.phone,
      lat: result.lat,
      lng: result.lng,
      imageUrl: result.imageUrl,
      rating: result.rating,
      addedByAI: false,
    });
  };

  const generateItinerary = trpc.ai.generateItinerary.useMutation();

  const handleAddPlace = useCallback(async (place: Place) => {
    if (!canEdit) return;
    Haptics.selectionAsync();
    await upsertPlace(tripId, {
      name: place.name,
      category: place.category,
      destinationId: place.destinationId,
      googlePlaceId: place.placeId,
      address: place.address,
      hours: place.hours,
      phone: place.phone,
      rating: place.rating,
      imageUrl: place.imageUrl,
      description: place.description,
      lat: place.lat,
      lng: place.lng,
      addedByAI: place.addedByAI,
    });
  }, [tripId, upsertPlace, canEdit]);

  const handleRemovePlace = useCallback(async (placeId: string) => {
    if (!canEdit) return;
    await removePlace(tripId, placeId);
  }, [tripId, removePlace, canEdit]);

  // ── "Minha Viagem" filtered list ──
  const myPlaces = useMemo(() => {
    return places.filter((p) => {
      const matchCat  = activeCategory === 'all' || p.category === activeCategory;
      const matchDest = activeDestFilter === 'all' || p.destinationId === activeDestFilter;
      return matchCat && matchDest;
    });
  }, [places, activeCategory, activeDestFilter]);

  // Group my places by destination → category
  const grouped = useMemo(() => {
    return destinations.reduce((acc, dest) => {
      const destPlaces = myPlaces.filter((p) => p.destinationId === dest.id);
      if (destPlaces.length > 0) {
        const byCategory: Record<string, Place[]> = {};
        for (const catKey of CATEGORY_KEYS) {
          const catPlaces = destPlaces.filter((p) => p.category === catKey);
          if (catPlaces.length > 0) byCategory[catKey] = catPlaces;
        }
        acc[dest.id] = { dest, byCategory };
      }
      return acc;
    }, {} as Record<string, { dest: Destination; byCategory: Record<string, Place[]> }>);
  }, [myPlaces, destinations]);

  // Lazily backfill photo/address (same Google Places pipeline as the
  // recommendations below) for saved places that don't have one yet — this
  // is what fixes AI-itinerary-added places showing without a photo.
  usePlacePhotoBackfill(tripId, myPlaces);

  const handleGenerateItinerary = async () => {
    if (places.length === 0 || !canEdit) return;
    setGeneratingItinerary(true);
    try {
      const { trips } = useTripsStore.getState();
      const trip = trips.find((t) => t.id === tripId);
      if (!trip) return;
      // destinations' lat/lng, cityTransportMode and accommodation are
      // already loaded on `trip` (set elsewhere in the app — destination
      // search, the Acomodação tab) — this screen has no questionnaire of
      // its own, but it must still forward data the user already provided
      // instead of silently dropping it (it previously did: no lat/lng, no
      // cityTransportMode, no accommodation were ever sent here, even though
      // generateFromScratch's equivalent call already sends all three).
      const primaryAccommodation = trip.accommodations?.[0];
      const result = await generateItinerary.mutateAsync({
        tripId,
        startDate: trip.startDate,
        totalDays: trip.totalDays,
        destinations: trip.destinations.map((d) => ({ name: d.name, country: d.country, days: d.days, lat: d.lat, lng: d.lng })),
        selectedPlaces: places.map((p) => ({
          name: p.name,
          category: p.category,
          destinationName: trip.destinations.find((d) => d.id === p.destinationId)?.name || '',
          hours: p.hours,
          address: p.address,
          lat: p.lat,
          lng: p.lng,
        })),
        cityTransportMode: trip.cityTransportMode,
        accommodation: primaryAccommodation ? { name: primaryAccommodation.name, address: primaryAccommodation.address } : undefined,
        preferences: { pace: 'moderado', includeBreakfast: true, includeLunch: true, includeDinner: true },
      });
      if (result?.days && result.days.length > 0) {
        // Same reconciliation as itinerary-block.tsx's handleGenerateFromPlaces:
        // upsert every stop into trip.places (Google place_id is the identity
        // key, so a stop that refers to an already-selected place reuses its
        // existing record instead of creating a duplicate) so it shows up as
        // an "unscheduled place" / in the Lugares tab like every other place,
        // and so deleting it stays consistent between both screens.
        const destId = trip.destinations[0]?.id || '';
        const patchedDays = await Promise.all((result.days as any[]).map(async (day: any) => ({
          ...day,
          stops: await Promise.all((day.stops || []).map(async (stop: any) => {
            const localPlaceId = await upsertPlace(tripId, {
              name: stop.placeName || stop.activity || 'Lugar',
              category: stop.placeCategory || 'attraction',
              destinationId: destId,
              googlePlaceId: stop.googlePlaceId,
              address: stop.address,
              hours: stop.hours,
              description: stop.description,
              lat: stop.lat,
              lng: stop.lng,
              addedByAI: true,
            });
            return { ...stop, placeId: localPlaceId };
          })),
        })));
        await setItinerary(tripId, patchedDays);
      }
    } catch (e) {
      console.error('Itinerary generation error:', e);
      handlePaywallError(e);
    } finally {
      setGeneratingItinerary(false);
    }
  };

  return (
    <View>
      {/* ── Busca (Google Places) — topo, compartilhada pelas duas seções
          abaixo. Mesma busca/funcionalidade de antes (texto → trpc
          places.textSearch → resultados listados aqui), só reposicionada;
          escrever aqui não filtra "Minha Viagem"/"Recomendações", que têm
          seu próprio conteúdo (salvos / sugestões da IA) — isso só busca
          lugares novos no Google Places para adicionar. Write action, então
          segue oculta para quem não pode editar. ── */}
      {canEdit && (
        <View style={styles.topSearchSection}>
          {destinations.length > 1 && (
            <View style={styles.customDestPicker}>
              {destinations.map((d) => (
                <TouchableOpacity
                  key={d.id}
                  style={[styles.customDestChip, customDestId === d.id && styles.customDestChipActive]}
                  onPress={() => { setCustomDestId(d.id); setCustomSearchEnabled(false); }}
                >
                  <Text style={[styles.customDestChipText, customDestId === d.id && styles.customDestChipTextActive]}>
                    {d.name}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          )}

          <View style={styles.customSearchRow}>
            <View style={styles.topSearchInputWrap}>
              <Ionicons name="search-outline" size={15} color={colors.muted} style={{ marginLeft: 12 }} />
              <TextInput
                style={[styles.customSearchInput, styles.topSearchInput]}
                placeholder={t.places.searchTopPlaceholder(customSearchDest?.name || '')}
                placeholderTextColor={colors.muted}
                value={customQuery}
                onChangeText={(text) => { setCustomQuery(text); setCustomSearchEnabled(false); }}
                returnKeyType="search"
                onSubmitEditing={handleCustomSearch}
              />
            </View>
            <TouchableOpacity
              style={[styles.customSearchBtn, customQuery.trim().length < 2 && { opacity: 0.4 }]}
              onPress={handleCustomSearch}
              disabled={customQuery.trim().length < 2}
            >
              {customSearchQuery.isFetching ? (
                <ActivityIndicator size="small" color={colors.textOnPrimary} />
              ) : (
                <Text style={styles.customSearchBtnText}>{t.common.search}</Text>
              )}
            </TouchableOpacity>
          </View>

          {customSearchEnabled && !customSearchQuery.isFetching && customResults.length === 0 && customQuery.trim().length >= 2 && (
            <Text style={{ color: colors.muted, fontSize: 13, textAlign: 'center', paddingVertical: 12 }}>
              {t.places.noCustomResults}
            </Text>
          )}
          {customResults.map((result: any) => (
            <CustomSearchResultRow
              key={result.placeId}
              result={result}
              isAdded={places.some((p) => p.placeId === result.placeId || p.name === result.name)}
              onPress={() => setCustomPreview(result)}
            />
          ))}
        </View>
      )}

      {/* Category filter — shared by "Minha Viagem" and "Recomendações" */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 14 }}
        contentContainerStyle={{ gap: 6 }} keyboardShouldPersistTaps="handled">
        {getCategories(t).map((cat) => (
          <TouchableOpacity
            key={cat.key}
            onPress={() => setActiveCategory(cat.key)}
            style={[styles.catChip, activeCategory === cat.key && styles.catChipActive]}
          >
            <Ionicons name={cat.icon as any}
              size={12} color={activeCategory === cat.key ? colors.textAccent : colors.muted} />
            <Text style={[styles.catChipText, activeCategory === cat.key && styles.catChipTextActive]}>
              {cat.label}
            </Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      {/* ── MINHA VIAGEM ── */}
      <View style={styles.sectionBlock}>
        {/* Header row: label */}
        <View style={styles.myViagemHeader}>
          <Text style={styles.sectionLabel}>{t.places.myTripSection}</Text>
        </View>

        {/* Destination filter */}
        {destinations.length > 1 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 8 }}
            contentContainerStyle={{ gap: 6 }} keyboardShouldPersistTaps="handled">
            <TouchableOpacity
              onPress={() => setActiveDestFilter('all')}
              style={[styles.destChip, activeDestFilter === 'all' && styles.destChipActive]}
            >
              <Text style={[styles.destChipText, activeDestFilter === 'all' && styles.destChipTextActive]}>
                Todos
              </Text>
            </TouchableOpacity>
            {destinations.map((dest) => (
              <TouchableOpacity
                key={dest.id}
                onPress={() => setActiveDestFilter(dest.id)}
                style={[styles.destChip, activeDestFilter === dest.id && styles.destChipActive]}
              >
                <Text style={[styles.destChipText, activeDestFilter === dest.id && styles.destChipTextActive]}>
                  {dest.name}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        )}

        {/* Grouped places */}
        {Object.values(grouped).length > 0 ? (
          Object.values(grouped).map(({ dest, byCategory }) => (
            <View key={dest.id} style={{ marginBottom: 8 }}>
              {destinations.length > 1 && (
                <Text style={styles.destGroupLabel}>{dest.name}</Text>
              )}
              {Object.entries(byCategory).map(([catKey, catPlaces]) => (
                <View key={catKey}>
                  <Text style={styles.catGroupLabel}>{getCategoryLabel(t, catKey)}</Text>
                  {catPlaces.map((place) => (
                    <MyPlaceRow
                      key={place.id}
                      place={place}
                      onPress={() => setSelectedPlace(place)}
                      onRemove={() => handleRemovePlace(place.id)}
                      canEdit={canEdit}
                    />
                  ))}
                </View>
              ))}
            </View>
          ))
        ) : (
          <View style={styles.emptyMyPlaces}>
            <Ionicons name="location-outline" size={24} color={colors.muted} />
            <Text style={styles.emptyMyPlacesText}>
              {'Nenhum lugar adicionado ainda'}
            </Text>
          </View>
        )}
      </View>

      {/* ── RECOMENDAÇÕES (auto-loads) ── */}
      <View style={styles.sectionBlock}>
        <View style={styles.availHeader}>
          <Text style={styles.sectionLabel}>{t.places.recommendations}</Text>
          <Text style={styles.availSubtitle}>{t.places.suggestionsSubtitle}</Text>
        </View>

        {/* AI suggestions per destination — auto-loads */}
        {destinations.map((dest) => (
          <View key={dest.id} style={styles.destAiBlock}>
            {destinations.length > 1 && (
              <Text style={styles.destGroupLabel}>{dest.name}</Text>
            )}
            <AIPanel
              destination={dest}
              tripId={tripId}
              addedPlaces={places.filter((p) => p.destinationId === dest.id)}
              onAdd={(place) => handleAddPlace({ ...place, destinationId: dest.id })}
              onRemove={handleRemovePlace}
              activeCategory={activeCategory}
              searchQuery=""
              permissions={permissions}
            />
          </View>
        ))}
      </View>

      {/* My place detail modal */}
      {selectedPlace && (
        <PlaceDetailModal
          place={selectedPlace}
          tripId={tripId}
          onClose={() => setSelectedPlace(null)}
          isAdded={places.some((p) => p.id === selectedPlace.id)}
          onAdd={() => handleAddPlace(selectedPlace)}
          onRemove={() => handleRemovePlace(selectedPlace.id)}
          canEdit={canEdit}
        />
      )}

      {/* Custom search result preview (Place Details) before confirming add */}
      {canEdit && customPreview && (
        <CustomPlacePreviewModal
          result={customPreview}
          language={preferredLanguage}
          onClose={() => setCustomPreview(null)}
          onConfirm={(details) => {
            handleAddCustomPlace(customPreview, customDestId, details);
            setCustomPreview(null);
          }}
        />
      )}
    </View>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const createStyles = (colors: ThemeColorPalette) => StyleSheet.create({
  sectionBlock: { marginBottom: 20 },
  sectionLabel: {
    color: colors.muted,
    fontSize: 11, fontWeight: '700', letterSpacing: 1.5,
  },

  // Minha Viagem header
  myViagemHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    marginBottom: 12,
  },
  iaHeaderBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    backgroundColor: colors.primary, borderRadius: 20,
    paddingHorizontal: 12, paddingVertical: 6,
  },
  iaHeaderBtnText: { fontSize: 12, fontWeight: '700', color: colors.textOnPrimary },

  // Available header
  availHeader: { flexDirection: 'row', alignItems: 'baseline', gap: 8, marginBottom: 12 },
  availSubtitle: { fontSize: 11, color: colors.muted },

  // Destination chips
  destChip: {
    borderRadius: 20, paddingHorizontal: 14, paddingVertical: 6,
    backgroundColor: withAlpha(colors.foreground, 0.07),
  },
  // Selected-chip accent — a distinct fixed green, kept constant across themes.
  destChipActive: { backgroundColor: '#2D5A3D' },
  destChipText: { fontSize: 13, fontWeight: '500', color: colors.muted },
  destChipTextActive: { color: colors.textOnPrimary },

  // Category chips
  catChip: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    borderRadius: 20, paddingHorizontal: 12, paddingVertical: 6,
    backgroundColor: withAlpha(colors.foreground, 0.06),
    borderWidth: 1, borderColor: 'transparent',
  },
  catChipActive: { backgroundColor: withAlpha(colors.primary, 0.12), borderColor: colors.primary },
  catChipText: { fontSize: 12, fontWeight: '500', color: colors.muted },
  catChipTextActive: { color: colors.textAccent },

  // Group labels
  destGroupLabel: {
    color: colors.textAccent, fontSize: 12, fontWeight: '700',
    letterSpacing: 0.5, marginBottom: 6, marginTop: 4,
  },
  catGroupLabel: {
    color: colors.muted, fontSize: 10, fontWeight: '700',
    letterSpacing: 1, textTransform: 'uppercase', marginBottom: 4, marginTop: 8,
  },

  // My place row
  myPlaceRow: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: withAlpha(colors.foreground, 0.06),
    borderRadius: 12, padding: 10, marginBottom: 6, gap: 10,
  },
  myPlaceThumb: { width: 40, height: 40, borderRadius: 8 },
  myPlaceName: { flex: 1, color: colors.foreground, fontSize: 14, fontWeight: '500' },
  removeBtn: {
    width: 32, height: 32, borderRadius: 8,
    backgroundColor: withAlpha(colors.error, 0.12),
    alignItems: 'center', justifyContent: 'center',
  },

  // Empty my places
  emptyMyPlaces: { alignItems: 'center', paddingVertical: 20, gap: 6 },
  emptyMyPlacesText: { color: colors.muted, fontSize: 13 },

  // AI loading/empty
  aiLoadingRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingVertical: 16, justifyContent: 'center',
  },
  aiLoadingText: { fontSize: 13, color: colors.muted },
  aiEmptyRow: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    paddingVertical: 12,
  },
  aiEmptyText: { flex: 1, color: colors.muted, fontSize: 13 },
  aiRefreshBtn: {
    width: 28, height: 28, borderRadius: 14,
    backgroundColor: withAlpha(colors.primary, 0.10),
    alignItems: 'center', justifyContent: 'center',
  },
  showMoreBtn: {
    alignSelf: 'center',
    paddingVertical: 10, paddingHorizontal: 20,
    borderRadius: 18,
    backgroundColor: withAlpha(colors.primary, 0.10),
    marginTop: 4,
  },
  showMoreBtnText: { color: colors.textAccent, fontSize: 13, fontWeight: '600' },
  destAiBlock: { marginBottom: 16 },

  // Available place row
  availRow: {
    flexDirection: 'row', alignItems: 'center',
    paddingVertical: 10, gap: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  availThumb: { width: 44, height: 44, borderRadius: 10 },
  availInfo: { flex: 1 },
  availName: { color: colors.foreground, fontSize: 14, fontWeight: '500' },
  availDesc: { color: colors.muted, fontSize: 12, marginTop: 2 },
  addChip: {
    backgroundColor: withAlpha(colors.primary, 0.12),
    borderRadius: 20, paddingHorizontal: 12, paddingVertical: 6,
    borderWidth: 1, borderColor: withAlpha(colors.primary, 0.25),
  },
  addChipText: { fontSize: 12, fontWeight: '600', color: colors.textAccent },
  // Fixed decorative teal tint — matches the placeholder-icon accent, not theme-driven.
  addedBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    backgroundColor: withAlpha(ACCENT_TEAL, 0.08),
    borderRadius: 20, paddingHorizontal: 10, paddingVertical: 6,
  },
  addedBadgeText: { fontSize: 12, fontWeight: '600', color: colors.textAccent },

  // Place Detail Modal
  // Full-screen backdrop scrim behind the bottom sheet — universal UI
  // pattern, intentionally theme-independent.
  modalOverlay: {
    flex: 1, justifyContent: 'flex-end',
    backgroundColor: colors.overlayModal,
  },
  detailSheet: {
    backgroundColor: colors.background,
    borderTopLeftRadius: 24, borderTopRightRadius: 24,
    maxHeight: '90%',
    overflow: 'hidden',
  },
  handle: {
    width: 40, height: 4, borderRadius: 2,
    backgroundColor: withAlpha(colors.foreground, 0.2),
    alignSelf: 'center', marginTop: 12, marginBottom: 0,
  },
  placePhoto: { height: 180, marginHorizontal: 16, borderRadius: 16, marginTop: 12 },
  placePhotoPlaceholder: {
    height: 180, marginHorizontal: 16, borderRadius: 16, marginTop: 12,
    alignItems: 'center', justifyContent: 'center',
  },
  detailContent: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 32 },
  closeBtn: {
    position: 'absolute', right: 0, top: 0,
    width: 32, height: 32, borderRadius: 16,
    backgroundColor: withAlpha(colors.foreground, 0.12),
    alignItems: 'center', justifyContent: 'center',
  },
  detailName: {
    fontSize: 22, fontStyle: 'italic', fontWeight: '700',
    color: colors.foreground, paddingRight: 40, lineHeight: 28,
  },
  detailCategory: {
    fontSize: 13, color: colors.muted, marginTop: 2, marginBottom: 12,
  },
  detailDesc: {
    fontSize: 14, color: colors.muted, lineHeight: 20, marginBottom: 14,
  },
  detailRow: {
    flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginBottom: 12,
  },
  detailRowLabel: {
    fontSize: 10, fontWeight: '700', letterSpacing: 0.5,
    color: colors.muted, textTransform: 'uppercase',
  },
  detailRowValue: { fontSize: 14, color: colors.foreground, marginTop: 2 },
  detailActions: { flexDirection: 'row', gap: 10, marginBottom: 14, marginTop: 4 },
  detailActionBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    backgroundColor: withAlpha(colors.foreground, 0.08),
    borderRadius: 12, paddingVertical: 10,
  },
  detailActionText: { fontSize: 14, fontWeight: '600', color: colors.foreground },
  addActionBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    backgroundColor: colors.primary, borderRadius: 14,
    paddingVertical: 14, marginTop: 4,
  },
  addActionText: { fontSize: 15, fontWeight: '700', color: colors.textOnPrimary },
  removeActionBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    backgroundColor: withAlpha(colors.error, 0.12),
    borderRadius: 14, paddingVertical: 14, marginTop: 4,
    borderWidth: 1, borderColor: withAlpha(colors.error, 0.3),
  },
  removeActionText: { fontSize: 15, fontWeight: '700', color: colors.error },

  // Attachments
  attachSection: {
    marginTop: 12, marginBottom: 8,
    backgroundColor: withAlpha(colors.foreground, 0.04),
    borderRadius: 12, padding: 12, gap: 8,
  },
  attachSectionLabel: {
    fontSize: 10, fontWeight: '700', letterSpacing: 1,
    color: colors.muted, textTransform: 'uppercase', marginBottom: 4,
  },
  attachRow: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: withAlpha(colors.foreground, 0.06),
    borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8,
  },
  attachName: { flex: 1, fontSize: 13, color: colors.muted },
  attachRemove: { padding: 4 },

  // Top search (Google Places) — sits above both sections, unboxed, unlike
  // customSearchSection below (kept for its internal row/input/button
  // styles, which this reuses as-is).
  topSearchSection: {
    marginBottom: 16,
  },

  // Custom search
  // Fixed decorative teal tint for the panel background, matches the
  // placeholder-icon accent used elsewhere in this file — not theme-driven.
  customSearchSection: {
    marginBottom: 16,
    backgroundColor: withAlpha(ACCENT_TEAL, 0.06),
    borderRadius: 14, padding: 14,
    borderWidth: 1, borderColor: withAlpha(colors.primary, 0.12),
  },
  customSearchHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10,
  },
  customSearchTitle: {
    fontSize: 12, fontWeight: '700', letterSpacing: 0.5, color: colors.textAccent,
  },
  customSearchRow: {
    flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8,
  },
  customSearchInput: {
    flex: 1, backgroundColor: withAlpha(colors.foreground, 0.08),
    borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10,
    color: colors.foreground, fontSize: 14,
    borderWidth: 1, borderColor: withAlpha(colors.foreground, 0.1),
  },
  // Top search bar (used only in topSearchSection) — same input look as
  // customSearchInput, plus a leading icon inside the same bordered field.
  topSearchInputWrap: {
    flex: 1, flexDirection: 'row', alignItems: 'center',
    backgroundColor: withAlpha(colors.foreground, 0.08),
    borderRadius: 10, borderWidth: 1, borderColor: withAlpha(colors.foreground, 0.1),
  },
  topSearchInput: {
    backgroundColor: 'transparent', borderWidth: 0, paddingLeft: 8,
  },
  customSearchBtn: {
    backgroundColor: colors.primary, borderRadius: 10,
    paddingHorizontal: 14, paddingVertical: 10,
    alignItems: 'center', justifyContent: 'center',
  },
  customSearchBtnText: { fontSize: 13, fontWeight: '700', color: colors.textOnPrimary },
  customDestPicker: {
    flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 10,
  },
  customDestChip: {
    paddingHorizontal: 10, paddingVertical: 5,
    borderRadius: 20, backgroundColor: withAlpha(colors.foreground, 0.08),
    borderWidth: 1, borderColor: withAlpha(colors.foreground, 0.12),
  },
  // Fixed decorative teal border — matches the placeholder-icon accent, not theme-driven.
  customDestChipActive: {
    backgroundColor: withAlpha(colors.primary, 0.15),
    borderColor: withAlpha(ACCENT_TEAL, 0.5),
  },
  customDestChipText: { fontSize: 12, color: colors.muted },
  customDestChipTextActive: { color: colors.textAccent, fontWeight: '600' },
  customResultRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  customResultImg: { width: 44, height: 44, borderRadius: 8 },
  customResultName: { fontSize: 14, fontWeight: '500', color: colors.foreground },
  customResultAddr: { fontSize: 12, color: colors.muted, marginTop: 1 },
  customResultAddBtn: {
    width: 32, height: 32, borderRadius: 8,
    backgroundColor: colors.primary,
    alignItems: 'center', justifyContent: 'center',
  },
});
