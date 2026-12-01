/**
 * Shared layout primitives for the native iOS form sheets
 * (`presentation: 'formSheet'`, see utils/sheet-presentation.ts).
 *
 * Every form sheet is built from the same three parts, in this order:
 *
 *   <SheetView>                 // flex:1 + the sheet's background
 *     <SheetTitle>…</SheetTitle>
 *     <SheetBody>…fields…</SheetBody>     // the ONLY growing part
 *     <SheetFooter>…primary button…</SheetFooter>
 *   </SheetView>
 *
 * A `fitToContents` sheet (sized by UIKit from its own content — see
 * `utils/sheet-presentation.ts`) cannot host the `flex: 1` `SheetBody`/
 * `SheetFooter` pair, since there is no fixed height for them to resolve
 * against. It uses `SheetContent` instead, as a single plain body below
 * `SheetTitle`, with any primary action as the content's last child:
 *
 *   <SheetView>
 *     <SheetTitle>…</SheetTitle>
 *     <SheetContent>…fields…[primary button]</SheetContent>
 *   </SheetView>
 *
 * Why this exists rather than each sheet hand-rolling it:
 *
 * 1. `SheetBody` always carries an explicit `flex: 1`. A bare
 *    `<ScrollView>` dropped in next to fixed-height siblings inside a
 *    `flex: 1` column is what broke "Editar Destinos": the scroll area ended
 *    up with a frame that didn't account for the header above it, so the
 *    destination list was drawn on top of the sheet's own title. An explicit
 *    `flex: 1` gives the scroll area a definite height that can't be
 *    resolved against a stale container size.
 *
 * 2. `contentInsetAdjustmentBehavior="never"`: a sheet is not a full screen,
 *    so UIKit must not add its own content insets on top of the padding
 *    below.
 *
 * 3. `SheetFooter` pins the primary action just above the home indicator
 *    with the same horizontal margin as the fields, instead of letting it
 *    float wherever the content happens to end — which, in a sheet with a
 *    fixed detent and a short form, left a large dead area underneath it.
 */

import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import type { ScrollViewProps, StyleProp, TextStyle, ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/hooks/use-colors';

/** Horizontal margin shared by the title, the fields and the footer button. */
export const SHEET_GUTTER = 24;

/** Fixed space below the grabber, before the title — same on every sheet. */
const SHEET_TITLE_TOP_GAP = 24;

export function SheetView({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const colors = useColors();
  return <View style={[{ flex: 1, backgroundColor: colors.background }, style]}>{children}</View>;
}

export function SheetTitle({ children, style }: { children: React.ReactNode; style?: StyleProp<TextStyle> }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  return (
    <Text
      numberOfLines={2}
      style={[
        {
          fontSize: 22,
          fontStyle: 'italic',
          fontFamily: 'serif',
          fontWeight: '600',
          color: colors.foreground,
          paddingHorizontal: SHEET_GUTTER,
          // `insets.top` is 0 while the sheet sits at a partial detent and
          // becomes the status-bar/notch height once it's expanded to its
          // full-screen ([…, 1]) detent — without adding it here the title
          // ends up drawn under the status bar, or jammed against the
          // grabber, at that detent.
          paddingTop: insets.top + SHEET_TITLE_TOP_GAP,
          paddingBottom: 16,
        },
        style,
      ]}
    >
      {children}
    </Text>
  );
}

export function SheetBody({
  children,
  contentContainerStyle,
  ...rest
}: ScrollViewProps & { children: React.ReactNode }) {
  return (
    <ScrollView
      style={{ flex: 1 }}
      contentContainerStyle={[
        { paddingHorizontal: SHEET_GUTTER, paddingBottom: 16 },
        contentContainerStyle,
      ]}
      contentInsetAdjustmentBehavior="never"
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      {...rest}
    >
      {children}
    </ScrollView>
  );
}

export function SheetFooter({
  children,
  divider = true,
  style,
}: {
  children: React.ReactNode;
  /** Hairline separating the footer from the scrolling content above it. */
  divider?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  return (
    <View
      style={[
        {
          paddingHorizontal: SHEET_GUTTER,
          paddingTop: 12,
          // Clear the home indicator; the 16 floor keeps a sensible margin on
          // devices that report no bottom inset at all.
          paddingBottom: Math.max(insets.bottom, 16),
          backgroundColor: colors.background,
          borderTopWidth: divider ? StyleSheet.hairlineWidth : 0,
          borderTopColor: colors.border,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

/**
 * Bottom padding for a sheet that has no `SheetFooter` (a `fitToContents`
 * sheet whose own content already ends near the base): clears the home
 * indicator so the last row/button isn't sitting on top of it.
 */
export function useSheetBottomPadding(minimum = 16): number {
  const insets = useSafeAreaInsets();
  return Math.max(insets.bottom, minimum);
}

/**
 * Body for a `fitToContents` sheet, below `SheetTitle`. Unlike `SheetBody`
 * this is a plain `View`, not a `ScrollView` with `flex: 1` — a
 * `fitToContents` sheet is sized by UIKit FROM this content, so there is
 * nothing for a `flex: 1`/scrolling box to resolve its own height against.
 * Any primary action belongs as the last child here (there is no
 * `SheetFooter` on this kind of sheet either, for the same reason).
 */
export function SheetContent({
  children,
  style,
  minBottomPadding = 16,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  minBottomPadding?: number;
}) {
  const bottomPad = useSheetBottomPadding(minBottomPadding);
  return (
    <View style={[{ paddingHorizontal: SHEET_GUTTER, paddingBottom: bottomPad }, style]}>
      {children}
    </View>
  );
}
