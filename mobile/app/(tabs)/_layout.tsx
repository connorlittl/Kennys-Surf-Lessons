import { Tabs, Redirect } from 'expo-router';
import { Text, View, ActivityIndicator } from 'react-native';
import { useSession } from '@/lib/session';
import { C, weight } from '@/design/theme';

/** Emoji tab glyphs keep the prototype's look without a vector-icon dependency. */
function TabIcon({ glyph, focused }: { glyph: string; focused: boolean }) {
  return <Text style={{ fontSize: 19, opacity: focused ? 1 : 0.5 }}>{glyph}</Text>;
}

export default function TabsLayout() {
  const { user, loading } = useSession();

  if (loading) {
    return (
      <View style={{ flex: 1, backgroundColor: C.bg, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator color={C.go} />
      </View>
    );
  }
  // Every tab is behind auth; guarding here means no screen has to check.
  if (!user) return <Redirect href="/sign-in" />;

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarStyle: {
          backgroundColor: C.bg,
          borderTopColor: C.line,
          borderTopWidth: 1,
          height: 62,
          paddingTop: 6,
          paddingBottom: 8,
        },
        tabBarActiveTintColor: C.text,
        tabBarInactiveTintColor: C.faint,
        tabBarLabelStyle: { fontSize: 10, fontWeight: weight.bold },
        sceneStyle: { backgroundColor: C.bg },
      }}
    >
      <Tabs.Screen
        name="tonight"
        options={{ title: 'Tonight', tabBarIcon: ({ focused }) => <TabIcon glyph="🔥" focused={focused} /> }}
      />
      <Tabs.Screen
        name="friends"
        options={{ title: 'Friends', tabBarIcon: ({ focused }) => <TabIcon glyph="👥" focused={focused} /> }}
      />
      <Tabs.Screen
        name="djs"
        options={{ title: 'DJs', tabBarIcon: ({ focused }) => <TabIcon glyph="🎧" focused={focused} /> }}
      />
      <Tabs.Screen
        name="chats"
        options={{ title: 'Chat', tabBarIcon: ({ focused }) => <TabIcon glyph="💬" focused={focused} /> }}
      />
      <Tabs.Screen
        name="profile"
        options={{ title: 'Profile', tabBarIcon: ({ focused }) => <TabIcon glyph="👤" focused={focused} /> }}
      />
    </Tabs>
  );
}
