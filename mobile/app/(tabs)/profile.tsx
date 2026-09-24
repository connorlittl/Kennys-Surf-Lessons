import { View, Text, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSession } from '@/lib/session';
import { Avatar, Button, Eyebrow, Panel, Screen } from '@/components/ui';
import { C, space, text, weight } from '@/design/theme';

export default function ProfileScreen() {
  const insets = useSafeAreaInsets();
  const { user, signOut } = useSession();
  if (!user) return null;

  const p = user.privacy;
  const rows: [string, string][] = [
    ['Profile visibility', p.profile_visibility],
    ['Show me in People Going', p.show_in_people_going ? 'On' : 'Off'],
    ['Who sees my plans', p.rsvp_visibility],
    ['Who can message me', p.who_can_message],
  ];

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: space.lg, paddingTop: insets.top + space.lg, paddingBottom: insets.bottom + 90 }}>
        <Text style={text.h1}>You</Text>

        <View style={{ alignItems: 'center', marginTop: space.xl }}>
          <Avatar name={user.first_name} size={92} ring={C.go} />
          <Text style={{ ...text.h2, marginTop: space.md }}>
            {user.first_name}{user.age ? `, ${user.age}` : ''}
          </Text>
          {user.bio ? <Text style={[text.sub, { marginTop: 4, textAlign: 'center' }]}>{user.bio}</Text> : null}
          {user.interests.length ? (
            <Text style={[text.faint, { marginTop: 4 }]}>{user.interests.join(' · ')}</Text>
          ) : null}
        </View>

        <View style={{ marginTop: space.xxl, marginBottom: space.sm }}><Eyebrow>Privacy</Eyebrow></View>
        <Panel>
          {rows.map(([label, value], i) => (
            <View
              key={label}
              style={{
                flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
                paddingVertical: 11,
                borderTopWidth: i === 0 ? 0 : 1, borderTopColor: C.line,
              }}
            >
              <Text style={text.body}>{label}</Text>
              <Text style={{ ...text.sub, fontWeight: weight.bold }}>{value}</Text>
            </View>
          ))}
        </Panel>
        <Text style={[text.faint, { marginTop: space.sm, lineHeight: 17 }]}>
          Rally never shares your location. Other people only see the venue you chose.
        </Text>

        <Button label="Log out" kind="ghost" onPress={() => void signOut()} style={{ marginTop: space.xxl }} />
      </ScrollView>
    </Screen>
  );
}
