import { useState, type SubmitEvent } from 'react';
import { useOutletContext } from 'react-router-dom';
import { AppHeader } from '../components/AppHeader';
import { useAuth } from '../contexts/AuthContext';
import type { AdminOutletContext } from '../layouts/AdminLayout';
import { portalChangePassword, portalChangeUsername } from '../services/authService';
import { PasswordInput } from '../components/PasswordInput';

export function ManagePasswordsPage() {
  const { onOpenMenu } = useOutletContext<AdminOutletContext>();
  const { admin, refresh } = useAuth();
  const [usernamePassword, setUsernamePassword] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [confirmUsername, setConfirmUsername] = useState('');
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isSavingUsername, setIsSavingUsername] = useState(false);

  async function onUsernameSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);

    if (!admin?.user_id) {
      setError('You must be signed in to change the username.');
      return;
    }
    if (newUsername !== confirmUsername) {
      setError('New username and confirmation do not match.');
      return;
    }
    if (!/^[A-Za-z0-9._-]{3,32}$/.test(newUsername.trim())) {
      setError('Username must be 3–32 characters and use only letters, numbers, dots, underscores, or hyphens.');
      return;
    }

    setIsSavingUsername(true);
    try {
      await portalChangeUsername(admin.user_id, usernamePassword, newUsername);
      await refresh();
      setUsernamePassword('');
      setNewUsername('');
      setConfirmUsername('');
      setNotice('Username updated. Use the new username next time you sign in.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update username.');
    } finally {
      setIsSavingUsername(false);
    }
  }

  async function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);

    if (!admin?.user_id) {
      setError('You must be signed in to change the password.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }

    if (newPassword.length < 4) {
      setError('New password must be at least 4 characters.');
      return;
    }

    setIsSaving(true);
    try {
      await portalChangePassword(admin.user_id, oldPassword, newPassword);
      setOldPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setNotice('Password updated successfully. Use the new password next time you sign in.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update password.');
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <>
      <AppHeader
        title="Manage Passwords"
        subtitle="Change your admin username or password."
        onOpenMenu={onOpenMenu}
      />

      {error ? <div className="error-box">{error}</div> : null}
      {notice ? <div className="notice-box">{notice}</div> : null}

      <form className="card settings-card" onSubmit={(event) => void onUsernameSubmit(event)}>
        <h2>Change Username</h2>

        <label className="settings-field">
          <span>Current Username</span>
          <input className="settings-input" value={admin?.user_id ?? ''} readOnly />
        </label>

        <label className="settings-field">
          <span>Current Password</span>
          <PasswordInput
            className="settings-input"
            autoComplete="current-password"
            value={usernamePassword}
            onChange={(event) => setUsernamePassword(event.target.value)}
            required
          />
        </label>

        <label className="settings-field">
          <span>New Username</span>
          <input
            className="settings-input"
            autoComplete="username"
            value={newUsername}
            onChange={(event) => setNewUsername(event.target.value)}
            minLength={3}
            maxLength={32}
            required
          />
        </label>

        <label className="settings-field">
          <span>Confirm New Username</span>
          <input
            className="settings-input"
            autoComplete="username"
            value={confirmUsername}
            onChange={(event) => setConfirmUsername(event.target.value)}
            minLength={3}
            maxLength={32}
            required
          />
        </label>

        <div className="settings-actions">
          <button type="submit" className="primary-btn settings-save" disabled={isSavingUsername}>
            {isSavingUsername ? 'Updating…' : 'Update Username'}
          </button>
        </div>
      </form>

      <form className="card settings-card" onSubmit={(event) => void onSubmit(event)}>
        <h2>Change Password</h2>

        <label className="settings-field">
          <span>Username</span>
          <input className="settings-input" value={admin?.user_id ?? ''} readOnly />
        </label>

        <label className="settings-field">
          <span>Current Password</span>
          <PasswordInput
            className="settings-input"
            autoComplete="current-password"
            value={oldPassword}
            onChange={(event) => setOldPassword(event.target.value)}
            required
          />
        </label>

        <label className="settings-field">
          <span>New Password</span>
          <PasswordInput
            className="settings-input"
            autoComplete="new-password"
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
            required
          />
        </label>

        <label className="settings-field">
          <span>Confirm New Password</span>
          <PasswordInput
            className="settings-input"
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
            required
          />
        </label>

        <div className="settings-actions">
          <button type="submit" className="primary-btn settings-save" disabled={isSaving}>
            {isSaving ? 'Updating…' : 'Update Password'}
          </button>
        </div>
      </form>
    </>
  );
}
