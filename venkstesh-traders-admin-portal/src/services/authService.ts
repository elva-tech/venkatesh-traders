import { ADMIN_SESSION_KEY, type PortalSession } from '../lib/authConfig';
import { supabase } from '../lib/supabase';
import { parseRpcError } from '../utils/format';

export function readPortalSession(): PortalSession | null {
  try {
    const raw = localStorage.getItem(ADMIN_SESSION_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as PortalSession;
    if (!parsed?.username || !parsed.token) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function validatePortalSession(token: string): Promise<boolean> {
  const { data, error } = await supabase.rpc('admin_portal_validate_session', {
    p_token: token,
  });
  if (error) {
    return false;
  }
  return data === true;
}

export function writePortalSession(username: string, token?: string): PortalSession {
  const previous = readPortalSession();
  const session: PortalSession = {
    username,
    loggedInAt: new Date().toISOString(),
    token: token ?? previous?.token,
  };
  localStorage.setItem(ADMIN_SESSION_KEY, JSON.stringify(session));
  return session;
}

export function clearPortalSession() {
  localStorage.removeItem(ADMIN_SESSION_KEY);
}

export async function portalLogin(username: string, password: string): Promise<PortalSession> {
  const { data, error } = await supabase.rpc('admin_portal_login', {
    p_username: username.trim(),
    p_password: password,
  });

  if (error) {
    throw new Error(parseRpcError(error));
  }

  const row = (data ?? {}) as { ok?: boolean; username?: string; token?: string };
  if (!row.ok || !row.username) {
    throw new Error('Invalid username or password.');
  }

  return writePortalSession(row.username, row.token);
}

export async function portalChangePassword(
  username: string,
  oldPassword: string,
  newPassword: string
): Promise<void> {
  const { data, error } = await supabase.rpc('admin_portal_change_password', {
    p_username: username.trim(),
    p_old_password: oldPassword,
    p_new_password: newPassword,
  });

  if (error) {
    throw new Error(parseRpcError(error));
  }

  const row = (data ?? {}) as { ok?: boolean };
  if (!row.ok) {
    throw new Error('Unable to update password.');
  }
}

export async function portalChangeUsername(
  currentUsername: string,
  password: string,
  newUsername: string
): Promise<PortalSession> {
  const { data, error } = await supabase.rpc('admin_portal_change_username', {
    p_username: currentUsername.trim(),
    p_password: password,
    p_new_username: newUsername.trim(),
  });

  if (error) {
    throw new Error(parseRpcError(error));
  }

  const row = (data ?? {}) as { ok?: boolean; username?: string };
  if (!row.ok || !row.username) {
    throw new Error('Unable to update username.');
  }

  return writePortalSession(row.username);
}

export async function portalUpdateCredentials(
  username: string,
  currentPassword: string,
  newUsername: string | null,
  newPassword: string | null
): Promise<PortalSession> {
  const { data, error } = await supabase.rpc('admin_portal_update_credentials', {
    p_username: username.trim(),
    p_current_password: currentPassword,
    p_new_username: newUsername,
    p_new_password: newPassword,
  });

  if (error) {
    throw new Error(parseRpcError(error));
  }

  const row = (data ?? {}) as { ok?: boolean; username?: string };
  if (!row.ok || !row.username) {
    throw new Error('Unable to update account credentials.');
  }

  return writePortalSession(row.username);
}

export async function getAdminPortalPassword(username: string): Promise<string> {
  const { data, error } = await supabase.rpc('admin_portal_get_password', {
    p_username: username.trim(),
  });
  if (error) throw new Error(parseRpcError(error));
  return typeof data === 'string' ? data : '';
}

export function portalSignOut() {
  const token = readPortalSession()?.token;
  clearPortalSession();
  if (token) {
    void supabase.rpc('admin_portal_logout', { p_token: token });
  }
}
