import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { localDate, shiftDate } from '../shared/domain';
import { BACKUP_SCHEMA_VERSION } from '../shared/schemas';
import { emptyState } from '../shared/state';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT_DIR = resolve(ROOT_DIR, 'docs/images');
const TEMP_DB_PATH = resolve(ROOT_DIR, 'data/readme-images-temp.db');
const SERVER_PORT = Number(process.env.README_IMAGES_PORT || 3199);
const BASE_URL = `http://127.0.0.1:${SERVER_PORT}`;
const CHANNEL = process.env.PLAYWRIGHT_CHANNEL ?? 'chrome';
const MOBILE_VIEWPORT = { width: 390, height: 844 };
const HERO_WIDTH = 1920;
const HERO_HEIGHT = 1110;
const GIF_WIDTH = 320;
const GIF_HEIGHT = 693;

/**
 * テスト用サーバーを起動して `/api/v1/health` が応答するまで待機する。
 * 通常利用の `data/workout.db` には一切触れず、一時 DB だけを使う。
 */
async function startTempServer() {
  cleanupTempDatabase();

  let stderr = '';
  const child = spawn('bun', ['backend/server.ts'], {
    cwd: ROOT_DIR,
    env: {
      ...process.env,
      PORT: String(SERVER_PORT),
      HOST: '127.0.0.1',
      DATABASE_PATH: TEMP_DB_PATH,
      NODE_ENV: 'test',
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });

  child.stderr?.on('data', (chunk) => {
    stderr += chunk.toString('utf8');
  });

  const deadline = Date.now() + 15_000;

  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(
        `一時サーバーが起動中に終了しました (exit=${child.exitCode}): ${stderr}`,
      );
    }

    try {
      const response = await fetch(`${BASE_URL}/api/v1/health`);

      if (response.ok) {
        return child;
      }
    } catch {
      // 起動完了まで待機する
    }

    await sleep(50);
  }

  child.kill('SIGKILL');
  throw new Error(`一時サーバーの起動がタイムアウトしました: ${stderr}`);
}

async function stopServer(child) {
  if (!child || child.exitCode !== null) {
    return;
  }

  await new Promise((resolveStop) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolveStop();
    }, 3000);

    child.once('exit', () => {
      clearTimeout(timer);
      resolveStop();
    });
    child.kill();
  });
}

function cleanupTempDatabase() {
  for (const suffix of ['', '-wal', '-shm']) {
    rmSync(`${TEMP_DB_PATH}${suffix}`, { force: true });
  }
}

function sleep(ms) {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

/**
 * README 用の映えるサンプルデータを生成する。
 * 実行日のローカル日付を基準に相対日付で構築するため、いつ再生成しても
 * ホームの過去7日間グラフと分析の推移グラフに自然なデータが表示される。
 */
function buildShowcaseState({ incompleteThirdBenchSet = false } = {}) {
  const data = emptyState();
  const today = localDate();
  const timestamp = new Date().toISOString();

  const meta = () => ({
    id: randomUUID(),
    created_at: timestamp,
    updated_at: timestamp,
  });

  const exercises = {
    bench: {
      ...meta(),
      name: 'ベンチプレス',
      muscle_group: '胸',
      equipment: 'barbell',
      tracking_type: 'strength',
      uses_assistance: false,
      is_favorite: true,
      is_archived: false,
      setting_note: 'セーフティ高さ3・中指81cmライン',
    },
    legPress: {
      ...meta(),
      name: 'レッグプレス',
      muscle_group: '脚',
      equipment: 'machine',
      tracking_type: 'strength',
      uses_assistance: false,
      is_favorite: true,
      is_archived: false,
      setting_note: 'シート位置4・足幅は肩幅',
    },
    latPull: {
      ...meta(),
      name: 'ラットプルダウン',
      muscle_group: '背中',
      equipment: 'machine',
      tracking_type: 'strength',
      uses_assistance: false,
      is_favorite: false,
      is_archived: false,
      setting_note: '膝パッド上から3番目・広めグリップ',
    },
    bike: {
      ...meta(),
      name: 'エアロバイク',
      muscle_group: '有酸素',
      equipment: 'cardio',
      tracking_type: 'cardio',
      uses_assistance: false,
      is_favorite: false,
      is_archived: false,
      setting_note: '',
    },
  };

  data.exercises.push(...Object.values(exercises));

  const upperTemplate = {
    ...meta(),
    name: '上半身の日',
    description: 'ベンチプレス・ラットプルダウン',
  };
  const lowerTemplate = {
    ...meta(),
    name: '下半身＋有酸素',
    description: 'レッグプレス・エアロバイク',
  };

  data.workout_templates.push(upperTemplate, lowerTemplate);
  data.template_exercises.push(
    {
      id: randomUUID(),
      template_id: upperTemplate.id,
      exercise_id: exercises.bench.id,
      order_index: 0,
      target_sets: 3,
      target_reps: 10,
      notes: '',
    },
    {
      id: randomUUID(),
      template_id: upperTemplate.id,
      exercise_id: exercises.latPull.id,
      order_index: 1,
      target_sets: 3,
      target_reps: 10,
      notes: '',
    },
    {
      id: randomUUID(),
      template_id: lowerTemplate.id,
      exercise_id: exercises.legPress.id,
      order_index: 0,
      target_sets: 3,
      target_reps: 10,
      notes: '',
    },
    {
      id: randomUUID(),
      template_id: lowerTemplate.id,
      exercise_id: exercises.bike.id,
      order_index: 1,
      target_sets: 1,
      target_reps: 0,
      notes: '',
    },
  );

  const schedule = [
    {
      daysAgo: 17,
      notes: 'フォーム確認の日',
      benchKg: 55,
      legKg: 90,
      latKg: null,
      bikeSec: null,
    },
    {
      daysAgo: 14,
      notes: '',
      benchKg: 57.5,
      legKg: null,
      latKg: 42.5,
      bikeSec: 900,
    },
    {
      daysAgo: 10,
      notes: 'インターバル3分で安定',
      benchKg: 60,
      legKg: 95,
      latKg: null,
      bikeSec: null,
    },
    {
      daysAgo: 6,
      notes: '',
      benchKg: 60,
      legKg: null,
      latKg: 45,
      bikeSec: 900,
    },
    {
      daysAgo: 3,
      notes: '次回は65kgに挑戦',
      benchKg: 62.5,
      legKg: 100,
      latKg: 45,
      bikeSec: 1200,
    },
    {
      daysAgo: 0,
      notes: 'ベンチプレス自己ベスト更新',
      benchKg: 65,
      legKg: 100,
      latKg: 47.5,
      bikeSec: 1200,
    },
  ];

  for (const day of schedule) {
    const workout = {
      ...meta(),
      local_date: shiftDate(today, -day.daysAgo),
      notes: day.notes,
    };

    data.workouts.push(workout);
    let orderIndex = 0;

    const addStrength = (exercise, weightKg, setCount, isTodayBench) => {
      const link = {
        ...meta(),
        session_id: workout.id,
        exercise_id: exercise.id,
        order_index: orderIndex++,
        rest_seconds: 180,
        notes: '',
      };

      data.workout_exercises.push(link);

      for (let i = 0; i < setCount; i += 1) {
        const leaveBlank =
          isTodayBench && incompleteThirdBenchSet && i === setCount - 1;

        data.sets.push({
          ...meta(),
          workout_exercise_id: link.id,
          set_index: i,
          weight_kg: leaveBlank ? null : weightKg,
          reps: leaveBlank ? null : 10,
          assistance_kg: null,
          rir: leaveBlank ? null : i === 0 ? 2 : 1,
          set_type: 'normal',
          is_completed: !leaveBlank,
          duration_seconds: null,
          distance_km: null,
          incline_value: null,
          incline_unit: '%',
          notes:
            day.daysAgo === 3 &&
            exercise.id === exercises.bench.id &&
            i === setCount - 1
              ? '次回は65kgに挑戦'
              : '',
        });
      }
    };

    if (day.benchKg !== null) {
      addStrength(exercises.bench, day.benchKg, 3, day.daysAgo === 0);
    }

    if (day.legKg !== null) {
      addStrength(exercises.legPress, day.legKg, 3, false);
    }

    if (day.latKg !== null) {
      addStrength(exercises.latPull, day.latKg, 3, false);
    }

    if (day.bikeSec !== null) {
      const link = {
        ...meta(),
        session_id: workout.id,
        exercise_id: exercises.bike.id,
        order_index: orderIndex++,
        rest_seconds: 180,
        notes: '',
      };

      data.workout_exercises.push(link);
      data.sets.push({
        ...meta(),
        workout_exercise_id: link.id,
        set_index: 0,
        weight_kg: null,
        reps: null,
        assistance_kg: null,
        rir: null,
        set_type: 'normal',
        is_completed: true,
        duration_seconds: day.bikeSec,
        distance_km: day.bikeSec === 1200 ? 6.2 : 4.5,
        incline_value: null,
        incline_unit: '%',
        notes: '',
      });
    }
  }

  return { data, today };
}

async function seedDatabase(data) {
  const bootstrapRes = await fetch(`${BASE_URL}/api/v1/bootstrap`);

  if (!bootstrapRes.ok) {
    throw new Error(
      `bootstrap 取得に失敗しました: ${bootstrapRes.status} ${await bootstrapRes.text()}`,
    );
  }

  const { revision } = await bootstrapRes.json();
  const response = await fetch(`${BASE_URL}/api/v1/import/backup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      backup: {
        schema_version: BACKUP_SCHEMA_VERSION,
        application_version: '0.0.1',
        exported_at: new Date().toISOString(),
        data,
      },
      confirm: true,
      revision,
    }),
  });

  if (!response.ok) {
    throw new Error(
      `シードデータ投入に失敗しました: ${response.status} ${await response.text()}`,
    );
  }
}

async function waitForPageSettled(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await sleep(250);
}

/**
 * ライト・ダークそれぞれのテーマでホーム・記録・分析（ベンチプレス推移）の
 * 3 画面を Retina 解像度で撮影し、3 台並びの Hero 画像（1920x1110）を合成する。
 */
async function generateHeroImages(browser, today) {
  for (const theme of ['light', 'dark']) {
    const context = await browser.newContext({
      viewport: MOBILE_VIEWPORT,
      deviceScaleFactor: 2,
      colorScheme: theme,
      reducedMotion: 'reduce',
    });

    await context.addInitScript((selectedTheme) => {
      window.localStorage.setItem('workout-log-theme', selectedTheme);
    }, theme);

    const page = await context.newPage();

    // 1. ホーム画面
    await page.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
    await page.locator('.status').waitFor({ state: 'visible' });
    await page.locator('.app-scroll').evaluate((el) => el.scrollTo(0, 0));
    await waitForPageSettled(page);
    const homePng = await page.screenshot({ animations: 'disabled' });

    // 2. 記録画面（ベンチプレスの3セット目にフォーカスしてクイック調整バーも見せる）
    await page.goto(`${BASE_URL}/record?date=${today}`, {
      waitUntil: 'networkidle',
    });
    await page
      .getByRole('heading', { name: 'ベンチプレス', exact: true })
      .waitFor({ state: 'visible' });
    await page.locator('.app-scroll').evaluate((el) => el.scrollTo(0, 0));
    await waitForPageSettled(page);
    const recordPng = await page.screenshot({ animations: 'disabled' });

    // 3. 分析画面（ベンチプレスの推定1RM推移グラフ）
    await page.goto(`${BASE_URL}/analysis`, { waitUntil: 'networkidle' });
    await page
      .getByRole('button', { name: 'ベンチプレス', exact: true })
      .first()
      .click();
    await page
      .locator('.history-chart .recharts-surface')
      .first()
      .waitFor({ state: 'visible' });
    await page.locator('.app-scroll').evaluate((el) => el.scrollTo(0, 0));
    await waitForPageSettled(page);
    const analysisPng = await page.screenshot({ animations: 'disabled' });

    await context.close();

    // 3 台の iPhone モックアップを HTML/CSS で合成して 1920x1110 PNG に書き出す
    const composeContext = await browser.newContext({
      viewport: { width: HERO_WIDTH, height: HERO_HEIGHT },
      deviceScaleFactor: 1,
    });
    const composePage = await composeContext.newPage();

    await composePage.setContent(
      buildHeroHtml({
        theme,
        homeDataUrl: `data:image/png;base64,${homePng.toString('base64')}`,
        recordDataUrl: `data:image/png;base64,${recordPng.toString('base64')}`,
        analysisDataUrl: `data:image/png;base64,${analysisPng.toString('base64')}`,
      }),
      { waitUntil: 'load' },
    );
    await waitForPageSettled(composePage);

    const outputPath = resolve(OUTPUT_DIR, `hero-${theme}.png`);

    await composePage.screenshot({
      path: outputPath,
      animations: 'disabled',
    });
    await composeContext.close();

    console.log(`Generated ${outputPath}`);
  }
}

function buildHeroHtml({ theme, homeDataUrl, recordDataUrl, analysisDataUrl }) {
  const isDark = theme === 'dark';
  const bgStyle = isDark
    ? 'radial-gradient(circle at 50% 35%, #162238 0%, #0b1220 55%, #060911 100%)'
    : 'radial-gradient(circle at 50% 30%, #ffffff 0%, #f1f5f9 58%, #e5ecf4 100%)';
  const statusBg = isDark ? '#0b0b0c' : '#f2f2f7';
  const statusFg = isDark ? '#f8fafc' : '#0f172a';
  const frameBorder = isDark ? '#334155' : '#262b36';
  const frameOuter = isDark ? '#0f172a' : '#181c24';

  const phoneMarkup = (dataUrl, extraClass) => `
    <div class="phone ${extraClass}">
      <div class="phone-screen">
        <div class="status-bar">
          <span class="status-time">9:41</span>
          <div class="dynamic-island"></div>
          <div class="status-icons" aria-hidden="true">
            <svg width="18" height="12" viewBox="0 0 18 12" fill="currentColor">
              <rect x="0" y="7" width="3" height="5" rx="1"/>
              <rect x="4.5" y="5" width="3" height="7" rx="1"/>
              <rect x="9" y="2.5" width="3" height="9.5" rx="1"/>
              <rect x="13.5" y="0" width="3" height="12" rx="1"/>
            </svg>
            <svg width="16" height="12" viewBox="0 0 16 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
              <path d="M1.5 4.2a9.2 9.2 0 0 1 13 0"/>
              <path d="M4.2 7a5.4 5.4 0 0 1 7.6 0"/>
              <circle cx="8" cy="10.2" r="1.1" fill="currentColor" stroke="none"/>
            </svg>
            <svg width="24" height="12" viewBox="0 0 24 12" fill="none">
              <rect x="0.8" y="0.8" width="19.4" height="10.4" rx="2.6" stroke="currentColor" stroke-width="1.3" opacity="0.55"/>
              <rect x="2.6" y="2.6" width="15.8" height="6.8" rx="1.3" fill="currentColor"/>
              <path d="M21.8 4.1v3.8a1.4 1.4 0 0 0 0-3.8Z" fill="currentColor" opacity="0.55"/>
            </svg>
          </div>
        </div>
        <img class="screen-img" src="${dataUrl}" alt="" />
      </div>
    </div>
  `;

  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: ${HERO_WIDTH}px;
    height: ${HERO_HEIGHT}px;
    overflow: hidden;
    background: ${bgStyle};
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Hiragino Sans", sans-serif;
  }
  .stage {
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 34px;
    padding: 40px 80px;
  }
  .phone {
    position: relative;
    background: ${frameOuter};
    border: 2px solid ${frameBorder};
    border-radius: 54px;
    padding: 13px;
    box-shadow:
      0 32px 72px rgba(2, 6, 23, ${isDark ? '0.68' : '0.22'}),
      0 10px 26px rgba(2, 6, 23, ${isDark ? '0.45' : '0.12'});
    flex-shrink: 0;
  }
  .phone-side {
    width: 408px;
    transform: translateY(26px);
    z-index: 1;
  }
  .phone-center {
    width: 454px;
    transform: translateY(-6px);
    z-index: 2;
    box-shadow:
      0 42px 96px rgba(2, 6, 23, ${isDark ? '0.82' : '0.28'}),
      0 14px 32px rgba(2, 6, 23, ${isDark ? '0.52' : '0.14'});
  }
  .phone-screen {
    border-radius: 42px;
    overflow: hidden;
    background: ${statusBg};
    display: flex;
    flex-direction: column;
  }
  .status-bar {
    height: 44px;
    padding: 0 26px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    background: ${statusBg};
    color: ${statusFg};
    position: relative;
    flex-shrink: 0;
  }
  .status-time {
    font-size: 14px;
    font-weight: 700;
    letter-spacing: -0.02em;
  }
  .dynamic-island {
    position: absolute;
    left: 50%;
    top: 10px;
    transform: translateX(-50%);
    width: 106px;
    height: 26px;
    border-radius: 16px;
    background: #000000;
  }
  .status-icons {
    display: flex;
    align-items: center;
    gap: 5px;
  }
  .screen-img {
    display: block;
    width: 100%;
    height: auto;
  }
</style>
</head>
<body>
  <div class="stage">
    ${phoneMarkup(homeDataUrl, 'phone-side')}
    ${phoneMarkup(recordDataUrl, 'phone-center')}
    ${phoneMarkup(analysisDataUrl, 'phone-side')}
  </div>
</body>
</html>`;
}

/**
 * 記録画面での入力 → 自動保存 → 休憩タイマー開始 → 履歴 → 分析グラフの一連の操作を
 * 320x693 の軽量アニメーション GIF として生成する。
 */
async function generateDemoGif(browser) {
  const { data, today } = buildShowcaseState({ incompleteThirdBenchSet: true });

  await seedDatabase(data);

  const context = await browser.newContext({
    viewport: MOBILE_VIEWPORT,
    deviceScaleFactor: 1,
    colorScheme: 'light',
    reducedMotion: 'reduce',
  });

  await context.addInitScript(() => {
    window.localStorage.setItem('workout-log-theme', 'light');
    window.__WORKOUT_AUTOSAVE_DELAY_MS__ = 120;
  });

  const page = await context.newPage();
  const capturedPngFrames = [];

  const captureFrame = async (delayMs) => {
    const buffer = await page.screenshot({ animations: 'disabled' });

    capturedPngFrames.push({ buffer, delayMs });
  };

  // 1. 記録画面（3セット目が未入力の状態）
  await page.goto(`${BASE_URL}/record?date=${today}`, {
    waitUntil: 'networkidle',
  });
  await page
    .getByRole('heading', { name: 'ベンチプレス', exact: true })
    .waitFor({ state: 'visible' });
  await waitForPageSettled(page);
  await captureFrame(1000);

  // 2. 3セット目の重量欄へ 65 を入力
  const weightInput = page.getByLabel('重量 kg', { exact: true }).nth(2);

  await weightInput.click();
  await sleep(120);
  await captureFrame(350);

  await weightInput.type('6', { delay: 60 });
  await captureFrame(220);
  await weightInput.type('5', { delay: 60 });
  await captureFrame(450);

  // 3. 3セット目の回数欄へ 10 を入力 → PR 表示 & 自動保存
  const repsInput = page.getByLabel('回数', { exact: true }).nth(2);

  await repsInput.click();
  await sleep(120);
  await captureFrame(300);

  await repsInput.type('1', { delay: 60 });
  await captureFrame(220);
  await repsInput.type('0', { delay: 60 });
  await captureFrame(350);

  // 自動保存完了を待つ
  await page
    .locator('.status', { hasText: '保存済み' })
    .waitFor({ state: 'visible', timeout: 5000 });
  await sleep(150);
  await captureFrame(1000);

  // 4. 休憩タイマー開始
  await page.getByRole('button', { name: '開始', exact: true }).click();
  await sleep(250);
  await captureFrame(550);
  await sleep(1000);
  await captureFrame(750);

  // 5. 履歴タブへ移動
  await page.getByRole('link', { name: '履歴', exact: true }).click();
  await page.locator('.history-day').first().waitFor({ state: 'visible' });
  await waitForPageSettled(page);
  await captureFrame(1500);

  // 6. 分析タブへ移動し、ベンチプレスの推移グラフを表示
  await page.getByRole('link', { name: '分析', exact: true }).click();
  await page
    .locator('.history-chart .recharts-surface')
    .first()
    .waitFor({ state: 'visible' });
  await waitForPageSettled(page);
  await captureFrame(900);

  await page
    .getByRole('button', { name: 'ベンチプレス', exact: true })
    .first()
    .click();
  await page
    .locator('.history-chart .recharts-surface')
    .first()
    .waitFor({ state: 'visible' });
  await waitForPageSettled(page);
  await captureFrame(2000);

  await context.close();

  // 各 PNG フレームをブラウザ内 Canvas で 320x693 に高品質リサイズし RGBA を取得する
  const rgbaFrames = await rasterizeFramesToRgba(
    browser,
    capturedPngFrames,
    GIF_WIDTH,
    GIF_HEIGHT,
  );
  const gifBuffer = encodeGif89a(rgbaFrames, GIF_WIDTH, GIF_HEIGHT);
  const outputPath = resolve(OUTPUT_DIR, 'demo-workflow.gif');

  writeFileSync(outputPath, gifBuffer);
  console.log(
    `Generated ${outputPath} (${rgbaFrames.length} frames, ${gifBuffer.length} bytes)`,
  );
}

async function rasterizeFramesToRgba(browser, pngFrames, width, height) {
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();

  await page.setContent(
    `<!doctype html><html><body><canvas id="c" width="${width}" height="${height}"></canvas></body></html>`,
  );

  const results = [];

  for (const frame of pngFrames) {
    const dataUrl = `data:image/png;base64,${frame.buffer.toString('base64')}`;
    const base64Rgba = await page.evaluate(
      async ({ src, w, h }) => {
        const img = new Image();

        img.src = src;
        await img.decode();
        const canvas = document.getElementById('c');
        const ctx = canvas.getContext('2d', { willReadFrequently: true });

        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        const { data } = ctx.getImageData(0, 0, w, h);

        let binary = '';
        const chunkSize = 0x8000;

        for (let i = 0; i < data.length; i += chunkSize) {
          binary += String.fromCharCode(...data.subarray(i, i + chunkSize));
        }

        return btoa(binary);
      },
      { src: dataUrl, w: width, h: height },
    );

    results.push({
      rgba: Buffer.from(base64Rgba, 'base64'),
      delayMs: frame.delayMs,
    });
  }

  await context.close();

  return results;
}

/**
 * 外部バイナリに依存しない純 JS の GIF89a エンコーダ。
 * 全フレームから Median-cut で 256 色のグローバルパレットを生成し、
 * 前フレームとの差分矩形だけを LZW 圧縮して書き出すことで軽量かつ高画質に保つ。
 */
function encodeGif89a(frames, width, height) {
  const palette = buildMedianCutPalette(frames, 256);
  const indexedFrames = frames.map((frame) => ({
    indices: mapRgbaToPalette(frame.rgba, palette),
    delayCs: Math.max(2, Math.round(frame.delayMs / 10)),
  }));

  const out = [];

  const pushBytes = (...bytes) => {
    for (const b of bytes) {
      out.push(b & 0xff);
    }
  };
  const pushU16 = (val) => {
    out.push(val & 0xff, (val >> 8) & 0xff);
  };
  const pushAscii = (str) => {
    for (let i = 0; i < str.length; i += 1) {
      out.push(str.charCodeAt(i));
    }
  };

  // GIF89a Header
  pushAscii('GIF89a');

  // Logical Screen Descriptor (Global Color Table 256 colors -> 0xF7)
  pushU16(width);
  pushU16(height);
  pushBytes(0xf7, 0x00, 0x00);

  // Global Color Table (256 * 3 bytes)
  for (let i = 0; i < 256; i += 1) {
    const color = palette[i] || [0, 0, 0];

    pushBytes(color[0], color[1], color[2]);
  }

  // NETSCAPE2.0 Application Extension (infinite loop)
  pushBytes(0x21, 0xff, 0x0b);
  pushAscii('NETSCAPE2.0');
  pushBytes(0x03, 0x01, 0x00, 0x00, 0x00);

  let prevIndices = null;

  for (const frame of indexedFrames) {
    let minX = 0;
    let minY = 0;
    let maxX = width - 1;
    let maxY = height - 1;

    if (prevIndices) {
      minX = width;
      minY = height;
      maxX = -1;
      maxY = -1;

      for (let y = 0; y < height; y += 1) {
        const rowOffset = y * width;

        for (let x = 0; x < width; x += 1) {
          const idx = rowOffset + x;

          if (frame.indices[idx] !== prevIndices[idx]) {
            if (x < minX) {
              minX = x;
            }

            if (x > maxX) {
              maxX = x;
            }

            if (y < minY) {
              minY = y;
            }

            if (y > maxY) {
              maxY = y;
            }
          }
        }
      }

      if (maxX < minX) {
        minX = 0;
        minY = 0;
        maxX = 0;
        maxY = 0;
      }
    }

    const subW = maxX - minX + 1;
    const subH = maxY - minY + 1;
    const subPixels = new Uint8Array(subW * subH);

    for (let y = 0; y < subH; y += 1) {
      const srcRow = (minY + y) * width + minX;
      const dstRow = y * subW;

      subPixels.set(frame.indices.subarray(srcRow, srcRow + subW), dstRow);
    }

    // Graphic Control Extension (disposal=1 keep previous, no transparency)
    pushBytes(0x21, 0xf9, 0x04, 0x04);
    pushU16(frame.delayCs);
    pushBytes(0x00, 0x00);

    // Image Descriptor
    pushBytes(0x2c);
    pushU16(minX);
    pushU16(minY);
    pushU16(subW);
    pushU16(subH);
    pushBytes(0x00);

    // LZW Minimum Code Size = 8
    pushBytes(0x08);

    const compressed = lzwEncode(subPixels, 8);

    for (let offset = 0; offset < compressed.length; offset += 255) {
      const chunkLen = Math.min(255, compressed.length - offset);

      pushBytes(chunkLen);

      for (let i = 0; i < chunkLen; i += 1) {
        out.push(compressed[offset + i]);
      }
    }

    // Block Terminator
    pushBytes(0x00);
    prevIndices = frame.indices;
  }

  // GIF Trailer
  pushBytes(0x3b);

  return Buffer.from(out);
}

function buildMedianCutPalette(frames, maxColors) {
  // 5-bit/ch (RGB555) ヒストグラムでユニーク色を集計してから Median-cut する
  const counts = new Map();

  for (const frame of frames) {
    const rgba = frame.rgba;

    for (let i = 0; i < rgba.length; i += 4) {
      const r = rgba[i] >> 3;
      const g = rgba[i + 1] >> 3;
      const b = rgba[i + 2] >> 3;
      const key = (r << 10) | (g << 5) | b;
      const entry = counts.get(key);

      if (entry) {
        entry.count += 1;
        entry.rSum += rgba[i];
        entry.gSum += rgba[i + 1];
        entry.bSum += rgba[i + 2];
      } else {
        counts.set(key, {
          count: 1,
          rSum: rgba[i],
          gSum: rgba[i + 1],
          bSum: rgba[i + 2],
        });
      }
    }
  }

  const initialColors = [];

  for (const entry of counts.values()) {
    initialColors.push({
      r: Math.round(entry.rSum / entry.count),
      g: Math.round(entry.gSum / entry.count),
      b: Math.round(entry.bSum / entry.count),
      count: entry.count,
    });
  }

  const boxes = [initialColors];

  while (boxes.length < maxColors) {
    let bestIndex = -1;
    let bestScore = -1;

    for (let i = 0; i < boxes.length; i += 1) {
      const box = boxes[i];

      if (box.length <= 1) {
        continue;
      }

      const range = computeBoxRange(box);
      const maxSpan = Math.max(range.rSpan, range.gSpan, range.bSpan);

      if (maxSpan === 0) {
        continue;
      }

      const score = maxSpan * Math.log2(range.totalCount + 1);

      if (score > bestScore) {
        bestScore = score;
        bestIndex = i;
      }
    }

    if (bestIndex === -1) {
      break;
    }

    const box = boxes.splice(bestIndex, 1)[0];
    const range = computeBoxRange(box);
    const channel =
      range.rSpan >= range.gSpan && range.rSpan >= range.bSpan
        ? 'r'
        : range.gSpan >= range.bSpan
          ? 'g'
          : 'b';

    box.sort((a, b) => a[channel] - b[channel]);

    const half = range.totalCount / 2;
    let acc = 0;
    let split = 1;

    for (let i = 0; i < box.length - 1; i += 1) {
      acc += box[i].count;
      split = i + 1;

      if (acc >= half) {
        break;
      }
    }

    boxes.push(box.slice(0, split), box.slice(split));
  }

  const palette = boxes.map((box) => {
    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    let total = 0;

    for (const c of box) {
      rSum += c.r * c.count;
      gSum += c.g * c.count;
      bSum += c.b * c.count;
      total += c.count;
    }

    return [
      Math.round(rSum / total),
      Math.round(gSum / total),
      Math.round(bSum / total),
    ];
  });

  while (palette.length < maxColors) {
    palette.push([0, 0, 0]);
  }

  return palette;
}

function computeBoxRange(box) {
  let rMin = 255;
  let rMax = 0;
  let gMin = 255;
  let gMax = 0;
  let bMin = 255;
  let bMax = 0;
  let totalCount = 0;

  for (const c of box) {
    if (c.r < rMin) {
      rMin = c.r;
    }

    if (c.r > rMax) {
      rMax = c.r;
    }

    if (c.g < gMin) {
      gMin = c.g;
    }

    if (c.g > gMax) {
      gMax = c.g;
    }

    if (c.b < bMin) {
      bMin = c.b;
    }

    if (c.b > bMax) {
      bMax = c.b;
    }

    totalCount += c.count;
  }

  return {
    rSpan: rMax - rMin,
    gSpan: gMax - gMin,
    bSpan: bMax - bMin,
    totalCount,
  };
}

function mapRgbaToPalette(rgba, palette) {
  const pixelCount = rgba.length / 4;
  const indices = new Uint8Array(pixelCount);
  const cache = new Map();

  for (let i = 0; i < pixelCount; i += 1) {
    const r = rgba[i * 4];
    const g = rgba[i * 4 + 1];
    const b = rgba[i * 4 + 2];
    const key = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2);
    let best = cache.get(key);

    if (best === undefined) {
      let bestDist = Infinity;

      best = 0;

      for (let p = 0; p < palette.length; p += 1) {
        const dr = r - palette[p][0];
        const dg = g - palette[p][1];
        const db = b - palette[p][2];
        const dist = dr * dr + dg * dg + db * db;

        if (dist < bestDist) {
          bestDist = dist;
          best = p;

          if (dist === 0) {
            break;
          }
        }
      }

      cache.set(key, best);
    }

    indices[i] = best;
  }

  return indices;
}

function lzwEncode(pixels, minCodeSize) {
  const clearCode = 1 << minCodeSize;
  const eoiCode = clearCode + 1;
  let codeSize = minCodeSize + 1;
  let nextCode = eoiCode + 1;
  let table = new Map();

  const bytes = [];
  let bitBuffer = 0;
  let bitCount = 0;

  const emit = (code) => {
    bitBuffer |= code << bitCount;
    bitCount += codeSize;

    while (bitCount >= 8) {
      bytes.push(bitBuffer & 0xff);
      bitBuffer >>= 8;
      bitCount -= 8;
    }
  };

  const resetTable = () => {
    table = new Map();
    codeSize = minCodeSize + 1;
    nextCode = eoiCode + 1;
  };

  emit(clearCode);

  if (pixels.length > 0) {
    let prefix = pixels[0];

    for (let i = 1; i < pixels.length; i += 1) {
      const k = pixels[i];
      const key = (prefix << 8) | k;
      const existing = table.get(key);

      if (existing !== undefined) {
        prefix = existing;
      } else {
        emit(prefix);

        if (nextCode < 4096) {
          table.set(key, nextCode);
          nextCode += 1;

          if (nextCode > 1 << codeSize && codeSize < 12) {
            codeSize += 1;
          }
        } else {
          emit(clearCode);
          resetTable();
        }

        prefix = k;
      }
    }

    emit(prefix);
  }

  emit(eoiCode);

  if (bitCount > 0) {
    bytes.push(bitBuffer & 0xff);
  }

  return bytes;
}

async function main() {
  if (!existsSync(resolve(ROOT_DIR, 'dist/index.html'))) {
    throw new Error(
      'dist/index.html が見つかりません。先に `bun run build` を実行してください。',
    );
  }

  mkdirSync(OUTPUT_DIR, { recursive: true });

  const server = await startTempServer();
  let browser;

  try {
    browser = await chromium.launch({
      ...(CHANNEL ? { channel: CHANNEL } : {}),
    });

    const { data, today } = buildShowcaseState({
      incompleteThirdBenchSet: false,
    });

    await seedDatabase(data);
    await generateHeroImages(browser, today);
    await generateDemoGif(browser);
  } finally {
    if (browser) {
      await browser.close();
    }

    await stopServer(server);
    cleanupTempDatabase();
  }
}

await main();
