// Route tab Kelola Pengguna Aslab. Isi layar ada di screens/KelolaUserScreen.tsx.
import RoleGuard from '../../navigation/RoleGuard';
import KelolaUserScreen from '../../screens/KelolaUserScreen';

export default function AslabPenggunaRoute() {
  return (
    <RoleGuard role="aslab">
      <KelolaUserScreen />
    </RoleGuard>
  );
}
