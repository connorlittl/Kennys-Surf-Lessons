/**
 * Your rooms. A room exists because you RSVP'd — cancel and it disappears from
 * here, which is the backend's rule showing through rather than a UI decision.
 */
import { useCallback, useState } from 'react';
import { View, Text, FlatList, RefreshControl, Pressable } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, ApiError } from '@/api/client';
import type { ChatSummary } from '@/api/types';
import { Avatar, Chip, Screen, StateView } from '@/components/ui';
import { C, space, text, weight } from '@/design/theme';

export default function ChatsScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [chats, setChats] = useState<ChatSummary[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (isRefresh = false) => {
    isRefresh ? setRefreshing(true) : setLoading(true);
    try {
      const res = await api.chats();
      setChats(res.chats);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load your rooms.');
    } finally {
      isRefresh ? setRefreshing(false) : setLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  return (
    <Screen>
      <View style={{ paddingTop: insets.top + space.md, paddingHorizontal: space.lg, paddingBottom: space.sm }}>
        <Text style={text.h1}>Your rooms</Text>
      </View>

      {loading && !chats ? <StateView kind="loading" /> : null}
      {error && !chats ? (
        <StateView kind="error" title="Couldn't load your rooms" body={error}
          action={{ label: 'Try again', onPress: () => void load() }} />
      ) : null}

      {chats ? (
        <FlatList
          data={chats}
          keyExtractor={(c) => `${c.venue_id}-${c.night_date}`}
          contentContainerStyle={{ paddingBottom: insets.bottom + 90, flexGrow: 1 }}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} tintColor={C.go} />
          }
          ListEmptyComponent={
            <StateView
              kind="empty"
              title="No rooms yet"
              body="Say you're going to a bar and its room for that night opens up."
              action={{ label: 'Find somewhere', onPress: () => router.push('/(tabs)/tonight') }}
            />
          }
          renderItem={({ item }) => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${item.venue_name}, ${item.label.full}`}
              onPress={() => router.push(`/chat/${item.venue_id}/${item.night_date}`)}
              style={({ pressed }) => ({
                flexDirection: 'row', alignItems: 'center', gap: space.md,
                paddingHorizontal: space.lg, paddingVertical: 12,
                borderBottomWidth: 1, borderBottomColor: C.line,
                backgroundColor: pressed ? C.panel : 'transparent',
              })}
            >
              <Avatar name={item.venue_name} size={44} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                  <Text style={{ ...text.body, fontWeight: weight.bold }} numberOfLines={1}>
                    {item.venue_name}
                  </Text>
                  {item.archived ? <Chip label="Closed" /> : null}
                </View>
                <Text style={text.faint} numberOfLines={1}>
                  {item.last_message ?? `${item.going} going · say something`}
                </Text>
              </View>
              <Text style={text.faint}>
                {item.label.prefix === 'Tonight' ? 'Tonight' : item.label.weekday}
              </Text>
            </Pressable>
          )}
        />
      ) : null}
    </Screen>
  );
}
