import { Image } from 'expo-image';
import type { ReactNode } from 'react';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MoodRows } from '@/components/year/MoodRows';
import { YearLamps } from '@/components/year/YearLamps';
import { formatLongDate, formatMonthShort, formatTime } from '@/lib/date';
import { formatNumber, t } from '@/lib/i18n';
import { mediaSource } from '@/lib/media';
import { coverOf, daysPerYear, entryOn, pickPhotos, type YearStats } from '@/lib/year';
import type { YearReview } from '@/store/year';
import { colors, keepLastLine, radius, spacing, type } from '@/theme';
import type { Entry, Media } from '@/types';

/**
 * The slides of the yearly story.
 *
 * Every slide is built the same way — a picture of the thing on top, one
 * statement at the bottom — so the eye always knows where to look after a tap.
 * A slide that would have nothing to say is simply not in the list.
 */

export interface StorySlide {
  key: string;
  render: () => ReactNode;
}

const dayDate = (day: string) => formatLongDate(new Date(`${day}T12:00:00`));

export function buildSlides({
  entries,
  stats,
  review,
  capsule,
}: {
  entries: Entry[];
  stats: YearStats;
  review: YearReview | undefined;
  /** the note left a year ago, when it has just opened */
  capsule: string | null;
}): StorySlide[] {
  const slides: StorySlide[] = [];
  const add = (key: string, render: StorySlide['render']) => slides.push({ key, render });

  const text = review?.review;
  const collage = pickPhotos(stats.photos, 6);
  const perYear = daysPerYear(entries, stats.year);
  const health = review?.health;
  const figures = [
    health?.sleepAvgMin && {
      value: `${Math.floor(health.sleepAvgMin / 60)} h ${health.sleepAvgMin % 60} min`,
      label: t.year.sleep,
    },
    health?.steps && { value: formatNumber(health.steps), label: t.year.steps },
    health?.workouts && { value: formatNumber(health.workouts), label: t.year.workouts(health.workouts) },
  ].filter((figure) => typeof figure === 'object');

  add('cover', () => (
    <Slide
      photo={collage.at(-1)?.media}
      kicker={t.year.cover}
      big={String(stats.year)}
      title={text?.title}
    />
  ));

  add('lamps', () => (
    <Slide title={t.year.lampsTitle(stats.days)} note={t.year.lampsNote(stats.daysInYear, stats.entries)}>
      <Lamps stats={stats} />
    </Slide>
  ));

  if (stats.words >= 100) {
    add('words', () => (
      <Slide
        big={formatNumber(stats.words)}
        title={t.year.wordsTitle(stats.words)}
        note={[
          t.year.wordsNote(stats.pages),
          stats.longest && t.year.longest(stats.longest.words, formatLongDate(stats.longest.entry.date)),
        ]
          .filter(Boolean)
          .join(' ')}
      >
        <Bars
          values={stats.monthWords}
          highlight={stats.monthWords.indexOf(Math.max(...stats.monthWords))}
          labels={stats.monthWords.map((_, month) => formatMonthShort(month + 1))}
          accessibilityLabel={t.year.wordsA11y}
        />
      </Slide>
    ));
  }

  add('rhythm', () => (
    <Slide
      title={t.year.rhythmTitle(formatTime(new Date(stats.year, 0, 1, stats.peakHour)))}
      note={t.year.rhythmNote(stats.peakWeekday)}
    >
      <Bars
        values={stats.hours}
        highlight={stats.peakHour}
        labels={[0, 6, 12, 18].map((hour) => formatTime(new Date(stats.year, 0, 1, hour)))}
        accessibilityLabel={t.year.rhythmA11y}
      />
    </Slide>
  ));

  if (stats.longestStreak >= 3) {
    add('streak', () => (
      <Slide
        big={String(stats.longestStreak)}
        title={t.year.streakTitle(stats.longestStreak)}
        note={t.year.streakNote}
      >
        <LampRun count={stats.longestStreak} />
      </Slide>
    ));
  }

  if (stats.places.length) {
    add('places', () => (
      <Slide
        title={t.year.placesTitle(stats.places.length)}
        note={t.year.placesNote(stats.places[0].name, stats.places[0].days, stats.countries)}
      >
        <Ranking
          rows={stats.places.slice(0, 6).map((place) => ({ label: place.name, value: place.days }))}
          highlight={0}
        />
      </Slide>
    ));
  }

  if (collage.length >= 4) {
    add('photos', () => (
      <Slide title={t.year.photosTitle(stats.photos.length)} note={t.year.photosNote}>
        <Collage photos={collage.map(({ media }) => media)} />
      </Slide>
    ));
  }

  if (health && figures.length) {
    add('health', () => (
      <Slide title={t.year.healthTitle} note={t.year.healthNote(health.days)}>
        <View style={styles.figures}>
          {figures.map((figure) => (
            <View key={figure.label}>
              <Text style={styles.figure} maxFontSizeMultiplier={1.1} numberOfLines={1} adjustsFontSizeToFit>
                {figure.value}
              </Text>
              <Text style={styles.figureLabel}>{figure.label}</Text>
            </View>
          ))}
        </View>
      </Slide>
    ));
  }

  if (perYear.length >= 2) {
    const [previous, current] = perYear.slice(-2);
    add('years', () => (
      <Slide title={t.year.yearsTitle(current.days - previous.days, previous.year)} note={t.year.yearsNote}>
        <Ranking
          rows={perYear.slice(-6).map(({ year, days }) => ({ label: String(year), value: days }))}
          highlight={Math.min(perYear.length, 6) - 1}
        />
      </Slide>
    ));
  }

  if (text && text.months.length >= 3) {
    add('mood', () => (
      <Slide title={t.year.moodTitle} note={t.year.monthsHint}>
        <MoodRows months={text.months} />
      </Slide>
    ));
  }

  text?.moments.slice(0, 5).forEach((moment) => {
    const entry = entryOn(entries, moment.day);
    add(`moment-${moment.day}`, () => (
      <Slide
        photo={entry && coverOf(entry)}
        kicker={dayDate(moment.day)}
        title={moment.title}
        note={moment.text}
      />
    ));
  });

  if (text?.quote) {
    const { day, text: words } = text.quote;
    add('quote', () => <Slide quote={words} note={t.year.quoteNote(dayDate(day))} />);
  }

  if (capsule) {
    add('capsule', () => <Slide kicker={t.year.capsuleOpened(stats.year - 1)} quote={capsule} />);
  }

  // With a review the story ends on what the year was about, otherwise on the
  // number itself: either way it closes where it began.
  add('end', () =>
    text ? (
      <Slide kicker={t.year.title(stats.year)} title={text.title} note={text.opening} />
    ) : (
      <Slide big={String(stats.year)} note={t.year.summary(stats.days, stats.daysInYear)} />
    )
  );

  return slides;
}

/* ------------------------------------------------------------- building --- */

/** Later parts come in a beat after the earlier ones; Reduce Motion skips all of it. */
const rise = (order: number) => FadeInDown.delay(order * 90).duration(320);

function Slide({
  photo,
  kicker,
  big,
  title,
  quote,
  note,
  children,
}: {
  photo?: Media;
  kicker?: string;
  big?: string;
  title?: string;
  quote?: string;
  note?: string;
  children?: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const source = photo && mediaSource(photo);

  return (
    <View style={StyleSheet.absoluteFill}>
      {source ? (
        <Animated.View entering={FadeIn.duration(400)} style={StyleSheet.absoluteFill}>
          <Image source={source} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy="memory-disk" />
          <View style={[StyleSheet.absoluteFill, styles.scrim]} />
        </Animated.View>
      ) : null}

      <View style={[styles.slide, { paddingTop: insets.top + 76, paddingBottom: insets.bottom + 104 }]}>
        <View style={styles.picture}>{children}</View>
        <View style={styles.statement}>
          {kicker ? (
            <Animated.Text entering={rise(0)} style={styles.kicker} maxFontSizeMultiplier={1.3}>
              {kicker}
            </Animated.Text>
          ) : null}
          {big ? (
            <Animated.Text
              entering={rise(0)}
              style={styles.big}
              maxFontSizeMultiplier={1}
              numberOfLines={1}
              adjustsFontSizeToFit
            >
              {big}
            </Animated.Text>
          ) : null}
          {title ? (
            <Animated.Text entering={rise(1)} style={styles.title} maxFontSizeMultiplier={1.2}>
              {title}
            </Animated.Text>
          ) : null}
          {quote ? (
            <Animated.Text
              entering={rise(1)}
              style={styles.quote}
              maxFontSizeMultiplier={1.2}
              numberOfLines={14}
              adjustsFontSizeToFit
              minimumFontScale={0.6}
            >
              {quote}
            </Animated.Text>
          ) : null}
          {note ? (
            <Animated.Text entering={rise(2)} style={styles.note} maxFontSizeMultiplier={1.3}>
              {note}
            </Animated.Text>
          ) : null}
        </View>
      </View>
    </View>
  );
}

function Lamps({ stats }: { stats: YearStats }) {
  const { width } = useWindowDimensions();
  return <YearLamps stats={stats} width={width - spacing.xl * 2} animate />;
}

/** One lit lamp for every day of the streak, ten to a row (a month's worth when it is long). */
function LampRun({ count }: { count: number }) {
  const { width } = useWindowDimensions();
  const columns = count > 100 ? 31 : 10;
  const cell = (width - spacing.xl * 2) / columns;
  const lamp = Math.round(cell * 0.55);
  return (
    <View style={styles.run}>
      {Array.from({ length: count }, (_, i) => (
        <View key={i} style={[styles.runCell, { width: cell, height: cell }]}>
          <View style={[styles.highlight, { width: lamp, height: lamp, borderRadius: lamp / 2 }]} />
        </View>
      ))}
    </View>
  );
}

/** Columns over a shared baseline; only the tallest is lit. Labels are spread evenly below. */
function Bars({
  values,
  highlight,
  labels,
  accessibilityLabel,
}: {
  values: number[];
  highlight: number;
  labels: string[];
  accessibilityLabel: string;
}) {
  const max = Math.max(...values, 1);
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={accessibilityLabel}>
      <View style={styles.bars}>
        {values.map((value, index) => (
          <View
            key={index}
            style={[
              styles.bar,
              { height: value ? `${Math.max(4, (value / max) * 100)}%` : 2 },
              index === highlight && styles.highlight,
            ]}
          />
        ))}
      </View>
      <View style={styles.axis}>
        {labels.map((label) => (
          <Text key={label} style={styles.axisLabel} numberOfLines={1} maxFontSizeMultiplier={1}>
            {label}
          </Text>
        ))}
      </View>
    </View>
  );
}

/** Labelled bars with the count at the end. */
function Ranking({ rows, highlight }: { rows: { label: string; value: number }[]; highlight: number }) {
  const max = Math.max(...rows.map((row) => row.value), 1);
  return (
    <View style={styles.ranking}>
      {rows.map(({ label, value }, index) => (
        <View key={label} accessible accessibilityLabel={`${label}: ${value}`}>
          <View style={styles.rankHead}>
            <Text style={styles.rankLabel} numberOfLines={1} maxFontSizeMultiplier={1.2}>
              {label}
            </Text>
            <Text style={styles.rankValue} maxFontSizeMultiplier={1.2}>
              {value}
            </Text>
          </View>
          <View
            style={[
              styles.rankBar,
              { width: `${Math.max(2, (value / max) * 100)}%` },
              index === highlight && styles.highlight,
            ]}
          />
        </View>
      ))}
    </View>
  );
}

function Collage({ photos }: { photos: Media[] }) {
  const { width } = useWindowDimensions();
  const shown = photos.slice(0, photos.length >= 6 ? 6 : 4);
  const columns = shown.length / 2;
  // Measured rather than left to percentages: with those the tiles of a
  // wrapping row collapse to nothing.
  const tile = Math.floor((width - spacing.xl * 2 - spacing.sm * (columns - 1)) / columns);
  return (
    <View style={styles.collage}>
      {shown.map((photo, index) => (
        <Animated.View
          key={photo.id}
          entering={FadeIn.delay(index * 80).duration(300)}
          style={[styles.tile, { width: tile, height: Math.round(tile * 1.33) }]}
        >
          <Image
            source={mediaSource(photo)}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            cachePolicy="memory-disk"
          />
        </Animated.View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  slide: { flex: 1, paddingHorizontal: spacing.xl, gap: spacing.xl },
  picture: { flex: 1, justifyContent: 'center' },
  statement: { gap: spacing.sm },

  scrim: {
    experimental_backgroundImage:
      'linear-gradient(to bottom, rgba(11,11,14,0.55) 0%, rgba(11,11,14,0.1) 30%, rgba(11,11,14,0.85) 72%, #0B0B0E 100%)',
  },

  kicker: { ...type.bodyStrong, color: colors.accent },
  big: {
    fontSize: 104,
    lineHeight: 112,
    fontWeight: '800',
    letterSpacing: -4,
    color: colors.accent,
    fontVariant: ['tabular-nums'],
  },
  title: { ...type.display, ...keepLastLine, lineHeight: 38, color: colors.text },
  quote: { ...keepLastLine, fontSize: 26, lineHeight: 35, fontWeight: '600', letterSpacing: -0.4, color: colors.text },
  note: { ...type.body, ...keepLastLine, lineHeight: 23, color: '#C3C3CC' },

  highlight: { backgroundColor: colors.accent },

  run: { flexDirection: 'row', flexWrap: 'wrap' },
  runCell: { alignItems: 'center', justifyContent: 'center' },

  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: 3, height: 180 },
  bar: { flex: 1, borderTopLeftRadius: 4, borderTopRightRadius: 4, backgroundColor: colors.borderStrong },
  axis: { flexDirection: 'row', marginTop: spacing.sm },
  axisLabel: { ...type.caption, flex: 1, color: colors.textFaint },

  ranking: { gap: spacing.lg },
  rankHead: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md, marginBottom: 6 },
  rankLabel: { ...type.bodyStrong, flex: 1, color: colors.text },
  rankValue: { ...type.body, color: colors.textMuted, fontVariant: ['tabular-nums'] },
  rankBar: {
    height: 8,
    borderTopRightRadius: 4,
    borderBottomRightRadius: 4,
    backgroundColor: colors.borderStrong,
  },

  collage: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  tile: { borderRadius: radius.md, overflow: 'hidden', backgroundColor: colors.surface },

  figures: { gap: spacing.xl },
  figure: { fontSize: 44, fontWeight: '700', letterSpacing: -1, color: colors.text, fontVariant: ['tabular-nums'] },
  figureLabel: { ...type.body, color: colors.textMuted },
});
