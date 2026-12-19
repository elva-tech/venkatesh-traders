import { useState, type SubmitEvent } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { PasswordInput } from '../components/PasswordInput';
import { supabase } from '../lib/supabase';

type Step = 'login' | 'otp' | 'reset';

export function LoginPage() {
  const { status, signIn } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [step, setStep] = useState<Step>('login');
  const [otp, setOtp] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  if (status === 'admin') {
    return <Navigate to="/" replace />;
  }

  async function invokeAdminReset(body: Record<string, string>) {
    const { data, error: invokeError } = await supabase.functions.invoke<{
      success?: boolean;
      message?: string;
      resetToken?: string;
    }>('otp', { body: { ...body, mode: 'adminForgotPassword' } });
    if (invokeError) {
      throw new Error(invokeError.message || 'Password reset request failed.');
    }
    if (!data?.success) {
      throw new Error(data?.message || 'Password reset request failed.');
    }
    return data;
  }

  async function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setIsSubmitting(true);
    try {
      await signIn(username, password);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in');
    } finally {
      setIsSubmitting(false);
    }
  }

  async function sendResetOtp() {
    setError(null);
    setNotice(null);
    setIsSubmitting(true);
    try {
      const data = await invokeAdminReset({ action: 'send' });
      setStep('otp');
      setNotice(data.message || 'OTP sent to +91 81238XXXXX.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send OTP.');
    } finally {
      setIsSubmitting(false);
    }
  }

  async function verifyResetOtp(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setIsSubmitting(true);
    try {
      const data = await invokeAdminReset({ action: 'verify', otp: otp.trim() });
      if (!data.resetToken) throw new Error('OTP verified but reset could not continue.');
      setResetToken(data.resetToken);
      setStep('reset');
      setNotice('OTP verified. Set a new admin password.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'OTP verification failed.');
    } finally {
      setIsSubmitting(false);
    }
  }

  async function saveNewPassword(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (newPassword.length < 4) {
      setError('New password must be at least 4 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }
    setIsSubmitting(true);
    try {
      await invokeAdminReset({
        action: 'completePasswordReset',
        resetToken,
        newPassword,
      });
      setStep('login');
      setPassword('');
      setOtp('');
      setResetToken('');
      setNewPassword('');
      setConfirmPassword('');
      setNotice('Password updated. Sign in with the new password.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update password.');
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="auth-screen">
      {step === 'login' ? (
        <form className="auth-card" onSubmit={(event) => void onSubmit(event)}>
          <img src="/logo-mark.png" alt="" width={48} height={48} />
          <h1>Admin Portal</h1>
          <p>Sign in with your admin username and password.</p>
          {error ? <div className="error-box">{error}</div> : null}
          {notice ? <div className="notice-box">{notice}</div> : null}
          <label>
            Username
            <input
              type="text"
              autoComplete="username"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              required
            />
          </label>
          <label>
            Password
            <PasswordInput
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
          </label>
          <button type="submit" className="primary-btn" disabled={isSubmitting}>
            {isSubmitting ? 'Signing in…' : 'Sign in'}
          </button>
          <button type="button" className="ghost-btn" disabled={isSubmitting} onClick={() => void sendResetOtp()}>
            Forgot password
          </button>
        </form>
      ) : null}

      {step === 'otp' ? (
        <form className="auth-card" onSubmit={(event) => void verifyResetOtp(event)}>
          <img src="/logo-mark.png" alt="" width={48} height={48} />
          <h1>Verify OTP</h1>
          <p>Enter the OTP sent to +91 81238XXXXX.</p>
          {error ? <div className="error-box">{error}</div> : null}
          {notice ? <div className="notice-box">{notice}</div> : null}
          <label>
            OTP
            <input
              inputMode="numeric"
              autoComplete="one-time-code"
              value={otp}
              onChange={(event) => setOtp(event.target.value.replace(/\D/g, '').slice(0, 6))}
              required
            />
          </label>
          <button type="submit" className="primary-btn" disabled={isSubmitting || otp.length !== 6}>
            {isSubmitting ? 'Verifying…' : 'Verify OTP'}
          </button>
          <button type="button" className="ghost-btn" disabled={isSubmitting} onClick={() => void sendResetOtp()}>
            Resend OTP
          </button>
          <button type="button" className="ghost-btn" onClick={() => { setStep('login'); setError(null); }}>
            Back to sign in
          </button>
        </form>
      ) : null}

      {step === 'reset' ? (
        <form className="auth-card" onSubmit={(event) => void saveNewPassword(event)}>
          <img src="/logo-mark.png" alt="" width={48} height={48} />
          <h1>Set new password</h1>
          <p>Choose a new admin password.</p>
          {error ? <div className="error-box">{error}</div> : null}
          {notice ? <div className="notice-box">{notice}</div> : null}
          <label>
            New password
            <PasswordInput
              autoComplete="new-password"
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
              required
            />
          </label>
          <label>
            Confirm password
            <PasswordInput
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              required
            />
          </label>
          <button type="submit" className="primary-btn" disabled={isSubmitting}>
            {isSubmitting ? 'Saving…' : 'Update password'}
          </button>
        </form>
      ) : null}
    </div>
  );
}
