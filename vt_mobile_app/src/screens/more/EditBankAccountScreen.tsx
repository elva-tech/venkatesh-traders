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
import AccountTypeSelector from '../../components/bank/AccountTypeSelector';
import { useAuth } from '../../contexts/AuthContext';
import {
  getBankAccountDetails,
  updateBankAccount,
} from '../../services/bankAccountService';
import { MoreStackScreenProps } from '../../navigation/types';
import { AddBankAccountFormErrors } from '../../types/bankAccountForm';
import { BankAccountType } from '../../types/bankAccount';
import {
  hasFormErrors,
  validateAddBankAccountForm,
} from '../../utils/validateBankAccountForm';
import { detectBankNameFromIfsc } from '../../utils/bankName';
import { colors, spacing } from '../../theme/colors';

type Props = MoreStackScreenProps<'EditBankAccount'>;

export default function EditBankAccountScreen({ navigation, route }: Props) {
  const insets = useSafeAreaInsets();
  const { session } = useAuth();
  const bankAccountId = route.params.bankAccountId;
  const [accountHolderName, setAccountHolderName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [confirmAccountNumber, setConfirmAccountNumber] = useState('');
  const [ifscCode, setIfscCode] = useState('');
  const [bankName, setBankName] = useState('');
  const [branchName, setBranchName] = useState('');
  const [accountType, setAccountType] = useState<BankAccountType>('Savings');
  const [errors, setErrors] = useState<AddBankAccountFormErrors>({});
  const [submitted, setSubmitted] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadAccount = useCallback(async () => {
    const userId = session?.user?.id;
    if (!userId) {
      setLoadError('Please sign in to edit a bank account.');
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setLoadError(null);
    try {
      const account = await getBankAccountDetails(userId, bankAccountId);
      if (!account) {
        setLoadError('Bank account not found.');
        return;
      }
      setAccountHolderName(account.accountHolderName);
      setAccountNumber(account.accountNumber);
      setConfirmAccountNumber(account.accountNumber);
      setIfscCode(account.ifscCode);
      setBankName(account.bankName);
      setBranchName(account.branchName);
      setAccountType(account.accountType);
    } catch (error) {
      setLoadError(
        error instanceof Error ? error.message : 'Failed to load bank account.'
      );
    } finally {
      setIsLoading(false);
    }
  }, [bankAccountId, session?.user?.id]);

  useFocusEffect(
    useCallback(() => {
      loadAccount();
    }, [loadAccount])
  );

  const clearFieldError = (field: keyof AddBankAccountFormErrors) => {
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
      Alert.alert('Sign in required', 'Please sign in to edit a bank account.');
      return;
    }

    setSubmitted(true);
    const nextErrors = validateAddBankAccountForm({
      accountHolderName,
      accountNumber,
      confirmAccountNumber,
      ifscCode,
      accountType,
    });
    setErrors(nextErrors);
    if (hasFormErrors(nextErrors)) {
      return;
    }

    setIsSubmitting(true);
    try {
      await updateBankAccount(userId, bankAccountId, {
        accountHolderName,
        accountNumber,
        ifscCode,
        bankName,
        branchName,
        accountType,
      });
      navigation.goBack();
    } catch (error) {
      Alert.alert(
        'Unable to save account',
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
          <Text style={styles.title}>Edit Bank Account</Text>
          <Text style={styles.subtitle}>
            Update the account used for withdrawals.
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
              label="Account Holder Name"
              required
              value={accountHolderName}
              onChangeText={(text) => {
                setAccountHolderName(text);
                clearFieldError('accountHolderName');
              }}
              error={errors.accountHolderName}
              autoCapitalize="words"
            />
            <BankFormField
              label="Account Number"
              required
              value={accountNumber}
              onChangeText={(text) => {
                setAccountNumber(text.replace(/[^\d]/g, ''));
                clearFieldError('accountNumber');
                if (submitted && confirmAccountNumber) {
                  clearFieldError('confirmAccountNumber');
                }
              }}
              error={errors.accountNumber}
              keyboardType="number-pad"
            />
            <BankFormField
              label="Confirm Account Number"
              required
              value={confirmAccountNumber}
              onChangeText={(text) => {
                setConfirmAccountNumber(text.replace(/[^\d]/g, ''));
                clearFieldError('confirmAccountNumber');
              }}
              error={errors.confirmAccountNumber}
              keyboardType="number-pad"
            />
            <BankFormField
              label="IFSC Code"
              required
              value={ifscCode}
              onChangeText={(text) => {
                const nextIfsc = text.toUpperCase();
                setIfscCode(nextIfsc);
                const detected = detectBankNameFromIfsc(nextIfsc);
                if (detected) {
                  setBankName(detected);
                }
                clearFieldError('ifscCode');
              }}
              error={errors.ifscCode}
              autoCapitalize="characters"
              autoCorrect={false}
            />
            <BankFormField
              label="Bank Name"
              value={bankName}
              onChangeText={setBankName}
              autoCapitalize="words"
            />
            <BankFormField
              label="Branch Name"
              value={branchName}
              onChangeText={setBranchName}
              autoCapitalize="words"
            />
            <AccountTypeSelector value={accountType} onChange={setAccountType} />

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
                  <Text style={styles.submitText}>Save Account</Text>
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
