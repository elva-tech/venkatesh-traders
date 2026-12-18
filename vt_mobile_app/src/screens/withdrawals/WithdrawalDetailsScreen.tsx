import React, { useCallback, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '../../contexts/AuthContext';
import { cancelWithdrawalRequest, getWithdrawalByIdForUser } from '../../services/withdrawalService';
import { WithdrawalRequest } from '../../types/withdrawal';
import { WithdrawalsStackScreenProps } from '../../navigation/types';
import { colors, spacing } from '../../theme/colors';

type Props = WithdrawalsStackScreenProps<'WithdrawalDetails'>;

export default function WithdrawalDetailsScreen({ navigation, route }: Props) {
  const insets = useSafeAreaInsets();
  const { session } = useAuth();
  const [withdrawal, setWithdrawal] = useState<WithdrawalRequest | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isCancelling, setIsCancelling] = useState(false);

  const loadWithdrawal = useCallback(async () => {
    const userId = session?.user?.id;
    const withdrawalId = route.params.withdrawalId;

    setIsLoading(true);
    setLoadError(null);

    if (!userId) {
      setWithdrawal(null);
      setLoadError('Please sign in to view withdrawal details.');
      setIsLoading(false);
      return;
    }

    try {
      const item = await getWithdrawalByIdForUser(userId, withdrawalId);
      setWithdrawal(item);
      if (!item) {
        setLoadError('Withdrawal request not found.');
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to load withdrawal.';
      setLoadError(message);
      setWithdrawal(null);
    } finally {
      setIsLoading(false);
    }
  }, [route.params.withdrawalId, session?.user?.id]);

  useFocusEffect(
    useCallback(() => {
      loadWithdrawal();
    }, [loadWithdrawal])
  );

  const cancelRequest = () => {
    const userId = session?.user?.id;
    if (!userId || !withdrawal || isCancelling) return;
    Alert.alert(
      'Cancel withdrawal request?',
      'This removes the request while it is still processing.',
      [
        { text: 'Keep request', style: 'cancel' },
        {
          text: 'Cancel request',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setIsCancelling(true);
              try {
                await cancelWithdrawalRequest(userId, withdrawal.id);
                navigation.goBack();
              } catch (error) {
                Alert.alert('Cancel failed', error instanceof Error ? error.message : 'Unable to cancel this request.');
              } finally {
                setIsCancelling(false);
              }
            })();
          },
        },
      ],
    );
  };

  return (
    <View style={[styles.safe, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => navigation.goBack()}
          activeOpacity={0.7}
        >
          <Ionicons name="chevron-back" size={22} color={colors.textPrimary} />
        </TouchableOpacity>
        <Text style={styles.title}>Withdrawal Details</Text>
      </View>
      <View style={styles.body}>
        {isLoading ? (
          <ActivityIndicator size="small" color={colors.primary} />
        ) : null}

        {loadError ? <Text style={styles.errorText}>{loadError}</Text> : null}

        {withdrawal ? (
          <>
            <Text style={styles.code}>{withdrawal.investmentCode}</Text>
            <Text style={styles.name}>{withdrawal.fundName}</Text>
            <View style={styles.row}>
              <Text style={styles.label}>Status</Text>
              <Text style={styles.value}>{withdrawal.status}</Text>
            </View>
            <View style={styles.row}>
              <Text style={styles.label}>Principal withdrawn</Text>
              <Text style={styles.value}>{withdrawal.principalAmount}</Text>
            </View>
            <View style={styles.row}>
              <Text style={styles.label}>Investment principal</Text>
              <Text style={styles.value}>{withdrawal.investmentPrincipal}</Text>
            </View>
            <View style={styles.row}>
              <Text style={styles.label}>Invested date</Text>
              <Text style={styles.value}>{withdrawal.investedDate}</Text>
            </View>
            <View style={styles.row}>
              <Text style={styles.label}>Completed periods</Text>
              <Text style={styles.value}>{withdrawal.completedPeriods}</Text>
            </View>
            <View style={styles.row}>
              <Text style={styles.label}>Requested on</Text>
              <Text style={styles.value}>{withdrawal.requestedOn}</Text>
            </View>
            <View style={styles.row}>
              <Text style={styles.label}>{withdrawal.statusDateLabel}</Text>
              <Text style={styles.value}>{withdrawal.statusDate}</Text>
            </View>
            {withdrawal.status === 'Processing' ? (
              <TouchableOpacity style={styles.cancelBtn} onPress={cancelRequest} disabled={isCancelling}>
                {isCancelling ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.cancelText}>Cancel withdrawal request</Text>}
              </TouchableOpacity>
            ) : null}
          </>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: colors.background,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.screen,
    paddingVertical: 12,
    gap: 10,
    backgroundColor: colors.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  body: {
    paddingHorizontal: spacing.screen,
    paddingTop: 20,
  },
  code: {
    fontSize: 12,
    color: colors.textSecondary,
    marginBottom: 6,
  },
  name: {
    fontSize: 20,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: 16,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  label: {
    fontSize: 14,
    color: colors.textSecondary,
  },
  value: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  errorText: {
    fontSize: 13,
    color: colors.danger,
    marginBottom: 12,
  },
  cancelBtn: {
    height: 46,
    marginTop: 22,
    borderRadius: 10,
    backgroundColor: colors.danger,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
});
