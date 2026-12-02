// FILE AKMAL (feat/aslab-lab-management) — SRS-38/39. Kolom isian bertanda label + pesan kesalahan.
import { StyleSheet, Text, TextInput, View, type KeyboardTypeOptions } from 'react-native';

import { colors, font, radius, text } from '../../constants/theme';

type Props = {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  error?: string;
  hint?: string;
  placeholder?: string;
  keyboardType?: KeyboardTypeOptions;
  autoCapitalize?: 'none' | 'characters' | 'words' | 'sentences';
  editable?: boolean;
  multiline?: boolean;
  maxLength?: number;
};

export default function FieldInput({
  label,
  value,
  onChangeText,
  error,
  hint,
  placeholder,
  keyboardType,
  autoCapitalize = 'none',
  editable = true,
  multiline = false,
  maxLength,
}: Props) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        style={[
          styles.input,
          multiline && styles.multiline,
          !!error && styles.inputError,
          !editable && styles.inputDisabled,
        ]}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.placeholder}
        keyboardType={keyboardType}
        autoCapitalize={autoCapitalize}
        autoCorrect={false}
        editable={editable}
        multiline={multiline}
        maxLength={maxLength}
      />
      {error ? (
        <Text accessibilityLiveRegion="polite" style={styles.error}>
          {error}
        </Text>
      ) : hint ? (
        <Text style={styles.hint}>{hint}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: 6 },
  label: {
    fontSize: 10,
    letterSpacing: 0.4,
    fontFamily: font.bold,
    color: colors.textSecondary,
    textTransform: 'uppercase',
  },
  input: {
    minHeight: 50,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.input,
    color: colors.text,
    backgroundColor: colors.surface,
    fontSize: 14,
    fontFamily: font.medium,
  },
  multiline: { minHeight: 76, paddingTop: 12, textAlignVertical: 'top' },
  inputError: { borderColor: colors.danger },
  inputDisabled: { opacity: 0.6 },
  error: { ...text.caption, color: colors.danger },
  hint: text.caption,
});
