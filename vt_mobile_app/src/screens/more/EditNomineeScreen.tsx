import React, { useCallback, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import BankFormField from '../../components/bank/BankFormField';
import FormSelectField from '../../components/form/FormSelectField';
import { useAuth } from '../../contexts/AuthContext';
import { RELATIONSHIP_OPTIONS } from '../../data/registrationForm';
import { getNomineeDetails, updateNominee } from '../../services/nomineeService';
import { MoreStackScreenProps } from '../../navigation/types';
import { AddNomineeFormErrors } from '../../types/nominee';
import {
  hasNomineeFormErrors,
  validateAddNomineeForm,
} from '../../utils/validateNomineeForm';
import {
  normalizeMobileDigits,
  validateIndianMobile,
  validatePanNumber,
} from '../../utils/indianValidators';
import { colors, spacing } from '../../theme/colors';

type Props = MoreStackScreenProps<'EditNominee'>;

type NomineeEditErrors = AddNomineeFormErrors & {
  nomineeMobile?: string;
  nomineePan?: string;
};

export default function EditNomineeScreen({ navigation, route }: Props) {
  const insets = useSafeAreaInsets();
  const { session } = useAuth();
  const nomineeId = route.params.nomineeId;
  const [nomineeName, setNomineeName] = useState('');
  const [relationship, setRelationship] = useState('');
  const [nomineeAadhaar, setNomineeAadhaar] = useState('');
  const [nomineeMobile, setNomineeMobile] = useState('');
  const [nomineePan, setNomineePan] = useState('');
  const [errors, setErrors] = useState<NomineeEditErrors>({});
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadNominee = useCallback(async () => {
    const userId = session?.user?.id;
    if (!userId) {
      setLoadError('Please sign in to edit a nominee.');
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setLoadError(null);
    try {
      const nominee = await getNomineeDetails(userId, nomineeId);
      if (!nominee) {
        setLoadError('Nominee not found.');
        return;
      }
      setNomineeName(nominee.nomineeName);
      const relationshipMatch = RELATIONSHIP_OPTIONS.find(
        (option) =>
          option.id === nominee.relationship ||
          option.label.toLowerCase() === nominee.relationship.toLowerCase()
      );
      setRelationship(relationshipMatch?.id || nominee.relationship);
      setNomineeAadhaar(nominee.nomineeAadhaar);
      setNomineeMobile(nominee.nomineeMobile);
      setNomineePan(nominee.nomineePan);
    } catch (error) {
      setLoadError(
        error instanceof Error ? error.message : 'Failed to load nominee.'
      );
    } finally {
      setIsLoading(false);
    }
  }, [nomineeId, session?.user?.id]);

  useFocusEffect(
    useCallback(() => {
      loadNominee();
    }, [loadNominee])
  );

  const clearFieldError = (field: keyof NomineeEditErrors) => {
    if (errors[field]) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[field];
        return next;
      });
    }
  };

  const handleSave = async () => {
    const userId = session?.user?.id;
    if (!userId) {
      Alert.alert('Sign in required', 'Please sign in to edit a nominee.');
      return;
    }

    const nextErrors: NomineeEditErrors = {
      ...validateAddNomineeForm({
        nomineeName,
        relationship,
        nomineeAadhaar,
      }),
    };
    if (nomineeMobile.trim()) {
      const mobileError = validateIndianMobile(nomineeMobile);
      if (mobileError) nextErrors.nomineeMobile = mobileError;
    }
    if (nomineePan.trim()) {
      const panError = validatePanNumber(nomineePan);
      if (panError) nextErrors.nomineePan = panError;
    }
    setErrors(nextErrors);
    if (hasNomineeFormErrors(nextErrors) || nextErrors.nomineeMobile || nextErrors.nomineePan) {
      return;
    }

    setIsSubmitting(true);
    try {
      await updateNominee(userId, nomineeId, {
        nomineeName,
        relationship,
        nomineeAadhaar,
        nomineeMobile: normalizeMobileDigits(nomineeMobile),
        nomineePan,
      });
      navigation.goBack();
    } catch (error) {
      Alert.alert(
        'Unable to save nominee',
        error instanceof Error ? error.message : 'Please try again.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <View style={[styles.safe, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backBtn}
          activeOpacity={0.7}
          onPress={() => navigation.goBack()}
        >
          <Ionicons name="chevron-back" size={22} color={colors.textPrimary} />
        </TouchableOpacity>
        <View style={styles.headerText}>
          <Text style={styles.title}>Edit Nominee</Text>
          <Text style={styles.subtitle}>
            Update nominee details for succession servicing.
          </Text>
        </View>
      </View>

      {isLoading ? (
        <View style={styles.center}>
          <ActivityIndicator size="small" color={colors.primary} />
        </View>
      ) : null}

      {!isLoading && loadError ? (
        <View style={styles.center}>
          <Text style={styles.errorText}>{loadError}</Text>
        </View>
      ) : null}

      {!isLoading && !loadError ? (
        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <ScrollView
            style={styles.flex}
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <BankFormField
              label="Nominee Name"
              required
              value={nomineeName}
              onChangeText={(text) => {
                setNomineeName(text);
                clearFieldError('nomineeName');
              }}
              error={errors.nomineeName}
              autoCapitalize="words"
            />
            <FormSelectField
              label="Relationship"
              required
              placeholder="Select relationship"
              value={relationship}
              options={RELATIONSHIP_OPTIONS}
              onChange={(id) => {
                setRelationship(id);
                clearFieldError('relationship');
              }}
            />
            {errors.relationship ? (
              <Text style={styles.fieldError}>{errors.relationship}</Text>
            ) : null}
            <BankFormField
              label="Nominee Aadhaar Number"
              required
              value={nomineeAadhaar}
              onChangeText={(text) => {
                setNomineeAadhaar(text.replace(/\D/g, '').slice(0, 12));
                clearFieldError('nomineeAadhaar');
              }}
              error={errors.nomineeAadhaar}
              keyboardType="number-pad"
              maxLength={12}
            />
            <BankFormField
              label="Nominee Mobile Number"
              value={nomineeMobile}
              onChangeText={(text) => {
                setNomineeMobile(text.replace(/\D/g, '').slice(0, 10));
                clearFieldError('nomineeMobile');
              }}
              error={errors.nomineeMobile}
              keyboardType="phone-pad"
              maxLength={10}
            />
            <BankFormField
              label="Nominee PAN"
              value={nomineePan}
              onChangeText={(text) => {
                setNomineePan(text.toUpperCase());
                clearFieldError('nomineePan');
              }}
              error={errors.nomineePan}
              autoCapitalize="characters"
              maxLength={10}
            />

            <View style={styles.actions}>
              <TouchableOpacity
                style={styles.cancelBtn}
                activeOpacity={0.8}
                onPress={() => navigation.goBack()}
                disabled={isSubmitting}
              >
                <Text style={styles.cancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.submitBtn, isSubmitting && styles.submitBtnDisabled]}
                activeOpacity={0.85}
                onPress={handleSave}
                disabled={isSubmitting}
              >
                {isSubmitting ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.submitText}>Save Nominee</Text>
                )}
              </TouchableOpacity>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: colors.background,
  },
  flex: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.screen,
    paddingVertical: 12,
    gap: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  headerText: {
    flex: 1,
    minWidth: 0,
    paddingTop: 2,
  },
  title: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  subtitle: {
    marginTop: 2,
    fontSize: 12,
    color: colors.textSecondary,
    lineHeight: 16,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.screen,
  },
  errorText: {
    fontSize: 14,
    color: colors.danger,
    textAlign: 'center',
  },
  content: {
    paddingHorizontal: spacing.screen,
    paddingTop: 14,
    paddingBottom: 28,
  },
  fieldError: {
    marginTop: -8,
    marginBottom: 12,
    fontSize: 12,
    color: colors.danger,
  },
  actions: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 8,
  },
  cancelBtn: {
    flex: 1,
    height: 50,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#5A6577',
  },
  submitBtn: {
    flex: 1,
    height: 50,
    borderRadius: 10,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitBtnDisabled: {
    opacity: 0.7,
  },
  submitText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
