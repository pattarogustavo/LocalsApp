/**
 * Shared native iOS form-sheet (UISheetPresentationController, via
 * expo-router/@react-navigation/native-stack) screen options.
 *
 * These are declared ONCE per route, statically, on the root navigator's own
 * `<Stack.Screen>` in `app/_layout.tsx`. Sheet routes must NOT re-declare
 * them from inside the pushed screen:
 *
 * - React Navigation resolves a screen's presentation/detents from the static
 *   options at push time, so an in-screen `<Stack.Screen options={...}/>`
 *   arrives too late to affect the push at all; and
 * - because such an in-screen declaration builds a fresh options object on
 *   every render, it re-applies `sheetAllowedDetents`/`contentStyle` to the
 *   live, already-presented sheet on every re-render, re-entering UIKit's
 *   detent machinery while the sheet is on screen. That is a good way to end
 *   up with a stale native frame, which is how "Editar Destinos" came to draw
 *   its destination list on top of its own title.
 *
 * A sheet route paints its own background (see components/ui/sheet-layout.tsx)
 * instead of relying on a theme-dependent `contentStyle`, which is what used
 * to force the per-render declaration.
 *
 * `detents`:
 * - 'fitToContents' — short forms that size to their own content. Such a
 *   screen's content must NOT contain a `flex: 1` wrapper or a ScrollView
 *   that sizes itself from the sheet: UIKit derives the sheet height FROM the
 *   content, so there is nothing for `flex: 1` to resolve against.
 * - [0.6, 1] / [0.85, 1] etc. — a definite fraction of the screen; these are
 *   the ones that can host a `flex: 1` body with a pinned footer.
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
    // date or destination). Keeping it mounted avoids that; the values that
    // must survive regardless live in a store (see store/trip-draft.ts).
    freezeOnBlur: false,
  };
}
