import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { formatMonthShort } from '@/lib/date';
import { t } from '@/lib/i18n';
import type { YearStats } from '@/lib/year';
import { colors, type } from '@/theme';

/**
 * The year as a board of lamps: a row per month, a lamp per day, lit when that
 * day has an entry and brighter when it has a favourite one. Gaps show as
 * dark stretches, which a plain count would hide.
 */

const LABEL = 30;
const COLUMNS = 31;

const pad = (n: number) => String(n).padStart(2, '0');

function YearLampsBase({
  stats,
  width,
  animate = false,
}: {
  stats: Pick<YearStats, 'year' | 'lit' | 'days'>;
  width: number;
  /** months light up one after another */
  animate?: boolean;
}) {
  const cell = (width - LABEL) / COLUMNS;
  const lamp = Math.max(4, Math.floor(cell * 0.7));

  return (
    <View accessible accessibilityRole="image" accessibilityLabel={t.year.lampsA11y(stats.year, stats.days)}>
      {Array.from({ length: 12 }, (_, month) => (
        <View key={month} style={[styles.row, { height: cell + 4 }]}>
          <Text style={styles.label} maxFontSizeMultiplier={1}>
            {formatMonthShort(month + 1)}
          </Text>
          <Animated.View
            style={styles.lamps}
            entering={animate ? FadeIn.delay(150 + month * 70).duration(300) : undefined}
          >
            {Array.from({ length: new Date(stats.year, month + 1, 0).getDate() }, (_, i) => {
              const starred = stats.lit.get(`${stats.year}-${pad(month + 1)}-${pad(i + 1)}`);
              return (
                <View key={i} style={[styles.cell, { width: cell }]}>
                  <View
                    style={[
                      { width: lamp, height: lamp, borderRadius: lamp / 2 },
                      starred === undefined ? styles.off : styles.on,
                      starred && styles.starred,
                    ]}
                  />
                </View>
              );
            })}
          </Animated.View>
        </View>
      ))}
    </View>
  );
}

export const YearLamps = memo(YearLampsBase);

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  label: { ...type.caption, fontSize: 10, width: LABEL, color: colors.textFaint },
  lamps: { flexDirection: 'row' },
  cell: { alignItems: 'center', justifyContent: 'center' },
  off: { backgroundColor: colors.border },
  on: { backgroundColor: colors.accent },
  starred: { backgroundColor: '#FFE3A3', boxShadow: `0 0 6px ${colors.accent}` },
});
