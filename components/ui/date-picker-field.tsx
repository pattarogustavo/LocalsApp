/**
 * DatePickerField
 *
 * A pressable field that opens a native date picker (iOS spinner / Android calendar).
 * On web it falls back to a plain text input.
 *
 * Usage:
 *   <DatePickerField
 *     label="DATA DO VOO"
 *     value={date}          // Date | null
 *     onChange={setDate}    // (d: Date) => void
 *     minimumDate={new Date()}
 *   />
 */

import DateTimePicker from '@react-native-community/datetimepicker';
import { Ionicons } from '@expo/vector-icons';
import React, { useMemo, useState } from 'react';
import { useTranslation } from '@/hooks/use-translation';
import { useAuthStore } from '@/store/auth';
import { toDateLocale } from '@/utils/date-locale';
import { useColors } from '@/hooks/use-colors';
import { type ThemeColorPalette } from '@/constants/theme';
import {
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

function withAlpha(hex: string, alpha: number): string {
  const a = Math.round(alpha * 255).toString(16).padStart(2, '0');
  return `${hex}${a}`;
}

interface DatePickerFieldProps {
  label?: string;
  value: Date | null;
  onChange: (date: Date) => void;
  minimumDate?: Date;
  maximumDate?: Date;
  hint?: string;
  /** Compact mode: no label, smaller height — for inline use */
  compact?: boolean;
}

function formatDisplay(date: Date | null, locale: string): string {
  if (!date) return '';
  return date.toLocaleDateString(locale, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function DatePickerField({
  label,
  value,
  onChange,
  minimumDate,
  maximumDate,
  hint,
  compact = false,
}: DatePickerFieldProps) {
  const t = useTranslation();
  const colors = useColors();
  const styles = useMemo(() => createStyles(colors), [colors]);
  // Derived from the language the user actually picked. This used to be
  // inferred by string-matching `t.common.today`, which only recognised
  // pt/en/es and silently formatted fr/de/it dates as pt-BR.
  const locale = toDateLocale(useAuthStore((s) => s.preferredLanguage));
  const [showPicker, setShowPicker] = useState(false);
  // Temporary date while the iOS spinner is open (confirm on "Done")
  const [tempDate, setTempDate] = useState<Date>(value ?? new Date());

  // ── Web fallback ──────────────────────────────────────────────────────────
  if (Platform.OS === 'web') {
    const webValue = value
      ? value.toISOString().split('T')[0]
      : '';
    return (
      <View style={compact ? undefined : { marginBottom: 14 }}>
        {label ? <Text style={styles.label}>{label}</Text> : null}
        <TextInput
          value={webValue}
          onChangeText={(v) => {
            const d = new Date(v);
            if (!isNaN(d.getTime())) onChange(d);
          }}
          placeholder="AAAA-MM-DD"
          placeholderTextColor={colors.muted}
          style={[styles.field, compact && styles.fieldCompact]}
        />
        {hint ? <Text style={styles.hint}>{hint}</Text> : null}
      </View>
    );
  }

  // ── iOS ───────────────────────────────────────────────────────────────────
  if (Platform.OS === 'ios') {
    return (
      <View style={compact ? undefined : { marginBottom: 14 }}>
        {label ? <Text style={styles.label}>{label}</Text> : null}
        <TouchableOpacity
          style={[styles.field, compact && styles.fieldCompact]}
          onPress={() => { setTempDate(value ?? new Date()); setShowPicker(true); }}
          activeOpacity={0.75}
        >
          <Ionicons name="calendar-outline" size={15} color={withAlpha(colors.textAccent, 0.7)} />
          <Text style={[styles.fieldText, !value && styles.placeholder]}>
            {value ? formatDisplay(value, locale) : t.common.selectDate || 'Selecionar data'}
          </Text>
        </TouchableOpacity>
        {hint ? <Text style={styles.hint}>{hint}</Text> : null}

        {/* iOS: modal sheet with spinner + Done button */}
        <Modal visible={showPicker} transparent animationType="slide">
          <Pressable style={styles.iosOverlay} onPress={() => setShowPicker(false)} />
          <View style={styles.iosSheet}>
            <View style={styles.iosSheetHeader}>
              <TouchableOpacity onPress={() => setShowPicker(false)}>
                <Text style={styles.iosCancelText}>{t.common.cancel}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => {
                  // Close first, apply the value on the next tick — calling
                  // onChange synchronously here can race with this Modal's
                  // own dismiss when it's nested inside a native formSheet
                  // screen, and the parent re-render can land mid-dismiss
                  // and get dropped visually.
                  setShowPicker(false);
                  setTimeout(() => onChange(tempDate), 50);
                }}
              >
                <Text style={styles.iosDoneText}>{t.common.confirm}</Text>
              </TouchableOpacity>
            </View>
            <DateTimePicker
              value={tempDate}
              mode="date"
              display="spinner"
              onChange={(_, d) => { if (d) setTempDate(d); }}
              minimumDate={minimumDate}
              maximumDate={maximumDate}
              locale={locale}
              style={styles.iosPicker}
              textColor={colors.foreground}
            />
          </View>
        </Modal>
      </View>
    );
  }

  // ── Android ───────────────────────────────────────────────────────────────
  return (
    <View style={compact ? undefined : { marginBottom: 14 }}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      <TouchableOpacity
        style={[styles.field, compact && styles.fieldCompact]}
        onPress={() => setShowPicker(true)}
        activeOpacity={0.75}
      >
        <Ionicons name="calendar-outline" size={15} color={withAlpha(colors.textAccent, 0.7)} />
        <Text style={[styles.fieldText, !value && styles.placeholder]}>
          {value ? formatDisplay(value, locale) : t.common.selectDate || 'Selecionar data'}
        </Text>
      </TouchableOpacity>
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}

      {showPicker && (
        <DateTimePicker
          value={value ?? new Date()}
          mode="date"
          display="calendar"
          onChange={(_, d) => {
            setShowPicker(false);
            if (d) onChange(d);
          }}
          minimumDate={minimumDate}
          maximumDate={maximumDate}
        />
      )}
    </View>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const createStyles = (colors: ThemeColorPalette) => StyleSheet.create({
  label: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.5,
    color: colors.muted,
    marginBottom: 6,
  },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: withAlpha(colors.foreground, 0.07),
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 13,
    borderWidth: 1,
    borderColor: withAlpha(colors.foreground, 0.08),
  },
  fieldCompact: {
    // Matches the day-stepper and destination-input fields it sits next to
    // in the "Nova Viagem" sheet (create-trip-sheet.tsx) — same background,
    // border and height so the row reads as one consistent set of fields.
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: 12,
    height: 52,
    paddingVertical: 0,
  },
  fieldText: {
    fontSize: 15,
    color: colors.foreground,
    flex: 1,
  },
  placeholder: {
    color: colors.muted,
    fontSize: 14,
  },
  hint: {
    fontSize: 11,
    color: colors.muted,
    marginTop: 4,
  },

  // iOS modal
  iosOverlay: {
    flex: 1,
    backgroundColor: colors.overlayModal,
  },
  iosSheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingBottom: 32,
    alignItems: 'stretch',
  },
  iosSheetHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: withAlpha(colors.foreground, 0.08),
  },
  iosCancelText: {
    fontSize: 15,
    color: colors.muted,
  },
  iosDoneText: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textAccent,
  },
  iosPicker: {
    height: 200,
    width: '100%',
    alignSelf: 'center',
  },
});
