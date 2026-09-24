/** Boot gate: wait for the stored session, then route to the app or sign-in. */
import { Redirect } from 'expo-router';
import { View, ActivityIndicator } from 'react-native';
import { useSession } from '@/lib/session';
import { C } from '@/design/theme';

export default function Index() {
  const { user, loading } = useSession();
  if (loading) {
    return (
      <View style={{ flex: 1, backgroundColor: C.bg, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator color={C.go} />
      </View>
    );
  }
  return <Redirect href={user ? '/(tabs)/tonight' : '/sign-in'} />;
}
