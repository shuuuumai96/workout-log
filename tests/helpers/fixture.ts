import { emptyState } from '../../shared/state.js';

export function fixture() {
  const state = emptyState();
  const timestamp = new Date().toISOString();
  const common = () => ({
    id: crypto.randomUUID(),
    created_at: timestamp,
    updated_at: timestamp,
  });

  state.exercises.push({
    ...common(),
    name: 'スクワット,"テスト"\n脚',
    muscle_group: '脚',
    equipment: 'barbell',
    tracking_type: 'strength',
    uses_assistance: false,
    is_favorite: false,
    is_archived: false,
    setting_note: '',
  });
  state.workouts.push({ ...common(), local_date: '2026-11-01', notes: '記録' });
  state.workout_exercises.push({
    ...common(),
    exercise_id: state.exercises[0].id,
    session_id: state.workouts[0].id,
    order_index: 0,
    rest_seconds: 180,
    notes: '',
  });
  state.sets.push({
    ...common(),
    workout_exercise_id: state.workout_exercises[0].id,
    set_index: 0,
    weight_kg: 42.5,
    reps: 10,
    assistance_kg: null,
    rir: 2,
    set_type: 'normal',
    is_completed: true,
    notes: '=1+1,"メモ"\n改行',
    duration_seconds: null,
    distance_km: null,
    incline_value: null,
    incline_unit: '%',
  });

  return state;
}
