// Route Dashboard Aslab (SRS-42). Penjaga peran memastikan hanya peran `aslab` yang dapat mengaksesnya.
import RoleGuard from '../../navigation/RoleGuard';
import AslabDashboardScreen from '../../screens/AslabDashboardScreen';

export default function AslabDashboardRoute() {
  return (
    <RoleGuard role="aslab">
      <AslabDashboardScreen />
    </RoleGuard>
>>>>>>> origin/main
  );
}
