export type ReferralRewardStatus = 'credited';

export interface ReferralSettings {
  referralRate: number;
  tdsRate: number;
}

export interface ReferralStats {
  referralCode: string;
  totalReferrals: number;
  totalEarnings: number;
  pendingEarnings: number;
  referralRate: number;
  tdsRate: number;
}

export interface ReferralHistoryItem {
  id: string;
  referredUserId: string | null;
  investmentId: string | null;
  referredName: string;
  investmentCode: string;
  capitalAmount: number;
  referralRate: number;
  netBonus: number;
  referralCode: string;
  createdAt: string;
  investmentDate: string | null;
  creditedOn: string | null;
  periodIndex: number;
}

export interface ReferralStatsDisplay {
  totalReferralsLabel: string;
  totalReferralsFooter: string;
  totalEarningsLabel: string;
  totalEarningsFooter: string;
  pendingLabel: string;
  pendingFooter: string;
}

export interface ReferralHistoryDisplay {
  id: string;
  name: string;
  totalAmount: string;
  months: {
    id: string;
    label: string;
    totalAmount: string;
    investments: {
      id: string;
      code: string;
      date: string;
      credited: string;
      principal: string;
      referralRate: string;
      reward: string;
    }[];
  }[];
}
