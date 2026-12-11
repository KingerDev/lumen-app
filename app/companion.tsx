import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button, EmptyState, IconButton } from '@/components/ui';
import { ApiError } from '@/lib/api';
import { formatLongDate } from '@/lib/date';
import { healthAvailable } from '@/lib/health';
import { t } from '@/lib/i18n';
import { useCompanion } from '@/store/companion';
import { colors, radius, spacing, type } from '@/theme';

const dayDate = (day: string) => formatLongDate(new Date(`${day}T12:00:00`));

/**
 * The AI companion: the questions waiting for tonight, every insight so far
 * and the profile they come from — readable and correctable, because whatever
 * is wrong in it the companion would keep repeating.
 */
export default function CompanionScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const enabled = useCompanion((s) => s.enabled);
  const profile = useCompanion((s) => s.profile);
  const questions = useCompanion((s) => s.questions);
  const insights = useCompanion((s) => s.insights);
  const refresh = useCompanion((s) => s.refresh);
  const saveProfile = useCompanion((s) => s.saveProfile);
  const healthEnabled = useCompanion((s) => s.healthEnabled);
  const healthLastDay = useCompanion((s) => s.healthLastDay);
  const setHealthEnabled = useCompanion((s) => s.setHealthEnabled);

  const [refreshing, setRefreshing] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void refresh(true);
  }, [refresh]);

  const pull = async () => {
    setRefreshing(true);
    await refresh(true);
    setRefreshing(false);
  };

  const startEditing = () => {
    setDraft(profile?.content ?? '');
    setEditing(true);
  };

  const save = async () => {
    setSaving(true);
    try {
      await saveProfile(draft.trim());
      setEditing(false);
    } catch (err) {
      Alert.alert(t.companion.saveFailed, err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const cancelEditing = () => {
    if (draft.trim() === (profile?.content ?? '').trim()) {
      setEditing(false);
      return;
    }
    Alert.alert(t.companion.discardTitle, undefined, [
      { text: t.editor.keepWriting, style: 'cancel' },
      { text: t.editor.discard, style: 'destructive', onPress: () => setEditing(false) },
    ]);
  };

  if (editing) {
    return (
      <KeyboardAvoidingView
        style={[styles.root, { paddingTop: insets.top + spacing.sm }]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.header}>
          <IconButton name="close" onPress={cancelEditing} accessibilityLabel={t.common.cancel} />
          <Text style={styles.title} accessibilityRole="header">
            {t.companion.profile}
          </Text>
          {saving ? (
            <ActivityIndicator color={colors.accent} />
          ) : (
            <IconButton
              name="checkmark"
              tint={colors.accentText}
              background={colors.accent}
              onPress={save}
              accessibilityLabel={t.common.save}
            />
          )}
        </View>
        <Text style={styles.editHint}>{t.companion.editHint}</Text>
        <TextInput
          value={draft}
          onChangeText={setDraft}
          multiline
          autoFocus
          textAlignVertical="top"
          style={[styles.editor, { marginBottom: insets.bottom + spacing.md }]}
        />
      </KeyboardAvoidingView>
    );
  }

  return (
    <View style={[styles.root, { paddingTop: insets.top + spacing.sm }]}>
      <View style={styles.header}>
        <IconButton name="chevron-back" onPress={() => router.back()} accessibilityLabel={t.common.back} />
        <Text style={styles.title} accessibilityRole="header">
          {t.companion.title}
        </Text>
        <View style={styles.headerSpacer} />
      </View>

      <ScrollView
        contentContainerStyle={{
          padding: spacing.lg,
          paddingBottom: insets.bottom + spacing.xxl,
          gap: spacing.lg,
        }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={pull} tintColor={colors.textFaint} />}
        showsVerticalScrollIndicator={false}
      >
        {!enabled ? (
          <EmptyState icon="sparkles-outline" title={t.companion.offTitle} message={t.companion.off} />
        ) : (
          <>
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>{t.companion.questions}</Text>
              {questions?.items.length ? (
                <View style={styles.card}>
                  <Text style={styles.meta}>{t.companion.questionsFor(dayDate(questions.forDay))}</Text>
                  {questions.items.map((q) => (
                    <View key={q.id} style={styles.question}>
                      <Text style={styles.questionText}>{q.text}</Text>
                      {q.why ? <Text style={styles.meta}>{q.why}</Text> : null}
                    </View>
                  ))}
                </View>
              ) : (
                <Text style={styles.muted}>{t.companion.noQuestions}</Text>
              )}
            </View>

            <View style={styles.section}>
              <Text style={styles.sectionTitle}>{t.companion.insights}</Text>
              {insights.length ? (
                insights.map((insight) => (
                  <View key={insight.day} style={styles.card}>
                    <View style={styles.insightHead}>
                      <Ionicons name="sparkles" size={14} color={colors.accent} />
                      <Text style={styles.meta}>{dayDate(insight.day)}</Text>
                    </View>
                    <Text style={styles.body}>{insight.text}</Text>
                  </View>
                ))
              ) : (
                <Text style={styles.muted}>{t.companion.noInsights}</Text>
              )}
            </View>

            {healthAvailable() ? (
              <View style={styles.section}>
                <Text style={styles.sectionTitle}>{t.companion.health}</Text>
                <View style={styles.card}>
                  <View style={styles.healthRow}>
                    <Ionicons name="heart" size={18} color={colors.accent} />
                    <Text style={[styles.questionText, styles.healthTitle]}>{t.companion.health}</Text>
                    <Switch
                      value={healthEnabled}
                      onValueChange={(on) => void setHealthEnabled(on)}
                      accessibilityLabel={t.companion.health}
                      trackColor={{ false: colors.borderStrong, true: colors.accent }}
                      thumbColor={colors.text}
                      ios_backgroundColor={colors.borderStrong}
                    />
                  </View>
                  <Text style={styles.meta}>{t.companion.healthHint}</Text>
                  {healthEnabled ? (
                    <Text style={styles.muted}>
                      {healthLastDay ? t.companion.healthLast(dayDate(healthLastDay)) : t.companion.healthNone}
                    </Text>
                  ) : null}
                </View>
              </View>
            ) : null}

            <View style={styles.section}>
              <Text style={styles.sectionTitle}>{t.companion.profile}</Text>
              {profile ? (
                <View style={styles.card}>
                  <Text style={styles.meta}>
                    {t.companion.profileMeta(profile.source, formatLongDate(profile.updatedAt))}
                  </Text>
                  <Text style={styles.profileText} selectable>
                    {profile.content}
                  </Text>
                  <Button label={t.companion.edit} icon="create-outline" variant="secondary" onPress={startEditing} />
                </View>
              ) : (
                <View style={styles.card}>
                  <Text style={styles.muted}>{t.companion.noProfile}</Text>
                  <Button label={t.companion.upload} icon="clipboard-outline" variant="secondary" onPress={startEditing} />
                </View>
              )}
            </View>
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
  },
  headerSpacer: { width: 44 },
  title: { ...type.title, color: colors.text },

  section: { gap: spacing.sm },
  sectionTitle: { ...type.caption, color: colors.textFaint, textTransform: 'uppercase', letterSpacing: 0.6 },
  card: {
    gap: spacing.sm,
    padding: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  question: { gap: 2 },
  questionText: { ...type.bodyStrong, color: colors.text },
  insightHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  healthRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  healthTitle: { flex: 1 },
  body: { ...type.body, color: colors.text },
  meta: { ...type.caption, color: colors.textFaint },
  muted: { ...type.small, color: colors.textMuted },
  profileText: { ...type.small, color: colors.textMuted },

  editHint: { ...type.caption, color: colors.textFaint, paddingHorizontal: spacing.lg, paddingBottom: spacing.sm },
  editor: {
    flex: 1,
    ...type.small,
    color: colors.text,
    marginHorizontal: spacing.lg,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
});
