import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button, EmptyState, IconButton } from '@/components/ui';
import { Capsule } from '@/components/year/Capsule';
import { Card, Section, textStyles } from '@/components/year/parts';
import { Questions } from '@/components/year/Questions';
import { ReviewText } from '@/components/year/ReviewText';
import { YearLamps } from '@/components/year/YearLamps';
import { ApiError } from '@/lib/api';
import { healthAvailable } from '@/lib/health';
import { t } from '@/lib/i18n';
import { computeYear, finishedYears } from '@/lib/year';
import { useCompanion } from '@/store/companion';
import { useJournal } from '@/store/journal';
import { isPending, openedCapsule, useYear } from '@/store/year';
import { colors, radius, spacing, type } from '@/theme';

/** How often to look whether the server has finished reading or writing. */
const POLL_MS = 8_000;

/**
 * One finished year: the story to play, and below it the companion's review —
 * asking for it, answering its questions, reading it, and leaving a note for
 * the next one.
 */
export default function YearScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const year = Number(useLocalSearchParams<{ year: string }>().year);

  const entries = useJournal((s) => s.entries);
  const years = useMemo(() => finishedYears(entries), [entries]);
  const stats = useMemo(() => computeYear(entries, year), [entries, year]);

  const companionEnabled = useCompanion((s) => s.enabled);
  const reviews = useYear((s) => s.reviews);
  const refresh = useYear((s) => s.refresh);
  const review = reviews.find((r) => r.year === year);
  const pending = isPending(review);
  const capsule = openedCapsule(reviews, year);

  const [rewriting, setRewriting] = useState(false);

  // "Change answers" sits below the review and the questions replace it above,
  // so the screen has to move to them — once, not whenever an answer grows.
  const scroll = useRef<ScrollView>(null);
  const showQuestions = useRef(false);

  useEffect(() => {
    void refresh(true);
    if (!pending) return;
    const timer = setInterval(() => void refresh(true), POLL_MS);
    return () => clearInterval(timer);
  }, [pending, refresh]);

  const found = years.includes(year);
  const answering = review?.status === 'questions' || (rewriting && review?.status === 'ready');

  return (
    <View style={[styles.root, { paddingTop: insets.top + spacing.sm }]}>
      <View style={styles.header}>
        <IconButton name="chevron-back" onPress={() => router.back()} accessibilityLabel={t.common.back} />
        <Text style={styles.title} accessibilityRole="header">
          {t.year.title(year)}
        </Text>
        <View style={styles.headerSpacer} />
      </View>

      <ScrollView
        ref={scroll}
        contentContainerStyle={{
          padding: spacing.lg,
          paddingBottom: insets.bottom + spacing.xxxl,
          gap: spacing.xxl,
        }}
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        showsVerticalScrollIndicator={false}
      >
        {years.length > 1 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.years}>
            {years.map((other) => (
              <Pressable
                key={other}
                onPress={() => {
                  setRewriting(false);
                  router.setParams({ year: other });
                }}
                accessibilityRole="button"
                accessibilityState={{ selected: other === year }}
                style={[styles.year, other === year && styles.yearChosen]}
              >
                <Text style={[styles.yearLabel, other === year && styles.yearLabelChosen]}>{other}</Text>
              </Pressable>
            ))}
          </ScrollView>
        ) : null}

        {!found ? (
          <EmptyState icon="calendar-outline" title={t.year.notFoundTitle} message={t.year.notFound} />
        ) : (
          <>
            <View style={styles.overview}>
              <YearLamps stats={stats} width={width - spacing.lg * 2} />
              <Text style={textStyles.muted}>{t.year.summary(stats.days, stats.daysInYear)}</Text>
              <Button
                full
                icon="play"
                label={t.year.play}
                onPress={() => router.push({ pathname: '/year/[year]/story', params: { year } })}
              />
            </View>

            {capsule ? (
              <Section title={t.year.capsuleOpened(year - 1)}>
                <Card accent>
                  <Text style={textStyles.body} selectable>
                    {capsule}
                  </Text>
                </Card>
              </Section>
            ) : null}

            {companionEnabled && (!review || review.status === 'failed') ? (
              <Start year={year} entryCount={stats.entries} failed={review?.status === 'failed'} />
            ) : null}

            {pending ? (
              <Card>
                <View style={styles.pending}>
                  <ActivityIndicator color={colors.accent} />
                  <Text style={[textStyles.strong, styles.pendingText]}>
                    {review?.status === 'reading' ? t.year.reading : t.year.writing}
                  </Text>
                </View>
                <Text style={textStyles.muted}>{t.year.pendingHint}</Text>
              </Card>
            ) : null}

            {review && answering ? (
              <View
                onLayout={({ nativeEvent }) => {
                  if (!showQuestions.current) return;
                  showQuestions.current = false;
                  scroll.current?.scrollTo({ y: nativeEvent.layout.y - spacing.lg, animated: false });
                }}
              >
                <Questions
                  key={year}
                  review={review}
                  onSubmitted={() => {
                    setRewriting(false);
                    scroll.current?.scrollTo({ y: 0, animated: false });
                  }}
                />
              </View>
            ) : null}

            {review?.review && !answering ? (
              <ReviewText review={review} text={review.review} entries={entries} />
            ) : null}

            {review?.status === 'ready' ? (
              <>
                {year === new Date().getFullYear() - 1 ? <Capsule key={year} review={review} /> : null}
                {review.questions.length ? (
                  <Button
                    variant="ghost"
                    label={rewriting ? t.common.cancel : t.year.rewrite}
                    onPress={() => {
                      showQuestions.current = !rewriting;
                      setRewriting(!rewriting);
                    }}
                  />
                ) : null}
              </>
            ) : null}
          </>
        )}
      </ScrollView>
    </View>
  );
}

/** The invitation to have the year reviewed, or to try again after a failure. */
function Start({ year, entryCount, failed }: { year: number; entryCount: number; failed: boolean }) {
  const start = useYear((s) => s.start);
  const [starting, setStarting] = useState(false);

  const run = async () => {
    setStarting(true);
    try {
      await start(year);
    } catch (err) {
      Alert.alert(t.year.startFailed, err instanceof ApiError ? err.message : t.errors.unreachable);
    } finally {
      setStarting(false);
    }
  };

  return (
    <Section title={t.year.reviewTitle}>
      <Card>
        <Text style={textStyles.body}>{failed ? t.year.failed : t.year.startText(entryCount)}</Text>
        {!failed && healthAvailable() ? <Text style={textStyles.muted}>{t.year.startHealth}</Text> : null}
        <Button
          full
          variant="secondary"
          icon={failed ? 'refresh' : 'sparkles'}
          label={failed ? t.year.retry : t.year.start}
          loading={starting}
          onPress={run}
        />
        {starting ? <Text style={textStyles.meta}>{t.year.preparing}</Text> : null}
      </Card>
    </Section>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
  },
  headerSpacer: { width: 38 },
  title: { ...type.title, color: colors.text },

  years: { gap: spacing.sm },
  year: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
  },
  yearChosen: { backgroundColor: colors.accentSoft },
  yearLabel: { ...type.bodyStrong, color: colors.textMuted, fontVariant: ['tabular-nums'] },
  yearLabelChosen: { color: colors.accent },

  overview: { gap: spacing.lg },
  pending: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  pendingText: { flex: 1 },
});
