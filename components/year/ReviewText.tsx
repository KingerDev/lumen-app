import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { MoodRows } from '@/components/year/MoodRows';
import { Card, Section, textStyles } from '@/components/year/parts';
import { formatLongDate, formatMonthRange } from '@/lib/date';
import { t } from '@/lib/i18n';
import { mediaSource } from '@/lib/media';
import { coverOf, entryOn } from '@/lib/year';
import type { YearReview, YearReviewText } from '@/store/year';
import { colors, keepLastLine, radius, spacing, type } from '@/theme';
import type { Entry } from '@/types';

const dayDate = (day: string) => formatLongDate(new Date(`${day}T12:00:00`));

/** The finished review, top to bottom. Parts the model left empty are not shown. */
export function ReviewText({
  review,
  text,
  entries,
}: {
  review: YearReview;
  text: YearReviewText;
  entries: Entry[];
}) {
  const answered = text.answers.flatMap(({ id, text: reply }) => {
    const question = review.questions.find((q) => q.id === id);
    return question && review.answers[id] ? [{ question, answer: review.answers[id], reply }] : [];
  });

  return (
    <>
      <View style={styles.opening}>
        <Text style={styles.title}>{text.title}</Text>
        <Text style={textStyles.body}>{text.opening}</Text>
      </View>

      {answered.length ? (
        <Section title={t.year.memory}>
          {answered.map(({ question, answer, reply }) => (
            <Card key={question.id}>
              <Text style={textStyles.strong}>{question.text}</Text>
              <Text style={textStyles.muted}>
                {t.year.youSaid}: {answer}
              </Text>
              <Text style={textStyles.body}>{reply}</Text>
            </Card>
          ))}
        </Section>
      ) : null}

      {text.months.length ? (
        <Section title={t.year.months} hint={t.year.monthsHint}>
          <MoodRows months={text.months} detailed />
        </Section>
      ) : null}

      {text.chapters.length ? (
        <Section title={t.year.chapters}>
          {text.chapters.map((chapter) => (
            <View key={`${chapter.from}-${chapter.title}`} style={styles.item}>
              <Text style={textStyles.meta}>{formatMonthRange(chapter.from, chapter.to)}</Text>
              <Text style={textStyles.strong}>{chapter.title}</Text>
              <Text style={textStyles.body}>{chapter.text}</Text>
            </View>
          ))}
        </Section>
      ) : null}

      {text.moments.length ? (
        <Section title={t.year.moments}>
          {text.moments.map((moment) => (
            <Moment key={moment.day} moment={moment} entry={entryOn(entries, moment.day)} />
          ))}
        </Section>
      ) : null}

      {text.quote ? (
        <View style={styles.quote}>
          <Text style={styles.quoteText}>{text.quote.text}</Text>
          <Text style={textStyles.meta}>{t.year.quoteNote(dayDate(text.quote.day))}</Text>
        </View>
      ) : null}

      {text.themes.length ? (
        <Section title={t.year.themes}>
          {text.themes.map((theme) => (
            <View key={theme.title} style={styles.item}>
              <Text style={textStyles.strong}>{theme.title}</Text>
              <Text style={textStyles.body}>{theme.text}</Text>
            </View>
          ))}
        </Section>
      ) : null}

      {text.people.length ? (
        <Section title={t.year.people}>
          {text.people.map((person) => (
            <View key={person.name} style={styles.item}>
              <Text style={textStyles.strong}>{person.name}</Text>
              <Text style={textStyles.body}>{person.text}</Text>
            </View>
          ))}
        </Section>
      ) : null}

      {text.patterns.length ? (
        <Section title={t.year.patterns}>
          {text.patterns.map((pattern) => (
            <View key={pattern.text} style={styles.item}>
              <Text style={textStyles.body}>{pattern.text}</Text>
              {pattern.evidence ? <Text style={textStyles.muted}>{pattern.evidence}</Text> : null}
            </View>
          ))}
        </Section>
      ) : null}

      {text.change ? (
        <Section title={t.year.change}>
          <View style={styles.item}>
            <Text style={textStyles.meta}>{t.year.before}</Text>
            <Text style={textStyles.body}>{text.change.before}</Text>
          </View>
          <View style={styles.item}>
            <Text style={textStyles.meta}>{t.year.after}</Text>
            <Text style={textStyles.body}>{text.change.after}</Text>
          </View>
          {text.change.text ? <Text style={textStyles.muted}>{text.change.text}</Text> : null}
        </Section>
      ) : null}

      {text.letter ? (
        <Section title={t.year.letter}>
          <Card>
            <Text style={styles.letter} selectable>
              {text.letter}
            </Text>
          </Card>
        </Section>
      ) : null}

      {text.question ? (
        <Section title={t.year.nextQuestion}>
          <Card accent>
            <Text style={textStyles.strong}>{text.question}</Text>
          </Card>
        </Section>
      ) : null}
    </>
  );
}

function Moment({ moment, entry }: { moment: YearReviewText['moments'][number]; entry?: Entry }) {
  const router = useRouter();
  const cover = entry && coverOf(entry);

  return (
    <Pressable
      disabled={!entry}
      onPress={() => entry && router.push({ pathname: '/entry/[id]', params: { id: entry.id } })}
      accessibilityRole="button"
      accessibilityLabel={`${dayDate(moment.day)}. ${moment.title}. ${moment.text}`}
      style={({ pressed }) => [styles.moment, pressed && styles.momentPressed]}
    >
      {cover ? (
        <Image source={mediaSource(cover)} style={styles.momentPhoto} contentFit="cover" cachePolicy="memory-disk" />
      ) : null}
      <View style={styles.momentText}>
        <Text style={textStyles.meta}>{dayDate(moment.day)}</Text>
        <Text style={textStyles.strong}>{moment.title}</Text>
        <Text style={textStyles.muted}>{moment.text}</Text>
      </View>
      {entry ? <Ionicons name="chevron-forward" size={16} color={colors.decorative} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  opening: { gap: spacing.sm },
  title: { ...type.display, ...keepLastLine, lineHeight: 38, color: colors.text },
  item: { gap: spacing.xs },

  moment: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  momentPressed: { backgroundColor: colors.surfacePressed },
  momentPhoto: { width: 64, height: 84, borderRadius: radius.sm, backgroundColor: colors.surfaceRaised },
  momentText: { flex: 1, gap: 2 },

  quote: { gap: spacing.sm },
  quoteText: { ...keepLastLine, fontSize: 24, lineHeight: 33, fontWeight: '600', letterSpacing: -0.3, color: colors.accent },

  letter: { ...type.body, ...keepLastLine, lineHeight: 26, color: colors.text },
});
