import { useEffect, useState, type SubmitEvent } from 'react';
import { useOutletContext } from 'react-router-dom';
import { AppHeader } from '../components/AppHeader';
import { useAuth } from '../contexts/AuthContext';
import type { AdminOutletContext } from '../layouts/AdminLayout';
import { getAdminPortalPassword, portalUpdateCredentials } from '../services/authService';
import { PasswordInput } from '../components/PasswordInput';

export function ManagePasswordsPage() {
  const { onOpenMenu } = useOutletContext<AdminOutletContext>();
  const { admin, refresh } = useAuth();
  const [username, setUsername] = useState(admin?.user_id ?? '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isEditing, setIsEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    setUsername(admin?.user_id ?? '');
    if (!admin?.user_id) {
      setCurrentPassword('');
      return;
    }
    let cancelled = false;
    void getAdminPortalPassword(admin.user_id)
      .then((password) => { if (!cancelled) setCurrentPassword(password); })
      .catch((err) => { if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to load current password.'); });
    return () => { cancelled = true; };
  }, [admin?.user_id]);

  function onEdit() {
    setUsername(admin?.user_id ?? '');
    setNewPassword('');
    setConfirmPassword('');
    setError(null);
    setNotice(null);
    setIsEditing(true);
  }

  async function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);

    if (!admin?.user_id) {
      setError('You must be signed in to update your credentials.');
      return;
    }
    if (!/^[A-Za-z0-9._-]{3,32}$/.test(username.trim())) {
      setError('Username must be 3–32 characters and use only letters, numbers, dots, underscores, or hyphens.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }
    if (newPassword && newPassword.length < 4) {
      setError('New password must be at least 4 characters.');
      return;
    }
    if (!currentPassword) {
      setError('Enter your current password to save changes.');
      return;
    }
    if (username.trim() === admin.user_id && !newPassword) {
      setError('Change the username or enter a new password before saving.');
      return;
    }

    setIsSaving(true);
    try {
      await portalUpdateCredentials(
        admin.user_id,
        currentPassword,
        username.trim() === admin.user_id ? null : username.trim(),
        newPassword || null
      );
      await refresh();
      setCurrentPassword(newPassword || await getAdminPortalPassword(username.trim()));
      setNewPassword('');
      setConfirmPassword('');
      setIsEditing(false);
      setNotice('Account details updated successfully. Use the updated credentials next time you sign in.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update account details.');
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <>
      <AppHeader
        title="Manage Passwords"
        subtitle="Edit your admin username or password."
        onOpenMenu={onOpenMenu}
      />

      {error ? <div className="error-box">{error}</div> : null}
      {notice ? <div className="notice-box">{notice}</div> : null}

      <form className="card settings-card" onSubmit={(event) => void onSubmit(event)}>
        <h2>Account Credentials</h2>

        <label className="settings-field">
          <span>Username</span>
          <input
            className="settings-input"
            autoComplete="username"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            readOnly={!isEditing}
            minLength={3}
            maxLength={32}
          />
        </label>

        <label className="settings-field">
          <span>Current Password</span>
          <PasswordInput
            className="settings-input"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(event) => setCurrentPassword(event.target.value)}
            disabled={!isEditing}
            required={isEditing}
          />
        </label>

        <label className="settings-field">
          <span>New Password</span>
          <PasswordInput
            className="settings-input"
            autoComplete="new-password"
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
            disabled={!isEditing}
          />
        </label>

        <label className="settings-field">
          <span>Confirm New Password</span>
          <PasswordInput
            className="settings-input"
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
            disabled={!isEditing}
          />
        </label>

        <div className="settings-actions">
          <button type="button" className="primary-btn settings-save" onClick={onEdit} disabled={isEditing || isSaving}>
            Edit
          </button>
          <button type="submit" className="primary-btn settings-save" disabled={!isEditing || isSaving}>
            {isSaving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </>
  );
}
