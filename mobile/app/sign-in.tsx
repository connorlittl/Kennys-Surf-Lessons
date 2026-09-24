import { useState } from 'react';
import { View, Text, TextInput, ScrollView, KeyboardAvoidingView, Platform } from 'react-native';
import { useRouter } from 'expo-router';
import { useSession } from '@/lib/session';
import { Button, Screen } from '@/components/ui';
import { ApiError } from '@/api/client';
import { C, radius, space, text, weight, heatAt } from '@/design/theme';

export default function SignIn() {
  const { signIn } = useSession();
  const router = useRouter();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setError(null);
    setBusy(true);
    try {
      await signIn(identifier.trim(), password);
      router.replace('/(tabs)/tonight');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not sign in.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ padding: space.xl, paddingTop: 80, flexGrow: 1 }}>
          <View style={{ alignItems: 'center', marginBottom: space.xxl }}>
            <View
              style={{
                width: 60, height: 60, borderRadius: radius.xl,
                backgroundColor: heatAt(0.4),
                alignItems: 'center', justifyContent: 'center', marginBottom: space.md,
              }}
            >
              <Text style={{ fontSize: 30 }}>🔥</Text>
            </View>
            <Text style={{ fontSize: 30, fontWeight: weight.black, color: C.text, letterSpacing: 2 }}>
              RALLY
            </Text>
            <Text style={[text.sub, { marginTop: 6 }]}>Where is everyone going tonight?</Text>
          </View>

          {error ? (
            <View
              accessibilityRole="alert"
              style={{
                backgroundColor: 'rgba(255,69,49,0.14)', padding: space.md,
                borderRadius: radius.md, marginBottom: space.md,
              }}
            >
              <Text style={{ color: C.heatA, fontSize: 13.5 }}>{error}</Text>
            </View>
          ) : null}

          <Text style={[text.faint, { marginBottom: 6 }]}>Email or phone</Text>
          <TextInput
            value={identifier}
            onChangeText={setIdentifier}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            textContentType="username"
            placeholder="you@example.com"
            placeholderTextColor={C.faint}
            accessibilityLabel="Email or phone"
            style={inputStyle}
          />

          <Text style={[text.faint, { marginBottom: 6, marginTop: space.md }]}>Password</Text>
          <TextInput
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            textContentType="password"
            placeholder="••••••••"
            placeholderTextColor={C.faint}
            accessibilityLabel="Password"
            onSubmitEditing={submit}
            returnKeyType="go"
            style={inputStyle}
          />

          <Button
            label="Log in"
            onPress={submit}
            busy={busy}
            disabled={!identifier || !password}
            style={{ marginTop: space.xl }}
          />

          <Text style={[text.faint, { marginTop: space.xl, textAlign: 'center', lineHeight: 18 }]}>
            21+ only. Rally never shares your location — only the venue you say you're going to.
          </Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const inputStyle = {
  backgroundColor: C.panel,
  borderWidth: 1,
  borderColor: C.line,
  borderRadius: radius.md,
  paddingHorizontal: 14,
  paddingVertical: 13,
  color: C.text,
  fontSize: 15,
} as const;
