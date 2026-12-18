export type OtpMode =
  | 'registration'
  | 'forgotMpin'
  | 'changeMpin'
  | 'forgotPassword'
  | 'changePassword';

export type VerifyMobileNumberParams = {
  mode: OtpMode;
  email?: string;
  /** Mobile supplied at sign-in for password recovery. */
  recoveryMobileNumber?: string;
  /** Pending registration mobile (used before profile exists). */
  mobileNumber?: string;
  /** When true, send OTP once on screen entry. */
  sendOtp?: boolean;
};
