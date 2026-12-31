import { useAtomValue } from 'jotai';
import { useMemo } from 'react';
import { PageHeading } from '../../components/PageHeading';
import { exercisesAtom, journalRevisionAtom } from '../../journal';
import { AnalysisPanel } from './AnalysisPanel';
import type { OverviewMetric } from './analyticsModel';

export type AnalysisPageProps = {
  onSelectDate: (date: string) => void;
  initialMetric?: OverviewMetric;
  initialExerciseId?: string;
};

export default function AnalysisPage({
  onSelectDate,
  initialMetric = 'sets',
  initialExerciseId = '',
}: AnalysisPageProps) {
  const exercises = useAtomValue(exercisesAtom);
  const revision = useAtomValue(journalRevisionAtom);
  const exercisesById = useMemo(
    () => new Map(exercises.map((exercise) => [exercise.id, exercise])),
    [exercises],
  );

  return (
    <div className="analysis-page">
      <PageHeading title="分析" className="mb-3" />
      <AnalysisPanel
        exercises={exercises}
        exercisesById={exercisesById}
        revision={revision}
        initialMetric={initialMetric}
        initialExerciseId={initialExerciseId}
        onSelectDate={onSelectDate}
      />
    </div>
  );
}
