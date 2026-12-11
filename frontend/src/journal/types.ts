import type {
  AppState,
  ExerciseRecord,
  SetData,
} from '../../../shared/schemas';

export type UpdateJournal = (change: (draft: AppState) => void) => void;

export type UpdateSet = (
  set: SetData,
  values: Partial<SetData>,
  exercise: ExerciseRecord,
) => void;
