import type { ThemeColorPalette } from '@/constants/theme';

/**
 * Shared native iOS form-sheet (UISheetPresentationController, via
 * expo-router/@react-navigation/native-stack) screen options — every bottom
 * sheet in the app should render `<Stack.Screen options={sheetScreenOptions(...)} />`
 * as its first child instead of hand-rolling `presentation`/`sheetAllowedDetents`/
 * etc. so they all look and behave consistently.
 *
 * `detents`:
 * - 'fitToContents' — short forms that size to their own content.
 * - [1] — full screen (search/keyboard-heavy sheets).
 * - [0.6, 1] — long-content sheets (detail views, lists) that start at 60%
 *   and can be dragged up to full height.
 */
export function sheetScreenOptions(
  colors: ThemeColorPalette,
  detents: 'fitToContents' | number[] = 'fitToContents',
) {
  return {
    ...staticSheetOptions(detents),
    contentStyle: { backgroundColor: colors.background },
  };
}

/**
 * Same as `sheetScreenOptions` but without a `colors`-dependent `contentStyle`
 * — for use in the root navigator's own static `<Stack.Screen options={...}/>`
 * declarations (`app/_layout.tsx`), which sit outside `ThemeProvider` and
 * can't call `useColors()`. React Navigation's native-stack resolves a
 * screen's presentation/animation from the STATIC options declared on the
 * navigator's own `<Stack.Screen>` at push time — a dynamically-rendered
 * `<Stack.Screen options={...}/>` from inside the pushed screen itself (the
 * pattern every route using `sheetScreenOptions` follows) is applied too
 * late to affect that initial push, so every sheet route also needs an
 * entry here using this helper.
 */
export function staticSheetOptions(detents: 'fitToContents' | number[] = 'fitToContents') {
  return {
    headerShown: false,
    presentation: 'formSheet' as const,
    sheetAllowedDetents: detents,
    sheetGrabberVisible: true,
    sheetCornerRadius: 24,
    sheetExpandsWhenScrolledToEdge: true,
    // A nested native <Modal> (date-picker spinner sheet, places-search
    // modal) opened from inside one of these screens can make
    // react-native-screens treat the formSheet as blurred; with the default
    // freeze-on-blur behavior that can tear down/remount the screen and
    // silently drop whatever state the user had just set (e.g. a picked
    // date or destination). Keeping it mounted avoids that state loss.
    freezeOnBlur: false,
  };
}
