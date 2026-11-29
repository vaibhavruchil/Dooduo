import React from 'react';
import { Tabs } from 'expo-router';
import { View, useColorScheme } from 'react-native';
import { Home, PenTool, Images, Sparkles, HeartHandshake } from 'lucide-react-native';
import { DOODUO_THEMES } from '../../src/shared/theme/tokens';

export default function TabsLayout() {
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const palette = DOODUO_THEMES[scheme];
  const activePillBg = palette.pastels.blush.soft;

  const renderTabIcon = (
    IconComponent: React.ComponentType<{ color: string; size: number }>,
    color: string,
    size: number,
    focused: boolean
  ) => (
    <View
      style={{
        backgroundColor: focused ? activePillBg : 'transparent',
        borderRadius: 999,
        paddingHorizontal: 14,
        paddingVertical: 4,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <IconComponent color={color} size={Math.min(size, 20)} />
    </View>
  );

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: palette.accent,
        tabBarInactiveTintColor: palette.inkMuted,
        tabBarStyle: {
          backgroundColor: palette.surface,
          borderTopColor: palette.border,
          height: 70,
          paddingBottom: 8,
          paddingTop: 6,
        },
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: '700',
          marginTop: 2,
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Home',
          tabBarIcon: ({ color, size, focused }) => renderTabIcon(Home, color, size, focused),
        }}
      />
      <Tabs.Screen
        name="canvas"
        options={{
          title: 'Canvas',
          tabBarIcon: ({ color, size, focused }) => renderTabIcon(PenTool, color, size, focused),
        }}
      />
      <Tabs.Screen
        name="memories"
        options={{
          title: 'Memories',
          tabBarIcon: ({ color, size, focused }) => renderTabIcon(Images, color, size, focused),
        }}
      />
      <Tabs.Screen
        name="together"
        options={{
          title: 'Together',
          tabBarIcon: ({ color, size, focused }) => renderTabIcon(Sparkles, color, size, focused),
        }}
      />
      <Tabs.Screen
        name="us"
        options={{
          title: 'Us',
          tabBarIcon: ({ color, size, focused }) =>
            renderTabIcon(HeartHandshake, color, size, focused),
        }}
      />
    </Tabs>
  );
}
