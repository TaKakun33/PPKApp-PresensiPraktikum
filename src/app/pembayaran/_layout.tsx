// FILE MILIK ZHAFRAN (feat/midtrans-payment) — SRS-45 & SRS-46.
// Stack route /pembayaran/* khusus praktikan (dijaga RoleGuard).
import { Stack } from 'expo-router';

import { colors, font } from '../../constants/theme';
import RoleGuard from '../../navigation/RoleGuard';

export default function PembayaranLayout() {
  return (
    <RoleGuard role="praktikan">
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
        <Stack.Screen name="index" options={{ title: 'Tagihan Denda' }} />
        <Stack.Screen name="riwayat" options={{ title: 'Riwayat Pembayaran' }} />
      </Stack>
    </RoleGuard>
  );
}
