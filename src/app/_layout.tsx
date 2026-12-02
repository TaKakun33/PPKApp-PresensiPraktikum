// FILE MILIK PM - root layout + provider state bersama.
import {
  PlusJakartaSans_400Regular,
  PlusJakartaSans_500Medium,
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
  PlusJakartaSans_800ExtraBold,
  useFonts,
} from '@expo-google-fonts/plus-jakarta-sans';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';

import { colors, font, isDark } from '../constants/theme';
import { AuthProvider } from '../context/AuthContext';
// Zhafran (feat/push-notif, SRS-34, 36): provider kotak masuk & registrasi notifikasi.
import { NotificationProvider } from '../context/NotificationContext';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [fontsLoaded] = useFonts({
    PlusJakartaSans_400Regular,
    PlusJakartaSans_500Medium,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
    PlusJakartaSans_800ExtraBold,
  });

  useEffect(() => {
    if (fontsLoaded) {
      SplashScreen.hideAsync();
    }
  }, [fontsLoaded]);

  if (!fontsLoaded) return null;

  return (
    <AuthProvider>
      <NotificationProvider>
        <StatusBar style={isDark ? 'light' : 'dark'} />
        <Stack
          screenOptions={{
            headerShown: false,
            headerStyle: { backgroundColor: colors.card },
            headerTintColor: colors.primaryText,
            headerTitleStyle: { color: colors.text, fontFamily: font.bold, fontSize: 17 },
            headerShadowVisible: false,
            contentStyle: { backgroundColor: colors.bg },
          }}
        >
          <Stack.Screen name="index" />
          <Stack.Screen name="login" />
          <Stack.Screen name="praktikan" />
          <Stack.Screen name="asisten" />
          <Stack.Screen name="aslab" />
          <Stack.Screen name="profile" options={{ headerShown: true, title: 'Profil' }} />
          <Stack.Screen name="notifications" options={{ headerShown: true, title: 'Notifikasi' }} />
          <Stack.Screen name="session/[id]" options={{ headerShown: true, title: 'Detail Sesi' }} />
        </Stack>
      </NotificationProvider>
    </AuthProvider>
  );
}
