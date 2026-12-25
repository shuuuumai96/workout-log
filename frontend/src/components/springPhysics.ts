export type SpringParams = {
  /** 減衰比。1.0 = 臨界減衰（オーバーシュートなし）、0.8前後 = フリック後の軽い弾み。 */
  dampingRatio: number;
  /** 応答時間（秒）。小さいほど機敏に目標へ収束する。 */
  response: number;
};

export type SpringState = {
  value: number;
  velocity: number;
  settled: boolean;
};

export const DEFAULT_SPRING: SpringParams = {
  dampingRatio: 1.0,
  response: 0.32,
};

export const MOMENTUM_SPRING: SpringParams = {
  dampingRatio: 0.85,
  response: 0.3,
};

const SETTLE_POSITION_EPSILON = 0.5;
const SETTLE_VELOCITY_EPSILON = 5;
const MAX_STEP_SECONDS = 1 / 120;

/**
 * Apple "Designing Fluid Interfaces" の指数減衰プロジェクション関数。
 * リリース時の速度（px/s）から自然な停止予測距離（px）を算出する。
 */
export function projectMomentum(
  initialVelocityPxPerSec: number,
  decelerationRate = 0.998,
): number {
  return (
    ((initialVelocityPxPerSec / 1000) * decelerationRate) /
    (1 - decelerationRate)
  );
}

/**
 * 境界を超えたドラッグ量に連続的な抵抗（ラバーバンド）を適用する。
 */
export function rubberband(
  overshoot: number,
  dimension: number,
  constant = 0.55,
): number {
  if (dimension <= 0) {
    return 0;
  }

  return (
    (overshoot * dimension * constant) /
    (dimension + constant * Math.abs(overshoot))
  );
}

/**
 * 現在位置と現在速度から次フレームのスプリング状態を進める。
 * 任意のタイミングで目標値や速度を差し替えても連続性が保たれる。
 */
export function stepSpring(
  current: number,
  target: number,
  velocity: number,
  dtSeconds: number,
  params: SpringParams = DEFAULT_SPRING,
): SpringState {
  const safeResponse = Math.max(0.05, params.response);
  const omega = (2 * Math.PI) / safeResponse;
  const stiffness = omega * omega;
  const damping = 2 * params.dampingRatio * omega;
  const clampedDt = Math.min(Math.max(dtSeconds, 0), 0.05);

  let pos = current;
  let vel = velocity;
  let remaining = clampedDt;

  while (remaining > 0) {
    const step = Math.min(remaining, MAX_STEP_SECONDS);
    const displacement = pos - target;
    const acceleration = -stiffness * displacement - damping * vel;

    vel += acceleration * step;
    pos += vel * step;
    remaining -= step;
  }

  const settled =
    Math.abs(pos - target) <= SETTLE_POSITION_EPSILON &&
    Math.abs(vel) <= SETTLE_VELOCITY_EPSILON;

  if (settled) {
    return { value: target, velocity: 0, settled: true };
  }

  return { value: pos, velocity: vel, settled: false };
}
