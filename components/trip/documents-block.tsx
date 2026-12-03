import React, { useMemo, useState } from 'react';
import { View, Text, TouchableOpacity, Modal, TextInput, KeyboardAvoidingView, Platform, ScrollView, Alert, Image, ActivityIndicator, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as WebBrowser from 'expo-web-browser';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTripsStore } from '@/store/trips';
import { generateId } from '@/utils/trip-helpers';
import type { Document } from '@/types/voyage';
import { useTranslation } from '@/hooks/use-translation';
import type { Translations } from '@/i18n';
import { useColors } from '@/hooks/use-colors';
import { type ThemeColorPalette } from '@/constants/theme';
import { trpcVanilla } from '@/lib/trpc-vanilla';
import { getApiBaseUrl } from '@/constants/api';
import type { TripPermissions } from '@/hooks/use-trip-permissions';

async function uploadTripDocumentFile(params: {
  tripId: string;
  uri: string;
  fileName: string;
  contentType: string;
}): Promise<string> {
  const base64Data = await FileSystem.readAsStringAsync(params.uri, {
    encoding: FileSystem.EncodingType.Base64,
  });
  const result = await trpcVanilla.tripDocuments.upload.mutate({
    tripId: params.tripId,
    fileName: params.fileName,
    contentType: params.contentType,
    base64Data,
  });
  return `${getApiBaseUrl()}${result.url}`;
}

interface DocumentsBlockProps {
  tripId: string;
  documents: Document[];
  permissions: TripPermissions;
}

function withAlpha(hex: string, alpha: number): string {
  const a = Math.round(alpha * 255).toString(16).padStart(2, '0');
  return `${hex}${a}`;
}

// The 6 built-in categories, translated. `key` matches `Document['type']`.
function getDocCategories(t: Translations) {
  return [
    { key: 'passport', label: t.documents.categories.passport, icon: 'document-text' },
    { key: 'visa', label: t.documents.categories.visa, icon: 'card' },
    { key: 'ticket', label: t.documents.categories.ticket, icon: 'airplane' },
    { key: 'reservation', label: t.documents.categories.reservation, icon: 'bed' },
    { key: 'insurance', label: t.documents.categories.insurance, icon: 'shield-checkmark' },
    { key: 'other', label: t.documents.categories.other, icon: 'folder' },
  ];
}

// Any `doc.type` already in use by a real (non-aggregated) document that
// isn't one of the 6 built-in categories — i.e. a category the user created
// themselves while adding a document.
function getCustomCategories(documents: (Document & { _source?: string })[]): string[] {
  const builtIn = new Set(['passport', 'visa', 'ticket', 'reservation', 'insurance', 'other']);
  const custom = new Set<string>();
  documents.forEach((d) => {
    if (!d._source && d.type && !builtIn.has(d.type)) custom.add(d.type);
  });
  return Array.from(custom);
}

interface DocGroup {
  key: string;
  label: string;
  icon: string;
  docs: (Document & { _source?: string })[];
}

// Groups the (possibly aggregated-from-other-tabs) document list by category:
// documents aggregated from Transporte/Hospedagem/Lugares keep their own
// group (same as before, just labeled), while real trip documents group by
// their own type — one of the 6 built-in categories, or a custom one.
function groupDocuments(documents: (Document & { _source?: string })[], t: Translations): DocGroup[] {
  const fixedByKey = new Map(getDocCategories(t).map((c) => [c.key, c]));
  const groups = new Map<string, DocGroup>();
  const order: string[] = [];

  documents.forEach((doc) => {
    let key: string;
    let label: string;
    let icon: string;
    if (doc._source === 'transport') {
      key = '_transport'; label = t.transport.title; icon = 'airplane';
    } else if (doc._source === 'accommodation') {
      key = '_accommodation'; label = t.accommodation.title; icon = 'bed';
    } else if (doc._source === 'place') {
      key = '_place'; label = t.places.title; icon = 'map';
    } else if (fixedByKey.has(doc.type)) {
      const c = fixedByKey.get(doc.type)!;
      key = c.key; label = c.label; icon = c.icon;
    } else {
      key = doc.type || 'other';
      label = doc.type || t.documents.categories.other;
      icon = 'folder';
    }

    if (!groups.has(key)) {
      groups.set(key, { key, label, icon, docs: [] });
      order.push(key);
    }
    groups.get(key)!.docs.push(doc);
  });

  return order.map((k) => groups.get(k)!);
}

// ─── Add Document Modal ────────────────────────────────────────────────────────
// Form only — no longer shows the list of already attached documents.
// Shared by DocumentsBlock (Documentos tab) and DocumentsSummaryCard (Geral tab).

interface AddDocumentModalProps {
  tripId: string;
  customCategories: string[];
  visible: boolean;
  onClose: () => void;
}

function AddDocumentModal({ tripId, customCategories, visible, onClose }: AddDocumentModalProps) {
  const t = useTranslation();
  const colors = useColors();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const DOC_CATEGORIES = useMemo(() => getDocCategories(t), [t]);
  const addDocument = useTripsStore((s) => s.addDocument);
  const [docName, setDocName] = useState('');
  const [docType, setDocType] = useState<string>('other');
  const [showNewCategoryInput, setShowNewCategoryInput] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [showAttachOptions, setShowAttachOptions] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [attachedUrl, setAttachedUrl] = useState<string | null>(null);
  const [attachedPreviewUri, setAttachedPreviewUri] = useState<string | null>(null);
  const [attachedFileName, setAttachedFileName] = useState<string | null>(null);
  const [attachedIsImage, setAttachedIsImage] = useState(false);
  const insets = useSafeAreaInsets();

  const resetForm = () => {
    setDocName('');
    setDocType('other');
    setShowNewCategoryInput(false);
    setNewCategoryName('');
    setShowAttachOptions(false);
    setUploading(false);
    setAttachedUrl(null);
    setAttachedPreviewUri(null);
    setAttachedFileName(null);
    setAttachedIsImage(false);
  };

  const handleClose = () => {
    onClose();
    resetForm();
  };

  const handleAdd = async () => {
    if (!docName.trim() || uploading) return;
    const doc: Document = {
      id: generateId(),
      name: docName.trim(),
      type: docType,
      url: attachedUrl ?? undefined,
    };
    await addDocument(tripId, doc);
    onClose();
    resetForm();
  };

  const handleAttachedAsset = async (uri: string, fileName: string, contentType: string) => {
    setShowAttachOptions(false);
    setUploading(true);
    try {
      const url = await uploadTripDocumentFile({ tripId, uri, fileName, contentType });
      setAttachedUrl(url);
      setAttachedPreviewUri(uri);
      setAttachedFileName(fileName);
      setAttachedIsImage(contentType.startsWith('image/'));
      if (!docName.trim()) {
        setDocName(fileName.replace(/\.[^/.]+$/, ''));
      }
    } catch (err) {
      console.error('[DocumentsBlock] upload failed:', err);
      Alert.alert(t.common.error, t.documents.uploadError);
    } finally {
      setUploading(false);
    }
  };

  const handleTakePhoto = async () => {
    const { status } = await ImagePicker.requestCameraPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert(t.photos.permissionTitle ?? 'Permissão', t.photos.cameraPermission ?? 'Precisamos de acesso à câmera.');
      return;
    }
    const result = await ImagePicker.launchCameraAsync({ quality: 0.8 });
    if (!result.canceled && result.assets[0]) {
      const asset = result.assets[0];
      const contentType = asset.mimeType || 'image/jpeg';
      const fileName = asset.fileName || `photo-${Date.now()}.jpg`;
      await handleAttachedAsset(asset.uri, fileName, contentType);
    }
  };

  const handlePickFromGallery = async () => {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert(t.photos.permissionTitle ?? 'Permissão', t.photos.galleryPermission ?? 'Precisamos de acesso à galeria.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 });
    if (!result.canceled && result.assets[0]) {
      const asset = result.assets[0];
      const contentType = asset.mimeType || 'image/jpeg';
      const fileName = asset.fileName || `photo-${Date.now()}.jpg`;
      await handleAttachedAsset(asset.uri, fileName, contentType);
    }
  };

  const handlePickFile = async () => {
    setShowAttachOptions(false);
    const result = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true });
    if (!result.canceled && result.assets[0]) {
      const asset = result.assets[0];
      const contentType = asset.mimeType || 'application/octet-stream';
      await handleAttachedAsset(asset.uri, asset.name, contentType);
    }
  };

  const handleRemoveAttachment = () => {
    setAttachedUrl(null);
    setAttachedPreviewUri(null);
    setAttachedFileName(null);
    setAttachedIsImage(false);
  };

  const confirmNewCategory = () => {
    const name = newCategoryName.trim();
    if (!name) return;
    setDocType(name);
    setShowNewCategoryInput(false);
    setNewCategoryName('');
  };

  return (
    <Modal visible={visible} transparent animationType="slide">
      <KeyboardAvoidingView
        style={{ flex: 1, justifyContent: 'flex-end' }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: colors.overlayModal }}>
          <View
            style={{
              backgroundColor: colors.background,
              borderTopLeftRadius: 28,
              borderTopRightRadius: 28,
              padding: 24,
              paddingBottom: insets.bottom + 24,
              maxHeight: '90%',
            }}
          >
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
              <Text style={{ fontSize: 22, fontFamily: 'serif', fontStyle: 'italic', color: colors.foreground }}>
                {t.documents.title}
              </Text>
              <TouchableOpacity onPress={handleClose}>
                <Ionicons name="close-circle" size={26} color={colors.foreground} />
              </TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              <Text style={{ color: colors.muted, fontSize: 11, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 8 }}>
                {t.common.type ?? 'Tipo'}
              </Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: showNewCategoryInput ? 8 : 12 }}>
                {DOC_CATEGORIES.map((c) => (
                  <TouchableOpacity
                    key={c.key}
                    onPress={() => setDocType(c.key)}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 6,
                      paddingHorizontal: 12,
                      paddingVertical: 8,
                      borderRadius: 20,
                      backgroundColor: docType === c.key ? colors.primary : colors.surface,
                    }}
                  >
                    <Ionicons name={c.icon as any} size={14} color={docType === c.key ? colors.textOnPrimary : colors.foreground} />
                    <Text style={{ fontSize: 12, color: docType === c.key ? colors.textOnPrimary : colors.foreground }}>{c.label}</Text>
                  </TouchableOpacity>
                ))}
                {customCategories.map((name) => (
                  <TouchableOpacity
                    key={name}
                    onPress={() => setDocType(name)}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 6,
                      paddingHorizontal: 12,
                      paddingVertical: 8,
                      borderRadius: 20,
                      backgroundColor: docType === name ? colors.primary : colors.surface,
                    }}
                  >
                    <Ionicons name="folder" size={14} color={docType === name ? colors.textOnPrimary : colors.foreground} />
                    <Text style={{ fontSize: 12, color: docType === name ? colors.textOnPrimary : colors.foreground }}>{name}</Text>
                  </TouchableOpacity>
                ))}
                {!showNewCategoryInput && (
                  <TouchableOpacity
                    onPress={() => setShowNewCategoryInput(true)}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 6,
                      paddingHorizontal: 12,
                      paddingVertical: 8,
                      borderRadius: 20,
                      borderWidth: 1,
                      borderColor: withAlpha(colors.primary, 0.35),
                      borderStyle: 'dashed',
                    }}
                  >
                    <Ionicons name="add" size={14} color={colors.primary} />
                    <Text style={{ fontSize: 12, color: colors.primary, fontWeight: '500' }}>{t.documents.newCategory}</Text>
                  </TouchableOpacity>
                )}
              </View>

              {showNewCategoryInput && (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                  <TextInput
                    value={newCategoryName}
                    onChangeText={setNewCategoryName}
                    placeholder={t.documents.newCategoryPlaceholder}
                    placeholderTextColor={colors.muted}
                    autoFocus
                    style={[styles.formInput, { flex: 1, marginBottom: 0 }]}
                    onSubmitEditing={confirmNewCategory}
                  />
                  <TouchableOpacity onPress={confirmNewCategory}>
                    <Ionicons name="checkmark-circle" size={28} color={colors.primary} />
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => { setShowNewCategoryInput(false); setNewCategoryName(''); }}>
                    <Ionicons name="close-circle" size={28} color={colors.muted} />
                  </TouchableOpacity>
                </View>
              )}

              <TextInput
                value={docName}
                onChangeText={setDocName}
                placeholder={t.documents.namePlaceholder}
                placeholderTextColor={colors.muted}
                style={styles.formInput}
              />

              {/* Attach photo/file */}
              {uploading ? (
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 10,
                    borderRadius: 12,
                    paddingVertical: 14,
                    paddingHorizontal: 16,
                    backgroundColor: withAlpha(colors.primary, 0.08),
                    marginBottom: 12,
                  }}
                >
                  <ActivityIndicator size="small" color={colors.primary} />
                  <Text style={{ color: colors.foreground, fontSize: 13 }}>{t.documents.uploading}</Text>
                </View>
              ) : attachedUrl ? (
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 10,
                    borderRadius: 12,
                    padding: 10,
                    backgroundColor: colors.surface,
                    marginBottom: 12,
                  }}
                >
                  {attachedIsImage && attachedPreviewUri ? (
                    <Image source={{ uri: attachedPreviewUri }} style={{ width: 44, height: 44, borderRadius: 8 }} />
                  ) : (
                    <View
                      style={{
                        width: 44,
                        height: 44,
                        borderRadius: 8,
                        backgroundColor: withAlpha(colors.primary, 0.1),
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Ionicons name="document-text" size={22} color={colors.primary} />
                    </View>
                  )}
                  <Text style={{ color: colors.foreground, fontSize: 13, flex: 1 }} numberOfLines={1}>
                    {attachedFileName}
                  </Text>
                  <TouchableOpacity onPress={handleRemoveAttachment}>
                    <Ionicons name="close-circle" size={22} color={colors.error} />
                  </TouchableOpacity>
                </View>
              ) : (
                <>
                  <TouchableOpacity
                    onPress={() => setShowAttachOptions((v) => !v)}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 8,
                      borderWidth: 1,
                      borderColor: withAlpha(colors.primary, 0.35),
                      borderStyle: 'dashed',
                      borderRadius: 12,
                      paddingVertical: 12,
                      paddingHorizontal: 16,
                      backgroundColor: withAlpha(colors.primary, 0.06),
                      marginBottom: showAttachOptions ? 8 : 12,
                    }}
                  >
                    <Ionicons name="attach-outline" size={16} color={colors.primary} />
                    <Text style={{ fontSize: 13, color: colors.primary, fontWeight: '500' }}>
                      {t.documents.attachFileOrPhoto}
                    </Text>
                  </TouchableOpacity>

                  {showAttachOptions && (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
                      <TouchableOpacity
                        onPress={handleTakePhoto}
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 6,
                          paddingVertical: 8,
                          paddingHorizontal: 12,
                          borderRadius: 20,
                          backgroundColor: withAlpha(colors.foreground, 0.08),
                        }}
                      >
                        <Ionicons name="camera-outline" size={15} color={colors.foreground} />
                        <Text style={{ fontSize: 12, color: colors.foreground, fontWeight: '500' }}>
                          {t.documents.takePhoto}
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={handlePickFromGallery}
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 6,
                          paddingVertical: 8,
                          paddingHorizontal: 12,
                          borderRadius: 20,
                          backgroundColor: withAlpha(colors.foreground, 0.08),
                        }}
                      >
                        <Ionicons name="images-outline" size={15} color={colors.foreground} />
                        <Text style={{ fontSize: 12, color: colors.foreground, fontWeight: '500' }}>
                          {t.documents.chooseFromGallery}
                        </Text>
                      </TouchableOpacity>
                      {Platform.OS !== 'web' && (
                        <TouchableOpacity
                          onPress={handlePickFile}
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 6,
                            paddingVertical: 8,
                            paddingHorizontal: 12,
                            borderRadius: 20,
                            backgroundColor: withAlpha(colors.foreground, 0.08),
                          }}
                        >
                          <Ionicons name="document-outline" size={15} color={colors.foreground} />
                          <Text style={{ fontSize: 12, color: colors.foreground, fontWeight: '500' }}>
                            {t.documents.chooseFile}
                          </Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  )}
                </>
              )}

              <TouchableOpacity
                onPress={handleAdd}
                activeOpacity={0.7}
                disabled={uploading}
                style={{
                  backgroundColor: colors.primary,
                  borderRadius: 16,
                  paddingVertical: 16,
                  alignItems: 'center',
                  opacity: uploading ? 0.6 : 1,
                }}
              >
                <Text style={{ color: colors.textOnPrimary, fontWeight: '600', fontSize: 16 }}>{t.documents.addDocument}</Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// ─── Full Block (Documentos tab) ───────────────────────────────────────────────
// Documents grouped by category, each group with a title and its list.

export function DocumentsBlock({ tripId, documents, permissions }: DocumentsBlockProps) {
  const canEdit = permissions.canEdit;
  const t = useTranslation();
  const colors = useColors();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const removeDocument = useTripsStore((s) => s.removeDocument);
  const [showModal, setShowModal] = useState(false);

  const customCategories = useMemo(() => getCustomCategories(documents), [documents]);
  const groups = useMemo(() => groupDocuments(documents, t), [documents, t]);

  const handleOpenDoc = (doc: Document) => {
    if (doc.url) {
      WebBrowser.openBrowserAsync(doc.url, {
        presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET,
      }).catch(() =>
        Alert.alert(t.common.error, t.documentsExtra.openError)
      );
    } else {
      Alert.alert(t.documents.noUrl, t.documents.noUrl);
    }
  };

  return (
    <View>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Ionicons name="document-text-outline" size={16} color={colors.textAccent} />
          <Text style={{ color: colors.foreground, fontSize: 12, fontWeight: '700', letterSpacing: 1.5, textTransform: 'uppercase' }}>
            {t.documents.title}
          </Text>
        </View>
        {canEdit && (
          <TouchableOpacity onPress={() => setShowModal(true)} style={[styles.addBtn, styles.addBtnFullPage]}>
            <Ionicons name="add" size={16} color={colors.textAccent} />
            <Text style={styles.addBtnText}>{t.common.add}</Text>
          </TouchableOpacity>
        )}
      </View>

      {documents.length === 0 ? (
        canEdit ? (
          <TouchableOpacity onPress={() => setShowModal(true)}>
            <Text style={{ color: colors.muted, fontSize: 13 }}>{t.documents.noDocuments}</Text>
          </TouchableOpacity>
        ) : (
          <Text style={{ color: colors.muted, fontSize: 13 }}>{t.documents.noDocuments}</Text>
        )
      ) : (
        groups.map((group) => (
          <View key={group.key} style={styles.groupCard}>
            <View style={styles.groupHeader}>
              <Ionicons name={group.icon as any} size={14} color={colors.textAccent} />
              <Text style={styles.groupTitle}>{group.label.toUpperCase()}</Text>
            </View>
            {group.docs.map((doc, i) => (
              <TouchableOpacity
                key={doc.id}
                onPress={() => handleOpenDoc(doc)}
                activeOpacity={0.7}
                style={[styles.docRow, i > 0 && styles.docRowDivider]}
              >
                <Text style={{ color: colors.foreground, flex: 1, fontSize: 14 }} numberOfLines={1}>{doc.name}</Text>
                {doc.url ? (
                  <Ionicons name="open-outline" size={14} color={withAlpha(colors.primary, 0.7)} />
                ) : null}
                {canEdit && !('_source' in doc) && (
                  <TouchableOpacity onPress={(e) => { e.stopPropagation?.(); removeDocument(tripId, doc.id); }}>
                    <Ionicons name="trash-outline" size={14} color={colors.muted} />
                  </TouchableOpacity>
                )}
              </TouchableOpacity>
            ))}
          </View>
        ))
      )}

      <AddDocumentModal
        tripId={tripId}
        customCategories={customCategories}
        visible={showModal}
        onClose={() => setShowModal(false)}
      />
    </View>
  );
}

// ─── Summary Card (Geral tab) ───────────────────────────────────────────────────
// Shows only category + count per group (e.g. "Passagem · 2"), reusing the same
// grouping and the same "Adicionar documento" modal — no duplicated logic.

interface DocumentsSummaryCardProps extends DocumentsBlockProps {
  onPress: () => void;
}

export function DocumentsSummaryCard({ tripId, documents, permissions, onPress }: DocumentsSummaryCardProps) {
  const canEdit = permissions.canEdit;
  const t = useTranslation();
  const colors = useColors();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [showModal, setShowModal] = useState(false);

  const customCategories = useMemo(() => getCustomCategories(documents), [documents]);
  const groups = useMemo(() => groupDocuments(documents, t), [documents, t]);

  return (
    <TouchableOpacity activeOpacity={0.7} onPress={onPress} style={styles.card}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: documents.length > 0 ? 12 : 0 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Ionicons name="document-text-outline" size={16} color={colors.textAccent} />
          <Text style={{ color: colors.foreground, fontSize: 12, fontWeight: '700', letterSpacing: 1.5, textTransform: 'uppercase' }}>
            {t.documents.title}
          </Text>
        </View>
        {canEdit && (
          <TouchableOpacity onPress={() => setShowModal(true)} style={styles.addBtn}>
            <Ionicons name="add" size={14} color={colors.textAccent} />
            <Text style={styles.addBtnText}>{t.common.add}</Text>
          </TouchableOpacity>
        )}
      </View>

      {documents.length === 0 ? (
        <Text style={{ color: colors.muted, fontSize: 13 }}>{t.documents.noDocuments}</Text>
      ) : (
        groups.map((group) => (
          <View key={group.key} style={styles.summaryRow}>
            <Ionicons name={group.icon as any} size={15} color={colors.muted} />
            <Text style={styles.summaryRowText}>{group.label} · {group.docs.length}</Text>
          </View>
        ))
      )}

      <AddDocumentModal
        tripId={tripId}
        customCategories={customCategories}
        visible={showModal}
        onClose={() => setShowModal(false)}
      />
    </TouchableOpacity>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const createStyles = (colors: ThemeColorPalette) => StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: 20,
    padding: 16,
    marginBottom: 12,
  },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: withAlpha(colors.primary, 0.15),
    borderRadius: 20,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  addBtnText: { color: colors.textAccent, fontSize: 12, fontWeight: '600' },
  // Matches the Fotos tab's add button exactly (same style/position/size),
  // used only on the full-page Documentos tab (DocumentsBlock), not the
  // Geral tab summary card.
  addBtnFullPage: {
    borderRadius: 12,
    paddingVertical: 5,
  },
  groupCard: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    padding: 14,
    marginBottom: 10,
  },
  groupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  groupTitle: {
    color: colors.foreground,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1,
  },
  docRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
  },
  docRowDivider: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 4,
  },
  summaryRowText: {
    color: colors.foreground,
    fontSize: 14,
  },
  formInput: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: colors.foreground,
    fontSize: 15,
    marginBottom: 12,
  },
});
