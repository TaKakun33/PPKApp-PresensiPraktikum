// FILE AKMAL (feat/auth-leave-ai) — SRS-12.
// Tampilan selama status auth "loading". Jika profil tak kunjung terbaca (mis. offline) tampil pesan
// dengan tombol "Coba lagi" dan "Keluar", alih-alih memaksa pengguna logout.
import { Alert, Button, View } from 'react-native';

import ErrorState from '../components/ErrorState';
import LoadingState from '../components/LoadingState';
import { colors } from '../constants/theme';
import { useAuth } from '../context/AuthContext';

export default function AuthLoadingGate({ message = 'Memeriksa sesi login...' }: { message?: string }) {
  const { state, profileError, retryProfile, signOut } = useAuth();

  const authenticatedAslab = state.status === 'authenticated' && state.profile.role === 'aslab';
  if (!profileError && !authenticatedAslab) return <LoadingState message={message} />;

  const handleSignOut = async () => {
    try {
      await signOut();
    } catch {
      Alert.alert('Gagal keluar', 'Tidak dapat keluar dari akun. Coba lagi.');
    }
  };

  return (
    <View style={{ flex: 1 }}>
      <ErrorState message={profileError ?? message} onRetry={profileError ? retryProfile : undefined} />
      <View style={{ paddingHorizontal: 24, paddingBottom: 32 }}>
        <Button title="Keluar dari akun" color={colors.danger} onPress={handleSignOut} />
      </View>
    </View>
  );
}
