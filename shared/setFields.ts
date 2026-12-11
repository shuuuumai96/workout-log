export const SET_TYPES = {
  NORMAL: 'normal',
  WARMUP: 'warmup',
  DROP: 'drop',
} as const;

export const INCLINE_UNITS = {
  PERCENT: '%',
  DEGREES: 'degrees',
} as const;

export const SET_FIELDS = {
  weight_kg: { maximum: 10_000, integer: false },
  reps: { maximum: 10_000, integer: true },
  assistance_kg: { maximum: 10_000, integer: false },
  rir: { maximum: 10, integer: true },
  duration_seconds: { maximum: 604_800, integer: true },
  distance_km: { maximum: 10_000, integer: false },
  incline_value: { maximum: 100, integer: false },
} as const;

export type SetField = keyof typeof SET_FIELDS;

export const SET_FIELD_KEYS = Object.keys(SET_FIELDS) as SetField[];

export const REST_SECONDS = { minimum: 1, maximum: 86_400 } as const;

export const TEXT_MAX_LENGTH = 4000;
