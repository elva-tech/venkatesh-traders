import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Dimensions,
  ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import * as Clipboard from 'expo-clipboard';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { REFERRAL_STEPS } from '../../data/referrals';
import { useNotificationBell } from '../../hooks/useNotificationBell';
import ProfileAvatar from '../../components/ProfileAvatar';
import {
  formatReferralHistoryForDisplay,
  formatReferralStatsForDisplay,
  getReferralRewards,
  getReferralStats,
} from '../../services/referralService';
import { MoreStackScreenProps } from '../../navigation/types';
import { colors, spacing } from '../../theme/colors';
import { DEFAULT_PROFILE_AVATAR } from '../../constants/brandAssets';
import { ReferralHistoryDisplay } from '../../types/referral';

const avatarSource = DEFAULT_PROFILE_AVATAR;
const STAT_GAP = 8;
const STAT_WIDTH =
  (Dimensions.get('window').width - spacing.screen * 2 - STAT_GAP * 2) / 3;

type Props = MoreStackScreenProps<'ReferEarn'>;

export default function ReferEarnScreen({ navigation }: Props) {
  const insets = useSafeAreaInsets();
  const { hasUnread, openNotifications } = useNotificationBell();
  const [copied, setCopied] = useState(false);
  const [referralCode, setReferralCode] = useState('');
  const [statsCards, setStatsCards] = useState<
    { id: string; label: string; value: string; footer: string }[]
  >([]);
  const [recentReferrals, setRecentReferrals] = useState<ReferralHistoryDisplay[]>([]);
  const [expandedCustomerIds, setExpandedCustomerIds] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadReferralData = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);

    try {
      const [stats, history] = await Promise.all([
        getReferralStats(),
        getReferralRewards(),
      ]);

      const displayStats = formatReferralStatsForDisplay(stats);
      setReferralCode(stats.referralCode);
      setStatsCards([
        {
          id: 'total',
          label: 'Plans Referred',
          value: String(new Set(history.map((item) => item.investmentId).filter(Boolean)).size),
          footer: displayStats.totalReferralsFooter,
        },
        {
          id: 'commission',
          label: 'Total Commission',
          value: displayStats.totalEarningsLabel,
          footer: displayStats.totalEarningsFooter,
        },
        {
          id: 'pending',
          label: 'Pending',
          value: displayStats.pendingLabel,
          footer: displayStats.pendingFooter,
        },
      ]);
      setRecentReferrals(formatReferralHistoryForDisplay(history));
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to load referral data.';
      setLoadError(message);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadReferralData();
    }, [loadReferralData])
  );

  useEffect(() => {
    return () => {
      if (resetTimer.current) clearTimeout(resetTimer.current);
    };
  }, []);

  const handleCopy = async () => {
    if (!referralCode) {
      return;
    }

    await Clipboard.setStringAsync(referralCode);
    setCopied(true);
    if (resetTimer.current) clearTimeout(resetTimer.current);
    resetTimer.current = setTimeout(() => setCopied(false), 2000);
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
          <Text style={styles.title}>Refer & Earn</Text>
          <Text style={styles.subtitle} numberOfLines={1}>
            Invite partners and earn premium commissions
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
        <LinearGradient
          colors={['#7C5CFC', '#5B7CFF', '#6B4CFF']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.banner}
        >
          <Text style={styles.bannerTitle}>
            Get 1% flat cash bonus on initial investments
          </Text>
          <Text style={styles.bannerSubtitle}>
            Share the trust. Payout directly loaded onto your active ledger.
          </Text>

          <View style={styles.linkRow}>
            <Text style={styles.linkText} numberOfLines={1}>
              {referralCode || 'Loading referral code...'}
            </Text>
            <TouchableOpacity
              style={[styles.copyBtn, copied && styles.copyBtnDone]}
              activeOpacity={0.85}
              onPress={handleCopy}
              disabled={!referralCode}
            >
              <Text style={styles.copyBtnText}>
                {copied ? 'Copied' : 'Copy'}
              </Text>
            </TouchableOpacity>
          </View>
        </LinearGradient>

        {isLoading ? (
          <View style={styles.loadingWrap}>
            <ActivityIndicator size="small" color={colors.primarySoft} />
          </View>
        ) : null}

        {loadError ? <Text style={styles.errorText}>{loadError}</Text> : null}

        <View style={styles.statsRow}>
          {statsCards.map((stat) => (
            <View key={stat.id} style={styles.statCard}>
              <Text style={styles.statLabel}>{stat.label}</Text>
              <Text style={styles.statValue}>{stat.value}</Text>
              <Text style={styles.statFooter}>{stat.footer}</Text>
            </View>
          ))}
        </View>

        <Text style={styles.sectionTitle}>How It Works</Text>
        <View style={styles.stepsCard}>
          {REFERRAL_STEPS.map((step, index) => (
            <View
              key={step.step}
              style={[
                styles.stepRow,
                index < REFERRAL_STEPS.length - 1 && styles.stepRowSpaced,
              ]}
            >
              <View style={styles.stepBadge}>
                <Text style={styles.stepNumber}>{step.step}</Text>
              </View>
              <View style={styles.stepContent}>
                <Text style={styles.stepTitle}>{step.title}</Text>
                <Text style={styles.stepDesc}>{step.description}</Text>
              </View>
            </View>
          ))}
        </View>

        <Text style={styles.sectionTitle}>Referral earnings by customer</Text>
        <Text style={styles.sectionHint}>
          Tap a customer to see each monthly reward.
        </Text>
        {recentReferrals.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyText}>No referral earnings yet.</Text>
          </View>
        ) : (
          recentReferrals.map((item) => {
            const expanded = expandedCustomerIds.includes(item.id);
            return (
              <View key={item.id} style={styles.recentCard}>
                <TouchableOpacity
                  style={[styles.customerCardHeader, expanded && styles.customerCardHeaderOpen]}
                  activeOpacity={0.75}
                  onPress={() => {
                    setExpandedCustomerIds((current) =>
                      current.includes(item.id)
                        ? current.filter((id) => id !== item.id)
                        : [...current, item.id]
                    );
                  }}
                  accessibilityRole="button"
                  accessibilityState={{ expanded }}
                  accessibilityLabel={`${item.name}, total reward ${item.totalAmount}`}
                >
                  <View style={styles.customerIcon}>
                    <Ionicons name="person-outline" size={17} color={colors.primarySoft} />
                  </View>
                  <Text style={styles.recentName} numberOfLines={2}>{item.name}</Text>
                  <View style={styles.customerTotal}>
                    <Text style={styles.customerTotalLabel}>Total reward</Text>
                    <Text style={styles.recentAmount}>{item.totalAmount}</Text>
                  </View>
                  <Ionicons
                    name={expanded ? 'chevron-up' : 'chevron-down'}
                    size={18}
                    color={colors.textSecondary}
                  />
                </TouchableOpacity>
                {expanded
                  ? item.months.map((month) => (
                      <View key={month.id} style={styles.rewardMonth}>
                        <View style={styles.monthHeader}>
                          <Text style={styles.monthTitle}>{month.label}</Text>
                          <Text style={styles.monthTotal}>{month.totalAmount}</Text>
                        </View>
                        {month.investments.map((investment) => (
                          <View key={investment.id} style={styles.rewardInvestment}>
                            <View style={styles.rewardInvestmentCopy}>
                              <Text style={styles.investmentCode}>{investment.code}</Text>
                              <Text style={styles.recentMeta}>
                                {investment.credited ? `Credited ${investment.credited} · ` : ''}Invested {investment.date} · Principal {investment.principal} · {investment.referralRate}
                              </Text>
                            </View>
                            <Text style={styles.investmentReward}>{investment.reward}</Text>
                          </View>
                        ))}
                      </View>
                    ))
                  : null}
              </View>
            );
          })
        )}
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
    paddingTop: 14,
    paddingBottom: 28,
  },
  banner: {
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 18,
    marginBottom: 14,
  },
  bannerTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#FFFFFF',
    lineHeight: 24,
    marginBottom: 8,
  },
  bannerSubtitle: {
    fontSize: 13,
    color: 'rgba(255,255,255,0.85)',
    lineHeight: 18,
    marginBottom: 16,
  },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(30, 20, 80, 0.45)',
    borderRadius: 10,
    paddingLeft: 12,
    paddingRight: 6,
    paddingVertical: 6,
    gap: 8,
  },
  linkText: {
    flex: 1,
    fontSize: 13,
    color: 'rgba(255,255,255,0.9)',
    fontWeight: '500',
  },
  copyBtn: {
    backgroundColor: colors.investBtn,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
  },
  copyBtnDone: {
    backgroundColor: '#B8F0D0',
  },
  copyBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  loadingWrap: {
    alignItems: 'center',
    marginBottom: 12,
  },
  errorText: {
    fontSize: 13,
    color: colors.danger,
    marginBottom: 12,
    textAlign: 'center',
  },
  statsRow: {
    flexDirection: 'row',
    gap: STAT_GAP,
    marginBottom: 20,
  },
  statCard: {
    width: STAT_WIDTH,
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 10,
    paddingVertical: 12,
  },
  statLabel: {
    fontSize: 11,
    color: colors.textSecondary,
    fontWeight: '500',
    marginBottom: 8,
  },
  statValue: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: 4,
  },
  statFooter: {
    fontSize: 11,
    color: colors.textSecondary,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: 12,
  },
  sectionHint: {
    fontSize: 12,
    color: colors.textSecondary,
    lineHeight: 17,
    marginTop: -6,
    marginBottom: 12,
  },
  stepsCard: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    paddingVertical: 16,
    marginBottom: 20,
  },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  stepRowSpaced: {
    marginBottom: 16,
  },
  stepBadge: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#FFF3CD',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepNumber: {
    fontSize: 13,
    fontWeight: '700',
    color: '#B8860B',
  },
  stepContent: {
    flex: 1,
  },
  stepTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: 4,
  },
  stepDesc: {
    fontSize: 12,
    lineHeight: 17,
    color: colors.textSecondary,
  },
  emptyCard: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    paddingVertical: 18,
    marginBottom: 10,
  },
  emptyText: {
    fontSize: 14,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  recentCard: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    paddingVertical: 14,
    marginBottom: 10,
  },
  customerCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  customerCardHeaderOpen: {
    paddingBottom: 12,
  },
  customerIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#EEF0FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  customerTotal: {
    alignItems: 'flex-end',
  },
  customerTotalLabel: {
    fontSize: 10,
    color: colors.textSecondary,
    marginBottom: 3,
  },
  rewardMonth: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    paddingTop: 10,
    marginTop: 2,
  },
  monthHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 5,
  },
  monthTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  monthTotal: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.success,
  },
  rewardInvestment: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingVertical: 8,
  },
  rewardInvestmentCopy: {
    flex: 1,
    minWidth: 0,
  },
  investmentCode: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: 3,
  },
  investmentReward: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.success,
  },
  recentName: {
    flex: 1,
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  recentMeta: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  recentAmount: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.success,
  },
});
