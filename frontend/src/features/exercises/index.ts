export const loadExerciseLibrary = () =>
  import('./ExerciseLibrary').then((module) => ({
    default: module.ExerciseLibrary,
  }));

export const loadExerciseSelection = () => import('./ExerciseSelection');
