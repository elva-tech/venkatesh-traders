import React, { useEffect } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Text, TouchableOpacity, View, StyleSheet } from 'react-native';
import { useOtpCountdown } from '../../hooks/useOtpCountdown';
import { authColors } from '../../theme/authColors';

type Props = {
  expiresInSeconds: number;
  resendCooldownSeconds: number;
  resetKey: number;
  isSendingOtp: boolean;
  isResendingOtp: boolean;
  onAvailabilityChange: (isExpired: boolean, canResend: boolean) => void;
  onResend: () => void;
};

function OtpCountdownSection({
  expiresInSeconds,
  resendCooldownSeconds,
  resetKey,
  isSendingOtp,
  isResendingOtp,
  onAvailabilityChange,
  onResend,
}: Props) {
  const { formattedExpires, formattedResend, canResend, isExpired } =
    useOtpCountdown({
      expiresInSeconds,
      resendCooldownSeconds,
      resetKey,
    });

  useEffect(() => {
    onAvailabilityChange(isExpired, canResend);
  }, [canResend, isExpired, onAvailabilityChange]);

  return (
    <>
      <View style={styles.resendRow}>
        <Ionicons name="time-outline" size={15} color={authColors.textMuted} />
        <Text style={styles.resendCountdown}>
          {isExpired ? (
            <Text style={styles.expiredText}>OTP expired</Text>
          ) : (
            <>
              OTP expires in{' '}
              <Text style={styles.resendBold}>{formattedExpires}</Text>
            </>
          )}
        </Text>
      </View>

      <View style={styles.resendPromptRow}>
        <Text style={styles.resendPrompt}>Didn&apos;t receive the code? </Text>
        <TouchableOpacity
          activeOpacity={canResend && !isResendingOtp ? 0.7 : 1}
          onPress={onResend}
          disabled={!canResend || isResendingOtp || isSendingOtp}
        >
          <Text
            style={[
              styles.resendLink,
              (!canResend || isResendingOtp || isSendingOtp) &&
                styles.resendLinkDisabled,
            ]}
          >
            {isResendingOtp
              ? 'Resending...'
              : canResend
                ? 'Resend OTP'
                : `Resend in ${formattedResend}`}
          </Text>
        </TouchableOpacity>
      </View>
    </>
  );
}

export default React.memo(OtpCountdownSection);

const styles = StyleSheet.create({
  resendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginBottom: 8,
  },
  resendCountdown: {
    fontSize: 13,
    color: authColors.textMuted,
  },
  expiredText: {
    fontWeight: '700',
    color: '#FF3B30',
  },
  resendBold: {
    fontWeight: '700',
    color: authColors.textDark,
  },
  resendPromptRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    flexWrap: 'wrap',
    marginBottom: 20,
  },
  resendPrompt: {
    fontSize: 13,
    color: authColors.textMuted,
  },
  resendLink: {
    fontSize: 13,
    fontWeight: '700',
    color: authColors.gold,
    textDecorationLine: 'underline',
  },
  resendLinkDisabled: {
    opacity: 0.55,
  },
});
