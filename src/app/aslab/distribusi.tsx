import GuardDistribusi from '../../components/distribusi/GuardDistribusi';
import LabDistributionScreen from '../../screens/LabDistributionScreen';

export default function AslabDistribusiRoute() {
  return (
    <GuardDistribusi>
      <LabDistributionScreen />
    </GuardDistribusi>
  );
}