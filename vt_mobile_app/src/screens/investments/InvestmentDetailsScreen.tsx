import React, { useCallback, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import DetailMetricCard from '../../components/DetailMetricCard';
import ProfileAvatar from '../../components/ProfileAvatar';
import { useAuth } from '../../contexts/AuthContext';
import { useNotificationBell } from '../../hooks/useNotificationBell';
import { getInvestmentByIdForUser } from '../../services/investmentService';
import {
  canUploadInvestmentReceipt,
  uploadInvestmentReceipt,
} from '../../services/investmentReceiptService';
import { pickDocumentImage } from '../../utils/pickImage';
import { Investment } from '../../types/investment';
import { AddFundsStackScreenProps } from '../../navigation/types';
import { colors, spacing } from '../../theme/colors';
import { DEFAULT_PROFILE_AVATAR } from '../../constants/brandAssets';

const avatarSource = DEFAULT_PROFILE_AVATAR;

type Props = AddFundsStackScreenProps<'InvestmentDetails'>;

export default function InvestmentDetailsScreen({ navigation, route }: Props) {
  const insets = useSafeAreaInsets();
  const { session } = useAuth();
  const { hasUnread, openNotifications } = useNotificationBell();
  const [investment, setInvestment] = useState<Investment | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isUploadingReceipt, setIsUploadingReceipt] = useState(false);

  const loadInvestment = useCallback(async () => {
    const investmentId = route.params.investmentId;
    const userId = session?.user?.id;

    setIsLoading(true);
    setLoadError(null);

    if (!userId) {
      setInvestment(null);
      setLoadError('Please sign in to view investment details.');
      setIsLoading(false);
      return;
    }

    try {
      const fromDb = await getInvestmentByIdForUser(userId, investmentId);
      setInvestment(fromDb);
      if (!fromDb) {
        setLoadError('Investment not found.');
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to load investment.';
      setLoadError(message);
      setInvestment(null);
    } finally {
      setIsLoading(false);
    }
  }, [route.params.investmentId, session?.user?.id]);

  useFocusEffect(
    useCallback(() => {
      loadInvestment();
    }, [loadInvestment])
  );

  const handleUploadReceipt = async () => {
    if (!investment) return;
    const picked = await pickDocumentImage(
      'Please allow photo library access to upload the investment payment receipt.'
    );
    if (!picked) return;

    setIsUploadingReceipt(true);
    try {
      await uploadInvestmentReceipt(investment.id, picked.uri, picked.fileName);
      setInvestment({ ...investment, receiptUploaded: true });
      Alert.alert('Receipt uploaded', 'The payment receipt was uploaded. It cannot be replaced.');
    } catch (error) {
      Alert.alert(
        'Upload failed',
        error instanceof Error ? error.message : 'Receipt could not be uploaded.'
      );
    } finally {
      setIsUploadingReceipt(false);
    }
  };

  const goBack = () => {
    if (navigation.canGoBack()) {
      navigation.goBack();
    } else {
      navigation.navigate('MyInvestments');
    }
  };

  return (
    <View style={[styles.safe, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={goBack}
          activeOpacity={0.7}
        >
          <Ionicons name="chevron-back" size={22} color={colors.textPrimary} />
        </TouchableOpacity>

        <View style={styles.headerText}>
          <Text style={styles.code} numberOfLines={1}>
            {investment?.code ?? 'Investment'}
          </Text>
          <Text style={styles.subtitle} numberOfLines={2}>
            {investment?.detailSubtitle ?? investment?.name ?? ''}
          </Text>
        </View>

        <View style={styles.headerActions}>
          <TouchableOpacity
            style={styles.bellBtn}
            activeOpacity={0.7}
            onPress={openNotifications}
          >
            <Ionicons
              name="notifications-outline"
              size={20}
              color={colors.textPrimary}
            />
            {hasUnread ? <View style={styles.notifBadge} /> : null}
          </TouchableOpacity>
          <ProfileAvatar source={avatarSource} size={36} showChevron />
        </View>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        {isLoading ? (
          <View style={styles.loadingWrap}>
            <ActivityIndicator size="small" color={colors.primarySoft} />
          </View>
        ) : null}

        {loadError ? <Text style={styles.errorText}>{loadError}</Text> : null}

        {investment ? (
          <View style={styles.grid}>
            <DetailMetricCard
              label="INVESTMENT DATE"
              value={investment.investedDate
                ? new Date(`${investment.investedDate.slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
                : '—'}
            />
            <DetailMetricCard
              label="PRINCIPAL"
              value={investment.invested ?? '—'}
            />
            <DetailMetricCard
              label="INTEREST RATE"
              value={investment.yieldRate ?? '—'}
            />
            <DetailMetricCard
              label="TDS DEDUCTED"
              value={investment.tdsDeducted ?? '—'}
            />
            <DetailMetricCard
              label="NET EARNED"
              value={investment.netEarned ?? '—'}
              valueColor={colors.success}
            />
            <DetailMetricCard
              label="COMPLETED PERIODS"
              value={String(investment.completedPeriods)}
            />
          </View>
        ) : null}

        {investment ? (
          <View style={styles.receiptCard}>
            <Text style={styles.receiptTitle}>Payment receipt</Text>
            {investment.receiptUploaded ? (
              <Text style={styles.receiptText}>
                Receipt uploaded. Only the administrator can view it.
              </Text>
            ) : canUploadInvestmentReceipt(investment.status, investment.receiptUploaded) ? (
              <>
                <Text style={styles.receiptText}>
                  Add the receipt for the investment amount paid outside the app. After upload it cannot be replaced.
                </Text>
                <TouchableOpacity
                  style={styles.receiptBtn}
                  activeOpacity={0.85}
                  onPress={() => void handleUploadReceipt()}
                  disabled={isUploadingReceipt}
                >
                  {isUploadingReceipt ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text style={styles.receiptBtnText}>Upload receipt</Text>
                  )}
                </TouchableOpacity>
              </>
            ) : (
              <Text style={styles.receiptText}>No payment receipt was uploaded.</Text>
            )}
          </View>
        ) : null}
      </ScrollView>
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
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.screen,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
    gap: 10,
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
  },
  headerText: {
    flex: 1,
    minWidth: 0,
  },
  receiptCard: {
    marginTop: 16,
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 16,
  },
  receiptTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: 6,
  },
  receiptText: {
    fontSize: 13,
    lineHeight: 18,
    color: colors.textSecondary,
  },
  receiptBtn: {
    marginTop: 12,
    height: 44,
    borderRadius: 10,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  receiptBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  code: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.textPrimary,
    letterSpacing: -0.2,
  },
  subtitle: {
    marginTop: 2,
    fontSize: 12,
    color: colors.textSecondary,
    lineHeight: 16,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  bellBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  notifBadge: {
    position: 'absolute',
    top: 7,
    right: 8,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.danger,
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  profileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  avatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: colors.borderStrong,
  },
  scroll: {
    flex: 1,
  },
  content: {
    paddingHorizontal: spacing.screen,
    paddingTop: 16,
    paddingBottom: 24,
  },
  loadingWrap: {
    alignItems: 'center',
    marginBottom: 12,
  },
  errorText: {
    fontSize: 13,
    color: colors.danger,
    marginBottom: 12,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
});
