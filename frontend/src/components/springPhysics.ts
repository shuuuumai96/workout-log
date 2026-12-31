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

export type VelocitySampler = {
  reset: (value: number, time?: number) => void;
  record: (value: number, time?: number) => void;
  velocity: (releaseTime?: number) => number;
};

export type SpringAnimationOptions = {
  from: number;
  target: number;
  initialVelocity?: number;
  params?: SpringParams;
  onFrame: (value: number) => void;
  onComplete?: () => void;
};

export type SpringAnimatorEnvironment = {
  now?: () => number;
  requestFrame?: (callback: FrameRequestCallback) => number;
  cancelFrame?: (id: number) => void;
  isReducedMotion?: () => boolean;
};

export type SpringAnimator = {
  animateTo: (options: SpringAnimationOptions) => void;
  stop: () => void;
  getVelocity: () => number;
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
const DEFAULT_VELOCITY_WINDOW_MS = 90;
const DEFAULT_MAX_VELOCITY_SAMPLES = 10;
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

type PointerSample = {
  value: number;
  time: number;
};

/** OS・ブラウザで「視差効果を減らす」設定が有効か判定する。 */
export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia(REDUCED_MOTION_QUERY).matches
  );
}

/**
 * 指数減衰に基づく慣性プロジェクション関数。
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

/**
 * 直近ウィンドウ内のポインタ座標サンプルからリリース速度（px/s）を推定する1次元サンプラー。
 * 指を止めてから離した場合はウィンドウ超過とみなして 0 を返し、誤フリックを防ぐ。
 */
export function createVelocitySampler(
  windowMs = DEFAULT_VELOCITY_WINDOW_MS,
  maxSamples = DEFAULT_MAX_VELOCITY_SAMPLES,
): VelocitySampler {
  let samples: PointerSample[] = [];

  return {
    reset(value: number, time = performance.now()) {
      samples = [{ value, time }];
    },
    record(value: number, time = performance.now()) {
      samples.push({ value, time });
      if (samples.length > maxSamples) {
        samples.shift();
      }
    },
    velocity(releaseTime = performance.now()): number {
      if (samples.length < 2) {
        return 0;
      }

      const latest = samples[samples.length - 1];

      if (releaseTime - latest.time > windowMs) {
        return 0;
      }

      const cutoff = latest.time - windowMs;
      let oldest = samples[0];

      for (let index = samples.length - 2; index >= 0; index -= 1) {
        oldest = samples[index];
        if (oldest.time <= cutoff) {
          break;
        }
      }

      const dtMs = latest.time - oldest.time;

      return dtMs > 0 ? ((latest.value - oldest.value) / dtMs) * 1000 : 0;
    },
  };
}

/**
 * `requestAnimationFrame` で割り込み可能なスプリング補間を駆動するアニメーター。
 * `prefers-reduced-motion: reduce` 環境では補間を省いて即時完了する。
 */
export function createSpringAnimator(
  environment: SpringAnimatorEnvironment = {},
): SpringAnimator {
  const now = environment.now ?? (() => performance.now());
  const requestFrame =
    environment.requestFrame ?? ((cb) => requestAnimationFrame(cb));
  const cancelFrame =
    environment.cancelFrame ?? ((id) => cancelAnimationFrame(id));
  const isReducedMotion = environment.isReducedMotion ?? prefersReducedMotion;

  let rafId: number | null = null;
  let velocity = 0;

  function stop() {
    if (rafId !== null) {
      cancelFrame(rafId);
      rafId = null;
    }
  }

  function animateTo(options: SpringAnimationOptions) {
    stop();

    if (isReducedMotion()) {
      velocity = 0;
      options.onFrame(options.target);
      options.onComplete?.();

      return;
    }

    let current = options.from;

    velocity = options.initialVelocity ?? 0;
    const params = options.params ?? DEFAULT_SPRING;
    let lastTime = now();

    const tick: FrameRequestCallback = (timestamp) => {
      const dt = (timestamp - lastTime) / 1000;

      lastTime = timestamp;
      const next = stepSpring(current, options.target, velocity, dt, params);

      current = next.value;
      velocity = next.velocity;
      options.onFrame(next.value);

      if (next.settled) {
        rafId = null;
        options.onComplete?.();

        return;
      }

      rafId = requestFrame(tick);
    };

    rafId = requestFrame(tick);
  }

  return {
    animateTo,
    stop,
    getVelocity: () => velocity,
  };
}
