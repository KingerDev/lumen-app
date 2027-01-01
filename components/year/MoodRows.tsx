import { StyleSheet, Text, View } from 'react-native';

import { formatMonthShort } from '@/lib/date';
import { t } from '@/lib/i18n';
import type { YearReviewText } from '@/store/year';
import { colors, keepLastLine, spacing, type } from '@/theme';

/**
 * Mood by month: one bar per month with the word that sums it up, and below it
 * the sentence when there is room to read (`detailed`).
 */
export function MoodRows({
  months,
  detailed = false,
}: {
  months: YearReviewText['months'];
  detailed?: boolean;
}) {
  return (
    <View style={{ gap: detailed ? spacing.md : 0 }}>
      {months.map(({ month, mood, word, text }) => (
        <View
          key={month}
          accessible
          accessibilityLabel={[t.year.moodA11y(formatMonthShort(month), mood, word), detailed ? text : '']
            .filter(Boolean)
            .join('. ')}
        >
          <View style={[styles.row, !detailed && styles.rowCompact]}>
            <Text style={styles.month} maxFontSizeMultiplier={1.2}>
              {formatMonthShort(month)}
            </Text>
            <View style={styles.track}>
              <View style={[styles.bar, { width: `${mood * 20}%` }]} />
            </View>
            <Text style={styles.word} numberOfLines={1} maxFontSizeMultiplier={1.2}>
              {word}
            </Text>
          </View>
          {detailed && text ? <Text style={styles.text}>{text}</Text> : null}
        </View>
      ))}
    </View>
  );
}

const MONTH = 34;

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  rowCompact: { height: 32 },
  month: { ...type.caption, width: MONTH, color: colors.textFaint },
  track: { flex: 1, height: 8 },
  bar: {
    height: 8,
    backgroundColor: colors.accent,
    borderTopRightRadius: 4,
    borderBottomRightRadius: 4,
  },
  word: { ...type.small, fontWeight: '600', flex: 1.1, color: colors.text },
  text: {
    ...type.small,
    ...keepLastLine,
    lineHeight: 20,
    color: colors.textMuted,
    marginLeft: MONTH + spacing.sm,
    marginTop: 2,
  },
});
