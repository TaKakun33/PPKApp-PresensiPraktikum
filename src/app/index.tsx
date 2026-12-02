// FILE MILIK PM — gate utama: cek auth → redirect ke layar yang tepat.
// Belum login → /login | praktikan → /praktikan/home | asisten → /asisten/home | aslab → /aslab/dashboard
>>>>>>> origin/main
import { Redirect } from 'expo-router';

import { useAuth } from '../context/AuthContext';
import AuthLoadingGate from '../navigation/AuthLoadingGate';

export default function IndexScreen() {
  const { state } = useAuth();

  if (state.status === 'loading') return <AuthLoadingGate />;
  if (state.status === 'unauthenticated') return <Redirect href="/login" />;

  const role = state.profile.role;
  if (role === 'asisten') return <Redirect href="/asisten/home" />;
  if (role === 'praktikan') return <Redirect href="/praktikan/home" />;
  if (role === 'aslab') return <Redirect href="/aslab/dashboard" />;

  return <AuthLoadingGate message="Role profil tidak dikenali." />;
}
>>>>>>> origin/main
