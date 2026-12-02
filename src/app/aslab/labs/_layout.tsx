// FILE AKMAL (feat/aslab-lab-management) — SRS-38/39. Stack di dalam tab "Lab": daftar → form / bulk.
// Navbar disembunyikan otomatis saat form/bulk terbuka (lihat FloatingTabBar).
import { Stack } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { colors, font } from '../../../constants/theme';
import LogoutButton from '../../../navigation/LogoutButton';
import TemaButton from '../../../navigation/TemaButton';

function HeaderAksi() {
  return (
    <View style={styles.aksi}>
      <TemaButton />
      <LogoutButton />
    </View>
  );
}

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
        headerRight: () => <HeaderAksi />,
      }}
    >
      <Stack.Screen name="index" options={{ title: 'Master Lab' }} />
      <Stack.Screen name="form" options={{ title: 'Form Lab' }} />
      <Stack.Screen name="import" options={{ title: 'Bulk Lab' }} />
    </Stack>
  );
}

const styles = StyleSheet.create({
  aksi: { flexDirection: 'row', alignItems: 'center', gap: 10 },
});
