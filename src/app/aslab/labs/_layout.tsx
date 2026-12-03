// FILE AKMAL (feat/aslab-lab-management) — SRS-38/39. Stack di dalam tab "Lab": daftar → form / bulk.
// Navbar disembunyikan otomatis saat form/bulk terbuka (lihat FloatingTabBar).
// Header tab memakai ScreenHeader yang sama dengan peran lain (notifikasi, tema, keluar).
import { Stack } from 'expo-router';

import ScreenHeader from '../../../components/ScreenHeader';
import { colors, font } from '../../../constants/theme';

export default function LabsLayout() {
  return (
    <Stack
      screenOptions={{
        headerShown: true,
        headerStyle: { backgroundColor: colors.card },
        headerTintColor: colors.primaryText,
        headerTitleStyle: { color: colors.text, fontFamily: font.bold, fontSize: 17 },
        headerShadowVisible: false,
        contentStyle: { backgroundColor: colors.bg },
      }}
    >
      {/* Daftar lab memakai header tab yang sama dengan tab lain (latar kartu + garis bawah). */}
      <Stack.Screen name="index" options={{ title: 'Master Lab', header: () => <ScreenHeader title="Master Lab" /> }} />
      <Stack.Screen name="form" options={{ title: 'Form Lab' }} />
      <Stack.Screen name="import" options={{ title: 'Bulk Lab' }} />
    </Stack>
  );
}
