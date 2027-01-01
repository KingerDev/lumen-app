import { Ionicons } from '@expo/vector-icons';
import { FlashList } from '@shopify/flash-list';
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { EntryCard } from '@/components/EntryCard';
import { StreakBadge } from '@/components/StreakBadge';
import { Button, EmptyState, Glass, IconButton, useTabBarInset } from '@/components/ui';
import { t } from '@/lib/i18n';
import { computeStreak } from '@/lib/streak';
import { freshInsight, useCompanion } from '@/store/companion';
import { useJournal } from '@/store/journal';
import { isPending, useYear, yearToOffer, type YearReview } from '@/store/year';
import { colors, radius, shadow, spacing, type } from '@/theme';
import type { Entry } from '@/types';

/**
 * No day headers: each card carries its own date, so a separating strip would
 * only repeat what the row already says.
 */

export default function JournalScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const tabBarInset = useTabBarInset();
  const entries = useJournal((s) => s.entries);
  const sortOrder = useJournal((s) => s.settings.sortOrder);
  // Subscribed so the card appears and disappears with the companion's state.
  const companionEnabled = useCompanion((s) => s.enabled);
  const insights = useCompanion((s) => s.insights);
  const dismissedInsight = useCompanion((s) => s.dismissedInsight);
  const dismissInsight = useCompanion((s) => s.dismissInsight);
  const insight = useMemo(
    () => freshInsight({ enabled: companionEnabled, insights, dismissedInsight }),
    [companionEnabled, insights, dismissedInsight]
  );

  // January's invitation to look back at the year that has just ended.
  const dismissedYear = useYear((s) => s.dismissedCard);
  const dismissYear = useYear((s) => s.dismissCard);
  const offeredYear = useMemo(() => yearToOffer(entries, dismissedYear), [entries, dismissedYear]);
  const yearReview = useYear((s) => s.reviews.find((r) => r.year === offeredYear));

  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);

  const rows = useMemo<Entry[]>(() => {
    const needle = query.trim().toLowerCase();
    const filtered = needle
      ? entries.filter(
          (entry) =>
            entry.text.toLowerCase().includes(needle) ||
            entry.templateName?.toLowerCase().includes(needle) ||
            entry.location?.placeName?.toLowerCase().includes(needle) ||
            entry.location?.localityName?.toLowerCase().includes(needle)
        )
      : entries;

    return sortOrder === 'oldest'
      ? [...filtered].sort((a, b) => a.date.localeCompare(b.date))
      : filtered;
  }, [entries, query, sortOrder]);

  // Whole-journal figure, so it is deliberately not derived from `rows` — a
  // search narrowing the list must not make the streak look shorter.
  const streak = useMemo(() => computeStreak(entries), [entries]);

  const hasEntries = entries.length > 0;

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        {searching ? (
          <Glass style={styles.searchBar}>
            <Ionicons name="search" size={17} color={colors.textFaint} />
            <TextInput
              autoFocus
              value={query}
              onChangeText={setQuery}
              placeholder={t.journal.searchPlaceholder}
              placeholderTextColor={colors.textFaint}
              style={styles.searchInput}
              returnKeyType="search"
            />
            <Pressable
              onPress={() => {
                setQuery('');
                setSearching(false);
              }}
              hitSlop={8}
              accessibilityRole="button"
            >
              <Text style={styles.cancel}>{t.common.cancel}</Text>
            </Pressable>
          </Glass>
        ) : (
          <View style={styles.titleRow}>
            <View>
              <Text style={styles.title} accessibilityRole="header">
                {t.journal.title}
              </Text>
              <Text style={styles.subtitle}>
                {t.journal.count(entries.length)}
              </Text>
            </View>
            <View style={styles.headerActions}>
              <StreakBadge days={streak.current} writtenToday={streak.writtenToday} />
              <IconButton
                name="search"
                onPress={() => setSearching(true)}
                accessibilityLabel={t.journal.search}
              />
            </View>
          </View>
        )}
      </View>

      <FlashList
        data={rows}
        ListHeaderComponent={
          query ? null : (
            <>
              {offeredYear ? (
                <NoticeCard
                  icon="calendar"
                  title={t.year.cardTitle(offeredYear)}
                  text={yearCardText(yearReview, companionEnabled)}
                  onPress={() => router.push({ pathname: '/year/[year]', params: { year: offeredYear } })}
                  onDismiss={() => dismissYear(offeredYear)}
                />
              ) : null}
              {insight ? (
                <NoticeCard
                  icon="sparkles"
                  title={t.companion.title}
                  text={insight.text}
                  accessibilityLabel={t.companion.insightA11y}
                  onPress={() => router.push('/companion')}
                  onDismiss={() => dismissInsight(insight.day)}
                />
              ) : null}
            </>
          )
        }
        keyExtractor={(entry) => entry.id}
        contentContainerStyle={{ paddingBottom: 96, paddingHorizontal: spacing.lg }}
        keyboardDismissMode="on-drag"
        renderItem={({ item }) => (
          <View style={styles.cardWrap}>
            <EntryCard
              entry={item}
              onPress={() => router.push({ pathname: '/entry/[id]', params: { id: item.id } })}
            />
          </View>
        )}
        ListEmptyComponent={
          hasEntries ? (
            <EmptyState
              icon="search-outline"
              title={t.journal.noResultsTitle}
              message={t.journal.noResults(query.trim())}
            />
          ) : (
            <EmptyState
              icon="book-outline"
              title={t.journal.emptyTitle}
              message={t.journal.empty}
              action={
                <Button
                  label={t.journal.newEntry}
                  icon="add"
                  onPress={() => router.push('/entry/template-picker')}
                />
              }
            />
          )
        }
      />

      <Pressable
        onPress={() => router.push('/entry/template-picker')}
        accessibilityRole="button"
        accessibilityLabel={t.journal.newEntry}
        style={({ pressed }) => [
          styles.fab,
          { bottom: tabBarInset + spacing.lg },
          pressed && styles.fabPressed,
        ]}
      >
        <Glass interactive tint={colors.accent} style={styles.fabGlass}>
          <Ionicons name="add" size={28} color={colors.accentText} />
        </Glass>
      </Pressable>
    </View>
  );
}

function yearCardText(review: YearReview | undefined, companionEnabled: boolean): string {
  if (isPending(review)) return t.year.cardPending;
  if (review?.status === 'questions') return t.year.cardQuestions;
  if (review?.status === 'ready') return t.year.cardReady;
  return companionEnabled ? t.year.cardNewAi : t.year.cardNew;
}

/** A dismissible note above the list: tonight's insight, the year to look back on. */
function NoticeCard({
  icon,
  title,
  text,
  accessibilityLabel,
  onPress,
  onDismiss,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  text: string;
  accessibilityLabel?: string;
  onPress: () => void;
  onDismiss: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? `${title}. ${text}`}
      style={({ pressed }) => [styles.insight, pressed && styles.insightPressed]}
    >
      <View style={styles.insightHead}>
        <Ionicons name={icon} size={14} color={colors.accent} />
        <Text style={styles.insightTitle}>{title}</Text>
        <Pressable
          onPress={onDismiss}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel={t.companion.dismiss}
        >
          <Ionicons name="close" size={16} color={colors.textFaint} />
        </Pressable>
      </View>
      <Text style={styles.insightText}>{text}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },

  header: { paddingHorizontal: spacing.lg, paddingBottom: spacing.md, paddingTop: spacing.sm },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  title: { ...type.display, color: colors.text },
  subtitle: { ...type.caption, color: colors.textFaint, marginTop: 2 },

  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.lg,
    minHeight: 44,
  },
  searchInput: { flex: 1, ...type.body, color: colors.text, paddingVertical: 0 },
  cancel: { ...type.small, color: colors.accent },

  cardWrap: { paddingBottom: spacing.sm },

  insight: {
    gap: spacing.xs,
    padding: spacing.lg,
    marginBottom: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.accentSoft,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  insightPressed: { opacity: 0.8 },
  insightHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  insightTitle: { ...type.caption, color: colors.accent, fontWeight: '600', flex: 1 },
  insightText: { ...type.body, color: colors.text },

  fab: {
    position: 'absolute',
    right: spacing.lg,
    // `bottom` is set inline: on iOS the scene runs under the glass tab bar.
    borderRadius: radius.pill,
    ...shadow.float,
  },
  fabGlass: {
    width: 58,
    height: 58,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fabPressed: { opacity: 0.85, transform: [{ scale: 0.96 }] },
});
