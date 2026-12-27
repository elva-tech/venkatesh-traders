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
import DateTimePicker, {
  DateTimePickerEvent,
} from '@react-native-community/datetimepicker';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import BankFormField from '../../components/bank/BankFormField';
import { useAuth } from '../../contexts/AuthContext';
import {
  getUserProfileDetails,
  updateUserProfile,
} from '../../services/profileService';
import { MoreStackScreenProps } from '../../navigation/types';
import {
  normalizeMobileDigits,
  validateEmailAddress,
  validateIndianMobile,
  validatePanNumber,
} from '../../utils/indianValidators';
import { colors, spacing } from '../../theme/colors';

type Props = MoreStackScreenProps<'EditProfile'>;

type FormErrors = {
  fullName?: string;
  emailAddress?: string;
  mobileNumber?: string;
  panNumber?: string;
  address?: string;
};

function isoToDisplay(iso: string | null): string {
  if (!iso) return '';
  const [year, month, day] = iso.slice(0, 10).split('-');
  if (!year || !month || !day) return '';
  return `${day}/${month}/${year}`;
}

function displayToIso(display: string): string | null {
  const [day, month, year] = display.split('/');
  if (!day || !month || !year) return null;
  return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
}

function formatPickerDate(date: Date): string {
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  return `${day}/${month}/${date.getFullYear()}`;
}

export default function EditProfileScreen({ navigation }: Props) {
  const insets = useSafeAreaInsets();
  const { session } = useAuth();
  const [fullName, setFullName] = useState('');
  const [emailAddress, setEmailAddress] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');
  const [panNumber, setPanNumber] = useState('');
  const [address, setAddress] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [errors, setErrors] = useState<FormErrors>({});
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [showPicker, setShowPicker] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadProfile = useCallback(async () => {
    const userId = session?.user?.id;
    if (!userId) {
      setLoadError('Please sign in to edit your profile.');
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setLoadError(null);
    try {
      const profile = await getUserProfileDetails(userId, session.user.email);
      if (!profile) {
        setLoadError('Profile not found.');
        return;
      }
      setFullName(profile.fullName);
      setEmailAddress(profile.emailAddress);
      setMobileNumber(profile.mobileNumber);
      setPanNumber(profile.panNumber ?? '');
      setAddress(profile.address);
      setDateOfBirth(isoToDisplay(profile.dateOfBirthIso));
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Failed to load profile.');
    } finally {
      setIsLoading(false);
    }
  }, [session?.user?.email, session?.user?.id]);

  useFocusEffect(
    useCallback(() => {
      loadProfile();
    }, [loadProfile])
  );

  const validate = (): FormErrors => {
    const next: FormErrors = {};
    if (!fullName.trim()) next.fullName = 'Full name is required';
    const emailError = validateEmailAddress(emailAddress);
    if (emailError) next.emailAddress = emailError;
    const mobileError = validateIndianMobile(mobileNumber);
    if (mobileError) next.mobileNumber = mobileError;
    const panError = validatePanNumber(panNumber);
    if (panError) next.panNumber = panError;
    if (!address.trim()) next.address = 'Full address is required';
    return next;
  };

  const handleSave = async () => {
    const userId = session?.user?.id;
    if (!userId) {
      Alert.alert('Sign in required', 'Please sign in to edit your profile.');
      return;
    }

    const nextErrors = validate();
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      return;
    }

    setIsSaving(true);
    try {
      await updateUserProfile(userId, {
        fullName,
        emailAddress,
        mobileNumber: normalizeMobileDigits(mobileNumber),
        panNumber,
        dateOfBirthIso: displayToIso(dateOfBirth),
        address,
      });
      navigation.goBack();
    } catch (error) {
      Alert.alert(
        'Unable to save profile',
        error instanceof Error ? error.message : 'Please try again.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleDateChange = (event: DateTimePickerEvent, selected?: Date) => {
    if (Platform.OS === 'android') {
      setShowPicker(false);
    }
    if (event.type === 'dismissed' || !selected) {
      return;
    }
    setDateOfBirth(formatPickerDate(selected));
  };

  const pickerDate = (() => {
    const iso = displayToIso(dateOfBirth);
    if (!iso) return new Date(1992, 7, 15);
    const [year, month, day] = iso.split('-').map(Number);
    return new Date(year, month - 1, day);
  })();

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
          <Text style={styles.title}>Edit Profile</Text>
          <Text style={styles.subtitle}>Update your personal and contact details</Text>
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
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <BankFormField
              label="Full Name"
              required
              value={fullName}
              onChangeText={setFullName}
              error={errors.fullName}
              autoCapitalize="words"
            />
            <BankFormField
              label="Email Address"
              required
              value={emailAddress}
              onChangeText={setEmailAddress}
              error={errors.emailAddress}
              autoCapitalize="none"
              keyboardType="email-address"
            />
            <BankFormField
              label="Phone Number"
              required
              value={mobileNumber}
              onChangeText={(text) => setMobileNumber(text.replace(/\D/g, '').slice(0, 10))}
              error={errors.mobileNumber}
              keyboardType="phone-pad"
              maxLength={10}
            />
            <BankFormField
              label="PAN Number"
              required
              value={panNumber}
              onChangeText={(text) => setPanNumber(text.toUpperCase())}
              error={errors.panNumber}
              autoCapitalize="characters"
              maxLength={10}
            />
            <BankFormField
              label="Full Address"
              required
              value={address}
              onChangeText={setAddress}
              error={errors.address}
              multiline
              style={styles.addressInput}
            />

            <Text style={styles.label}>Date of Birth</Text>
            <TouchableOpacity
              style={styles.dateField}
              activeOpacity={0.75}
              onPress={() => setShowPicker(true)}
            >
              <Text style={[styles.dateValue, !dateOfBirth ? styles.placeholder : null]}>
                {dateOfBirth || 'Optional'}
              </Text>
              <Ionicons name="calendar-outline" size={20} color={colors.textMuted} />
            </TouchableOpacity>
            {dateOfBirth ? (
              <TouchableOpacity onPress={() => setDateOfBirth('')} activeOpacity={0.7}>
                <Text style={styles.clearDate}>Clear date of birth</Text>
              </TouchableOpacity>
            ) : null}

            {showPicker ? (
              <DateTimePicker
                value={pickerDate}
                mode="date"
                display={Platform.OS === 'ios' ? 'spinner' : 'default'}
                maximumDate={new Date()}
                onChange={handleDateChange}
              />
            ) : null}

            <TouchableOpacity
              style={[styles.saveBtn, isSaving && styles.saveBtnDisabled]}
              activeOpacity={0.85}
              onPress={handleSave}
              disabled={isSaving}
            >
              {isSaving ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={styles.saveText}>Save Profile</Text>
              )}
            </TouchableOpacity>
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
    paddingTop: 16,
    paddingBottom: 32,
  },
  label: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textPrimary,
    marginBottom: 8,
  },
  dateField: {
    height: 50,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: 10,
    paddingHorizontal: 14,
    backgroundColor: colors.surface,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  dateValue: {
    fontSize: 15,
    color: colors.textPrimary,
  },
  placeholder: {
    color: colors.textMuted,
  },
  clearDate: {
    marginTop: 8,
    fontSize: 13,
    color: colors.primary,
    fontWeight: '600',
  },
  addressInput: {
    height: 90,
    paddingTop: 12,
    textAlignVertical: 'top',
  },
  saveBtn: {
    marginTop: 20,
    height: 50,
    borderRadius: 12,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveBtnDisabled: {
    opacity: 0.7,
  },
  saveText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
});
