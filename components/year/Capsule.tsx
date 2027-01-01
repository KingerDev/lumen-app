import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useState } from 'react';
import { Alert, StyleSheet, Text, TextInput, View } from 'react-native';

import { Button } from '@/components/ui';
import { Card, Section, textStyles } from '@/components/year/parts';
import { ApiError } from '@/lib/api';
import { formatLongDate } from '@/lib/date';
import { t } from '@/lib/i18n';
import { capsuleDraft, useYear, type YearReview } from '@/store/year';
import { colors, spacing } from '@/theme';

/**
 * A note to oneself that opens with the next yearly review. Once sealed, the
 * server does not hand the text back until then — not even to this phone.
 */
export function Capsule({ review }: { review: YearReview }) {
  const draft = useYear((s) => s.drafts[capsuleDraft(review.year)] ?? '');
  const setDraft = useYear((s) => s.setDraft);
  const seal = useYear((s) => s.seal);
  const [replacing, setReplacing] = useState(false);
  const [saving, setSaving] = useState(false);

  // The review of 2026 is read in 2027; the next one comes on 1 January 2028.
  const opensOn = formatLongDate(new Date(review.year + 2, 0, 1));
  const sealed = review.capsule !== null;

  const save = async () => {
    setSaving(true);
    try {
      await seal(review.year, draft.trim());
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setReplacing(false);
    } catch (err) {
      Alert.alert(t.year.capsuleFailed, err instanceof ApiError ? err.message : t.errors.unreachable);
    } finally {
      setSaving(false);
    }
  };

  if (sealed && !replacing) {
    return (
      <Section title={t.year.capsule}>
        <Card>
          <View style={styles.sealed}>
            <Ionicons name="lock-closed" size={18} color={colors.accent} />
            <Text style={[textStyles.body, styles.sealedText]}>{t.year.capsuleSealed(opensOn)}</Text>
          </View>
          <Button label={t.year.capsuleReplace} variant="secondary" onPress={() => setReplacing(true)} />
        </Card>
      </Section>
    );
  }

  return (
    <Section title={t.year.capsule} hint={t.year.capsuleHint(opensOn)}>
      <TextInput
        value={draft}
        onChangeText={(value) => setDraft(capsuleDraft(review.year), value)}
        multiline
        scrollEnabled={false}
        maxLength={10000}
        placeholder={t.year.capsulePlaceholder}
        placeholderTextColor={colors.textFaint}
        accessibilityLabel={t.year.capsule}
        style={[textStyles.input, styles.input]}
      />
      {sealed ? <Text style={textStyles.muted}>{t.year.capsuleReplaceHint}</Text> : null}
      <Button
        full
        label={t.year.capsuleSeal}
        icon="lock-closed-outline"
        loading={saving}
        disabled={!draft.trim()}
        onPress={save}
      />
      {sealed ? <Button label={t.common.cancel} variant="ghost" onPress={() => setReplacing(false)} /> : null}
    </Section>
  );
}

const styles = StyleSheet.create({
  sealed: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  sealedText: { flex: 1 },
  input: { minHeight: 132 },
});
