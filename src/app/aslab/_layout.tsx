// FILE AKMAL (feat/aslab-lab-management) — SRS-37/38/39. Layout tab Aslab (navbar sama seperti asisten/praktikan).
// Isi navigasi ada di src/navigation/ (ASLAB_TABS). Perubahan tab/role dikoordinasikan dengan PM.
import RoleGuard from '../../navigation/RoleGuard';
import RoleTabs from '../../navigation/RoleTabs';
import { ASLAB_TABS } from '../../navigation/tabConfig';

export default function AslabLayout() {
  return (
    <RoleGuard role="aslab">
      <RoleTabs tabs={ASLAB_TABS} />
    </RoleGuard>
  );
}
