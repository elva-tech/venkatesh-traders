import 'react-native-url-polyfill/auto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import { getSupabasePublishableKey, getSupabaseUrl } from './env';
import type { Database } from '../types/database';

const supabaseUrl = getSupabaseUrl();
const supabaseProjectRef = new URL(supabaseUrl).hostname.split('.')[0];

if (__DEV__) {
  console.info(`[Supabase] Active project ref: ${supabaseProjectRef}`);
}

export const supabase = createClient<Database>(
  supabaseUrl,
  getSupabasePublishableKey(),
  {
    auth: {
      storage: AsyncStorage,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
  }
);
