/**
 * Session token storage. expo-secure-store is Keychain/Keystore on device, but
 * it does not exist on web — there the token lives in localStorage, which is
 * the same trade the web client already makes.
 */
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

const KEY = 'rally.session.token';

export async function saveToken(token: string): Promise<void> {
  if (Platform.OS === 'web') {
    try { window.localStorage.setItem(KEY, token); } catch { /* private mode */ }
    return;
  }
  await SecureStore.setItemAsync(KEY, token);
}

export async function loadToken(): Promise<string | null> {
  if (Platform.OS === 'web') {
    try { return window.localStorage.getItem(KEY); } catch { return null; }
  }
  return SecureStore.getItemAsync(KEY);
}

export async function clearToken(): Promise<void> {
  if (Platform.OS === 'web') {
    try { window.localStorage.removeItem(KEY); } catch { /* private mode */ }
    return;
  }
  await SecureStore.deleteItemAsync(KEY);
}
