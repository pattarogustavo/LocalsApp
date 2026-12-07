import React from 'react';
import {
  Modal,
  View,
  Text,
  Image,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useColors } from '@/hooks/use-colors';
import { useTranslation } from '@/hooks/use-translation';
import { useAuthStore } from '@/store/auth';
import { trpc } from '@/lib/trpc';
import type { ThemeColorPalette } from '@/constants/theme';

export interface CoverCandidate {
  id: string;
  url: string;
  source: 'unsplash' | 'google';
  width?: number;
  height?: number;
  attribution: { name: string; url?: string };
  unsplash?: { photoId: string; downloadLocation: string };
  google?: { placeId: string; photoReference: string };
}

interface CoverPickerSheetProps {
  visible: boolean;
  onClose: () => void;
  destinationName: string;
  country?: string;
  countryCode?: string;
  lat?: number;
  lng?: number;
  hasCustomCover: boolean;
  onPickCandidate: (candidate: CoverCandidate) => void;
  onOpenCamera: () => void;
  onChooseGallery: () => void;
  onRevert: () => void;
}

export function CoverPickerSheet({
  visible,
  onClose,
  destinationName,
  country,
  countryCode,
  lat,
  lng,
  hasCustomCover,
  onPickCandidate,
  onOpenCamera,
  onChooseGallery,
  onRevert,
}: CoverPickerSheetProps) {
  const insets = useSafeAreaInsets();
  const colors = useColors();
  const styles = React.useMemo(() => createStyles(colors), [colors]);
  const t = useTranslation();
  const language = useAuthStore((s) => s.preferredLanguage);

  const suggestionsQuery = trpc.places.getCoverSuggestions.useQuery(
    { destinationName, country, countryCode, lat, lng, language },
    { enabled: visible && !!destinationName, staleTime: 1000 * 60 * 60 }
  );

  const candidates = suggestionsQuery.data?.candidates ?? [];

  return (
    <Modal visible={visible} animationType="slide" transparent presentationStyle="overFullScreen" onRequestClose={onClose}>
      <View style={[styles.overlay, { backgroundColor: colors.overlayModal }]}>
        <View style={[styles.sheet, { backgroundColor: colors.background, paddingBottom: insets.bottom + 16 }]}>
          <View style={[styles.handle, { backgroundColor: colors.border }]} />

          <View style={styles.headerRow}>
            <Text style={[styles.title, { color: colors.foreground }]}>{t.trip.coverPickerTitle}</Text>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Ionicons name="close" size={22} color={colors.foreground} />
            </TouchableOpacity>
          </View>

          <ScrollView showsVerticalScrollIndicator={false} style={{ maxHeight: 420 }}>
            <Text style={[styles.sectionLabel, { color: colors.muted }]}>{t.trip.coverPickerSuggestions}</Text>

            {suggestionsQuery.isLoading && (
              <View style={{ paddingVertical: 24, alignItems: 'center' }}>
                <ActivityIndicator color={colors.primary} />
                <Text style={{ color: colors.muted, marginTop: 8, fontSize: 13 }}>{t.trip.coverPickerLoading}</Text>
              </View>
            )}

            {!suggestionsQuery.isLoading && candidates.length === 0 && (
              <Text style={{ color: colors.muted, fontSize: 13, paddingVertical: 16 }}>{t.trip.coverPickerEmpty}</Text>
            )}

            <View style={styles.grid}>
              {candidates.map((candidate) => (
                <TouchableOpacity
                  key={candidate.id}
                  style={styles.gridItem}
                  onPress={() => onPickCandidate(candidate)}
                  activeOpacity={0.85}
                >
                  <Image source={{ uri: candidate.url }} style={styles.gridImage} />
                  <View style={styles.attributionBadge}>
                    <Text style={styles.attributionText} numberOfLines={1}>
                      {t.trip.coverPickerPhotoBy.replace('{name}', candidate.attribution.name)}
                    </Text>
                  </View>
                </TouchableOpacity>
              ))}
            </View>
          </ScrollView>

          <View style={[styles.divider, { backgroundColor: colors.border }]} />

          <TouchableOpacity style={styles.actionRow} onPress={onChooseGallery}>
            <Ionicons name="images-outline" size={20} color={colors.foreground} />
            <Text style={[styles.actionLabel, { color: colors.foreground }]}>{t.trip.coverPickerUseMyPhoto}</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.actionRow} onPress={onOpenCamera}>
            <Ionicons name="camera-outline" size={20} color={colors.foreground} />
            <Text style={[styles.actionLabel, { color: colors.foreground }]}>{t.trip.coverMenuOpenCamera}</Text>
          </TouchableOpacity>

          {hasCustomCover && (
            <TouchableOpacity style={styles.actionRow} onPress={onRevert}>
              <Ionicons name="arrow-undo-outline" size={20} color={colors.error} />
              <Text style={[styles.actionLabel, { color: colors.error }]}>{t.trip.coverMenuRevertOriginal}</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    </Modal>
  );
}

function createStyles(colors: ThemeColorPalette) {
  return StyleSheet.create({
    overlay: { flex: 1, justifyContent: 'flex-end' },
    sheet: {
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      paddingTop: 10,
      paddingHorizontal: 20,
    },
    handle: { width: 36, height: 4, borderRadius: 2, alignSelf: 'center', marginBottom: 12 },
    headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
    title: { fontSize: 17, fontWeight: '700' },
    closeBtn: { padding: 4 },
    sectionLabel: { fontSize: 12, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.4, marginTop: 8, marginBottom: 10 },
    grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, paddingBottom: 12 },
    gridItem: { width: '31%', aspectRatio: 1, borderRadius: 12, overflow: 'hidden', position: 'relative' },
    gridImage: { width: '100%', height: '100%' },
    attributionBadge: {
      position: 'absolute', bottom: 4, left: 4, right: 4,
      backgroundColor: 'rgba(0,0,0,0.45)', borderRadius: 6, paddingHorizontal: 5, paddingVertical: 2,
    },
    attributionText: { color: '#fff', fontSize: 9 },
    divider: { height: 1, marginVertical: 8 },
    actionRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12 },
    actionLabel: { fontSize: 15, fontWeight: '500' },
  });
}
