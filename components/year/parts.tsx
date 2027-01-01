import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { colors, keepLastLine, radius, spacing, type } from '@/theme';

/** Building blocks shared by the parts of the year screen. */

export function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <View>
        <Text style={styles.title} accessibilityRole="header">
          {title}
        </Text>
        {hint ? <Text style={styles.hint}>{hint}</Text> : null}
      </View>
      {children}
    </View>
  );
}

export function Card({ accent, children }: { accent?: boolean; children: ReactNode }) {
  return <View style={[styles.card, accent && styles.cardAccent]}>{children}</View>;
}

const styles = StyleSheet.create({
  section: { gap: spacing.md },
  title: { ...type.title, color: colors.text },
  hint: { ...type.small, ...keepLastLine, lineHeight: 20, color: colors.textMuted, marginTop: 2 },
  card: {
    gap: spacing.sm,
    padding: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  cardAccent: { backgroundColor: colors.accentSoft, borderColor: colors.accentBorder },
});

/** Text styles the review, the questions and the note have in common. */
export const textStyles = StyleSheet.create({
  strong: { ...type.section, lineHeight: 22, ...keepLastLine, color: colors.text },
  body: { ...type.body, ...keepLastLine, lineHeight: 24, color: colors.text },
  muted: { ...type.small, ...keepLastLine, lineHeight: 20, color: colors.textMuted },
  meta: { ...type.caption, color: colors.textFaint },
  input: {
    ...type.body,
    lineHeight: 22,
    minHeight: 88,
    padding: spacing.md,
    borderRadius: radius.md,
    color: colors.text,
    backgroundColor: colors.surfaceRaised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
    textAlignVertical: 'top',
  },
});
