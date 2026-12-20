import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import RazorpayCheckout from 'react-native-razorpay';
import { useFocusEffect, useRoute } from '@react-navigation/native';
import type { RouteProp } from '@react-navigation/native';
import type { MoreStackParamList } from '../../navigation/types';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AgreementCard from '../../components/AgreementCard';
import RenewalRequestModal, {
  RenewalSubmitPayload,
} from '../../components/RenewalRequestModal';
import ProfileAvatar from '../../components/ProfileAvatar';
import { useAuth } from '../../contexts/AuthContext';
import { useNotificationBell } from '../../hooks/useNotificationBell';
import { getUserAgreements } from '../../services/agreementService';
import {
  AgreementFilter,
  AgreementListItem,
} from '../../types/agreement';
import { isMissingTableError } from '../../utils/supabaseErrors';
import { MoreStackScreenProps } from '../../navigation/types';
import { colors, spacing } from '../../theme/colors';
import { DEFAULT_PROFILE_AVATAR } from '../../constants/brandAssets';
import { supabase } from '../../lib/supabase';

async function readRenewalFunctionError(
  error: unknown,
  data: { error?: string; message?: string } | null,
  fallback: string
): Promise<string> {
  if (data?.error) return data.error;
  if (data?.message) return data.message;
  const response = (error as { context?: unknown } | null)?.context;
  if (response instanceof Response) {
    const rawBody = await response.clone().text().catch(() => '');
    try {
      const parsed = JSON.parse(rawBody) as { error?: string; message?: string };
      if (parsed.error) return parsed.error;
      if (parsed.message) return parsed.message;
    } catch {
      if (rawBody.trim()) return rawBody.trim();
    }
  }
  return error instanceof Error && error.message ? error.message : fallback;
}

function createPaymentRequestKey(): string {
  const randomUuid = globalThis.crypto?.randomUUID?.();
  if (randomUuid) return randomUuid;
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (character) => {
    const random = Math.floor(Math.random() * 16);
    return (character === 'x' ? random : (random & 0x3) | 0x8).toString(16);
  });
}

const avatarSource = DEFAULT_PROFILE_AVATAR;

const FILTERS: { id: AgreementFilter; label: string }[] = [
  { id: 'active', label: 'Active' },
  { id: 'expired', label: 'Expired' },
  { id: 'closed', label: 'Closed' },
  { id: 'all', label: 'All' },
];

type Props = MoreStackScreenProps<'Agreements'>;

export default function AgreementsScreen({ navigation }: Props) {
  const insets = useSafeAreaInsets();
  const { session } = useAuth();
  const { hasUnread, openNotifications } = useNotificationBell();
  const [agreements, setAgreements] = useState<AgreementListItem[]>([]);
  const [filter, setFilter] = useState<AgreementFilter>('active');
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<AgreementListItem | null>(null);
  const [modalVisible, setModalVisible] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [renewalNotice, setRenewalNotice] = useState<string | null>(null);
  const route = useRoute<RouteProp<MoreStackParamList, 'Agreements'>>();

  const loadAgreements = useCallback(async () => {
    const userId = session?.user?.id;
    if (!userId) {
      setAgreements([]);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setLoadError(null);

    try {
      const data = await getUserAgreements(userId);
      setAgreements(data);
    } catch (error) {
      if (isMissingTableError(error)) {
        setAgreements([]);
        setLoadError(
          'Could not load agreements. Check that your investments are available.'
        );
        return;
      }
      const message =
        error instanceof Error ? error.message : 'Failed to load agreements.';
      setLoadError(message);
    } finally {
      setIsLoading(false);
    }
  }, [session?.user?.id]);

  useFocusEffect(
    useCallback(() => {
      loadAgreements();
    }, [loadAgreements])
  );

  const filtered = useMemo(() => {
    if (filter === 'active') {
      return agreements.filter((item) => item.isActive);
    }
    if (filter === 'expired') {
      return agreements.filter((item) => item.isExpired);
    }
    if (filter === 'closed') {
      return agreements.filter((item) => item.isClosed);
    }
    return agreements;
  }, [agreements, filter]);

  const openRenewal = (agreement: AgreementListItem, notice?: string | null) => {
    if (agreement.isClosed) return;
    setSelected(agreement);
    setRenewalNotice(notice ?? null);
    setModalVisible(true);
  };

  const closeRenewal = () => {
    if (isSubmitting) return;
    setModalVisible(false);
    setSelected(null);
    setRenewalNotice(null);
  };

  useEffect(() => {
    const investmentId = route.params?.renewInvestmentId;
    if (!investmentId || isLoading) return;
    const agreement = agreements.find((item) => item.id === investmentId);
    if (!agreement) return;
    setFilter(agreement.isClosed ? 'closed' : agreement.isExpired ? 'expired' : 'all');
    openRenewal(agreement, route.params?.notice ?? null);
    navigation.setParams({ renewInvestmentId: undefined, notice: undefined });
  }, [agreements, isLoading, navigation, route.params?.notice, route.params?.renewInvestmentId]);

  const handleSubmitRenewal = async (payload: RenewalSubmitPayload) => {
    const userId = session?.user?.id;
    if (!userId || !selected) {
      return;
    }

    setIsSubmitting(true);
    try {
      const requestPayload = {
        request_key: createPaymentRequestKey(),
        investment_id: selected.id,
        mode: payload.mode,
        increment_amount: payload.incrementAmount,
      };
      const { data: orderData, error: orderError } = await supabase.functions.invoke(
        'create-agreement-renewal-payment-order', { body: requestPayload }
      );
      if (orderError) {
        throw new Error(
          await readRenewalFunctionError(orderError, orderData, 'Could not start renewal payment.')
        );
      }
      if (orderData?.already_paid) {
        setModalVisible(false);
        setSelected(null);
        await loadAgreements();
        Alert.alert('Agreement renewed', 'The renewal fee was already paid and this agreement is renewed.');
        return;
      }
      if (!orderData?.attempt_id || !orderData?.order_id || !orderData?.key_id) {
        throw new Error(orderData?.error || 'Renewal payment order response was incomplete.');
      }

      setModalVisible(false);
      await new Promise((resolve) => setTimeout(resolve, 300));

      let payment: Awaited<ReturnType<typeof RazorpayCheckout.open>>;
      try {
        if (typeof RazorpayCheckout?.open !== 'function') {
          throw new Error('Razorpay native checkout module is unavailable.');
        }
        payment = await RazorpayCheckout.open({
          key: orderData.key_id,
          order_id: orderData.order_id,
          amount: orderData.amount,
          currency: orderData.currency || 'INR',
          name: 'Venkatesh Traders',
          description: 'Agreement renewal fee',
          prefill: { email: session.user.email ?? undefined, contact: session.user.phone ?? undefined },
          theme: { color: colors.primarySoft },
          method: 'upi',
          retry: { enabled: true, max_count: 2 },
        });
      } catch (checkoutError) {
        const checkoutMessage = checkoutError instanceof Error
          ? checkoutError.message
          : String(checkoutError);
        if (/cannot read propert(?:y|ies).*open.*null|native module.*unavailable|RNRazorpayCheckout/i.test(checkoutMessage)) {
          throw new Error(
            'This app build does not include the Razorpay native SDK. Install a fresh Android development/preview build; Expo Go and older app builds cannot open Razorpay Checkout.'
          );
        }
        throw checkoutError;
      }

      const { data: verification, error: verificationError } = await supabase.functions.invoke(
        'verify-agreement-renewal-payment',
        { body: {
          attempt_id: orderData.attempt_id,
          razorpay_order_id: payment.razorpay_order_id,
          razorpay_payment_id: payment.razorpay_payment_id,
          razorpay_signature: payment.razorpay_signature,
        } }
      );
      if (verificationError || !verification?.paid) {
        throw new Error(
          await readRenewalFunctionError(
            verificationError,
            verification,
            'Payment is being confirmed. Do not pay again; check Agreements shortly.'
          )
        );
      }
      setSelected(null);
      await loadAgreements();
      Alert.alert('Agreement renewed', 'The ₹1,000 fee was paid and this agreement is renewed.');
    } catch (error) {
      const paymentError = error as { code?: string | number; description?: string; message?: string };
      if (
        paymentError?.code === 'PAYMENT_CANCELLED' ||
        paymentError?.code === 0 ||
        paymentError?.description?.toLowerCase().includes('cancel') ||
        /cancel/i.test(paymentError?.message ?? '')
      ) {
        Alert.alert('Payment cancelled', 'The agreement was not renewed. You can retry when ready.');
        return;
      }
      const message =
        paymentError?.description ??
        paymentError?.message ??
        'Unable to submit renewal request.';
      Alert.alert('Unable to submit', message);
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
          <Text style={styles.title}>Agreements</Text>
          <Text style={styles.subtitle} numberOfLines={1}>
            Manage and renew your fund agreements.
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
          <ProfileAvatar source={avatarSource} size={36} />
        </View>
      </View>

      <FlatList
        data={filtered}
        keyExtractor={(item) => item.id}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.listContent}
        ListHeaderComponent={
          <View>
            <View style={styles.filterRow}>
              {FILTERS.map((item) => {
                const selectedFilter = filter === item.id;
                return (
                  <TouchableOpacity
                    key={item.id}
                    style={[
                      styles.filterChip,
                      selectedFilter && styles.filterChipActive,
                    ]}
                    activeOpacity={0.85}
                    onPress={() => setFilter(item.id)}
                  >
                    <Text
                      style={[
                        styles.filterText,
                        selectedFilter && styles.filterTextActive,
                      ]}
                    >
                      {item.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {isLoading ? (
              <View style={styles.loadingRow}>
                <ActivityIndicator size="small" color={colors.primary} />
              </View>
            ) : null}

            {loadError ? (
              <Text style={styles.errorText}>{loadError}</Text>
            ) : null}
          </View>
        }
        renderItem={({ item }) => (
          <AgreementCard agreement={item} onRequestRenewal={openRenewal} />
        )}
        ListEmptyComponent={
          !isLoading ? (
            <View style={styles.empty}>
              <Text style={styles.emptyText}>
                {filter === 'active'
                  ? 'No active agreements'
                  : filter === 'expired'
                    ? 'No expired agreements'
                    : filter === 'closed'
                      ? 'No closed agreements'
                      : 'No agreements found'}
              </Text>
              <Text style={styles.emptyHint}>
                Agreements appear after your fund request is approved.
              </Text>
            </View>
          ) : null
        }
      />

      <RenewalRequestModal
        visible={modalVisible}
        agreement={selected}
        isSubmitting={isSubmitting}
        onClose={closeRenewal}
        notice={renewalNotice}
        onSubmit={handleSubmitRenewal}
      />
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
  },
  headerText: {
    flex: 1,
    minWidth: 0,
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
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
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
  listContent: {
    paddingHorizontal: spacing.screen,
    paddingTop: 14,
    paddingBottom: 24,
  },
  filterRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 16,
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 4,
  },
  filterChip: {
    flex: 1,
    height: 36,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterChipActive: {
    backgroundColor: '#EEF0FF',
  },
  filterText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  filterTextActive: {
    color: colors.primary,
    fontWeight: '700',
  },
  loadingRow: {
    alignItems: 'center',
    marginBottom: 12,
  },
  errorText: {
    fontSize: 13,
    color: colors.danger,
    marginBottom: 12,
    lineHeight: 18,
  },
  empty: {
    paddingVertical: 40,
    alignItems: 'center',
    paddingHorizontal: 20,
  },
  emptyText: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.textPrimary,
    marginBottom: 6,
  },
  emptyHint: {
    fontSize: 13,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 18,
  },
});
