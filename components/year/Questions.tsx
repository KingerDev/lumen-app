import * as Haptics from 'expo-haptics';
import { useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { Button } from '@/components/ui';
import { Card, Section, textStyles } from '@/components/year/parts';
import { ApiError } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useYear, type YearQuestion, type YearReview } from '@/store/year';
import { colors, radius, spacing, type } from '@/theme';

/**
 * The questions the companion asks before it writes the review. Every one may
 * stay empty; what is typed is kept on the phone until it is sent.
 */
export function Questions({ review, onSubmitted }: { review: YearReview; onSubmitted?: () => void }) {
  const drafts = useYear((s) => s.drafts);
  const setDraft = useYear((s) => s.setDraft);
  const submit = useYear((s) => s.submit);
  const [sending, setSending] = useState(false);

  const send = async () => {
    setSending(true);
    try {
      await submit(review.year);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onSubmitted?.();
    } catch (err) {
      Alert.alert(t.year.submitFailed, err instanceof ApiError ? err.message : t.errors.unreachable);
    } finally {
      setSending(false);
    }
  };

  return (
    <Section title={t.year.questionsTitle} hint={t.year.questionsHint}>
      {review.questions.map((question) => (
        <Question
          key={question.id}
          question={question}
          value={drafts[question.id] ?? review.answers[question.id] ?? ''}
          onChange={(value) => setDraft(question.id, value)}
        />
      ))}
      <Button full label={t.year.submit} icon="sparkles" loading={sending} onPress={send} />
      {review.review ? <Text style={textStyles.muted}>{t.year.rewriteHint}</Text> : null}
    </Section>
  );
}

function Question({
  question,
  value,
  onChange,
}: {
  question: YearQuestion;
  value: string;
  onChange: (value: string) => void;
}) {
  // A tapped option becomes the start of the answer, so a reason can follow it;
  // tapping another one swaps it and keeps whatever was written after.
  const chosen = question.options
    .filter((option) => value.startsWith(option))
    .sort((a, b) => b.length - a.length)[0];

  const choose = (option: string) => {
    const rest = chosen ? value.slice(chosen.length) : value.trim() && `, ${value.trim()}`;
    onChange(option === chosen ? rest.replace(/^[,\s]+/, '') : option + rest);
  };

  return (
    <Card>
      <Text style={textStyles.strong}>{question.text}</Text>
      {question.why ? <Text style={textStyles.muted}>{question.why}</Text> : null}
      {question.options.length ? (
        <View style={styles.options}>
          {question.options.map((option) => (
            <Pressable
              key={option}
              onPress={() => choose(option)}
              accessibilityRole="button"
              accessibilityState={{ selected: option === chosen }}
              style={({ pressed }) => [
                styles.option,
                option === chosen && styles.optionChosen,
                pressed && styles.optionPressed,
              ]}
            >
              <Text style={[styles.optionLabel, option === chosen && styles.optionLabelChosen]}>{option}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      <TextInput
        value={value}
        onChangeText={onChange}
        multiline
        scrollEnabled={false}
        maxLength={4000}
        placeholder={t.year.answerPlaceholder}
        placeholderTextColor={colors.textFaint}
        accessibilityLabel={question.text}
        style={[textStyles.input, question.options.length > 0 && styles.inputShort]}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, paddingVertical: spacing.xs },
  option: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceRaised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
  },
  optionChosen: { backgroundColor: colors.accent, borderColor: colors.accent },
  optionPressed: { opacity: 0.75 },
  optionLabel: { ...type.small, fontWeight: '600', color: colors.text },
  optionLabelChosen: { color: colors.accentText },
  inputShort: { minHeight: 48 },
});
