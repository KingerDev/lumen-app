import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button, IconButton } from '@/components/ui';
import { buildSlides } from '@/components/year/slides';
import { t } from '@/lib/i18n';
import { computeYear } from '@/lib/year';
import { useJournal } from '@/store/journal';
import { openedCapsule, useYear } from '@/store/year';
import { colors, radius, spacing } from '@/theme';

/**
 * The year as a story: tap the right side to go on, the left one to go back.
 *
 * It never advances by itself. These are somebody's memories — they decide how
 * long to look at each one.
 */
export default function YearStoryScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const year = Number(useLocalSearchParams<{ year: string }>().year);

  const entries = useJournal((s) => s.entries);
  const reviews = useYear((s) => s.reviews);
  const review = reviews.find((r) => r.year === year);

  const slides = useMemo(
    () => buildSlides({ entries, stats: computeYear(entries, year), review, capsule: openedCapsule(reviews, year) }),
    [entries, year, review, reviews]
  );

  const [position, setPosition] = useState(0);
  // A sync can shorten the list while the story is open.
  const index = Math.min(position, slides.length - 1);
  const last = index === slides.length - 1;

  return (
    <View style={styles.root}>
      <View key={slides[index].key} style={StyleSheet.absoluteFill}>
        {slides[index].render()}
      </View>

      {/* Over the slide: nothing on it can be tapped, the whole screen turns pages. */}
      <View style={[StyleSheet.absoluteFill, styles.zones]}>
        <Pressable
          style={styles.back}
          disabled={index === 0}
          onPress={() => setPosition(index - 1)}
          accessibilityRole="button"
          accessibilityLabel={t.year.previous}
        />
        <Pressable
          style={styles.forward}
          disabled={last}
          onPress={() => setPosition(index + 1)}
          accessibilityRole="button"
          accessibilityLabel={t.year.next}
        />
      </View>

      <View style={[styles.top, { paddingTop: insets.top + spacing.sm }]} pointerEvents="box-none">
        <View
          style={styles.progress}
          accessible
          accessibilityLabel={t.year.progressA11y(index + 1, slides.length)}
        >
          {slides.map((slide, i) => (
            <View key={slide.key} style={[styles.segment, i <= index && styles.segmentDone]} />
          ))}
        </View>
        <IconButton name="close" onPress={() => router.back()} accessibilityLabel={t.common.close} />
      </View>

      {last ? (
        <View style={[styles.bottom, { paddingBottom: insets.bottom + spacing.lg }]} pointerEvents="box-none">
          <Button
            full
            label={review?.review ? t.year.toReview : t.year.finish}
            onPress={() => router.back()}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },

  zones: { flexDirection: 'row' },
  back: { flex: 1 },
  forward: { flex: 2 },

  top: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    alignItems: 'flex-end',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
  },
  progress: { flexDirection: 'row', alignSelf: 'stretch', gap: 3 },
  segment: { flex: 1, height: 3, borderRadius: radius.pill, backgroundColor: 'rgba(242, 242, 245, 0.25)' },
  segmentDone: { backgroundColor: colors.text },

  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: spacing.xl },
});
