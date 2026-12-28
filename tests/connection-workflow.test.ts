import { describe, expect, test } from 'bun:test';
import type { PreparedConnectionTransfer } from '../frontend/src/lib/api';
import {
  advanceConnectionApply,
  completePrepareTransfer,
  connectionPrimaryLabel,
  createConnectionWorkflowState,
  deriveConnectionValidation,
  failConnectionTransfer,
  setWorkflowMode,
  setWorkflowServerUrl,
  toggleWorkflowCopyRecords,
} from '../frontend/src/features/settings/connectionWorkflow';

const LOCAL_SAVED = { mode: 'local' as const, serverUrl: '' };
const SERVER_SAVED = {
  mode: 'server' as const,
  serverUrl: 'https://gym.example.ts.net:8443',
};

const PREPARED_FIXTURE: PreparedConnectionTransfer = {
  backup: { schema_version: 1 },
  targetRevision: 7,
  counts: {
    exercises: 8,
    workouts: 12,
    workout_exercises: 36,
    sets: 140,
    workout_templates: 2,
    template_exercises: 6,
    settings: 1,
  },
};

describe('connectionWorkflow data-safety state machine', () => {
  test('変更なし・不正 URL では切り替えを拒否し noop を返す', () => {
    const initial = createConnectionWorkflowState(LOCAL_SAVED);

    expect(deriveConnectionValidation(initial).canApply).toBe(false);
    expect(advanceConnectionApply(initial, false)).toEqual({ kind: 'noop' });

    const serverInvalid = setWorkflowServerUrl(
      setWorkflowMode(initial, 'server'),
      'ftp://invalid-scheme.example',
    );
    const validation = deriveConnectionValidation(serverInvalid);

    expect(validation.urlInvalid).toBe(true);
    expect(validation.canApply).toBe(false);
    expect(advanceConnectionApply(serverInvalid, false)).toEqual({
      kind: 'noop',
    });
  });

  test('未保存の下書きがある場合は確認ステップを経由せずに切り替え・コピーへ進めない', () => {
    const switching = setWorkflowMode(
      createConnectionWorkflowState(SERVER_SAVED),
      'local',
    );

    const first = advanceConnectionApply(switching, true);

    expect(first.kind).toBe('require_draft_confirmation');
    if (first.kind !== 'require_draft_confirmation') {
      throw new Error('expected require_draft_confirmation');
    }

    expect(first.nextState.step.kind).toBe('confirm_draft_discard');
    expect(connectionPrimaryLabel(first.nextState)).toBe(
      '切り替えて再読み込み',
    );

    const second = advanceConnectionApply(first.nextState, true);

    expect(second).toEqual({
      kind: 'switch_immediately',
      targetConfig: { mode: 'local', serverUrl: SERVER_SAVED.serverUrl },
    });
  });

  test('記録コピー有効時は下書き確認 → 事前準備 → 上書き確認 → 本反映の順序を強制する', () => {
    const base = toggleWorkflowCopyRecords(
      setWorkflowServerUrl(
        setWorkflowMode(createConnectionWorkflowState(LOCAL_SAVED), 'server'),
        'https://my-host.ts.net:8443/',
      ),
    );

    expect(connectionPrimaryLabel(base)).toBe('コピー内容を確認');

    const draftStep = advanceConnectionApply(base, true);

    expect(draftStep.kind).toBe('require_draft_confirmation');
    if (draftStep.kind !== 'require_draft_confirmation') {
      throw new Error('expected draft confirmation');
    }

    const prepareStep = advanceConnectionApply(draftStep.nextState, true);

    expect(prepareStep.kind).toBe('prepare_transfer');
    if (prepareStep.kind !== 'prepare_transfer') {
      throw new Error('expected prepare_transfer');
    }

    expect(prepareStep.targetConfig).toEqual({
      mode: 'server',
      serverUrl: 'https://my-host.ts.net:8443',
    });
    expect(connectionPrimaryLabel(prepareStep.nextState)).toBe(
      'データを確認中…',
    );
    // 準備中の連打は二重実行されない
    expect(advanceConnectionApply(prepareStep.nextState, true)).toEqual({
      kind: 'noop',
    });

    const confirmState = completePrepareTransfer(
      prepareStep.nextState,
      PREPARED_FIXTURE,
    );

    expect(connectionPrimaryLabel(confirmState)).toBe('上書きして切り替え');

    const commitStep = advanceConnectionApply(confirmState, true);

    expect(commitStep.kind).toBe('commit_transfer');
    if (commitStep.kind !== 'commit_transfer') {
      throw new Error('expected commit_transfer');
    }

    expect(commitStep.prepared).toBe(PREPARED_FIXTURE);
    expect(connectionPrimaryLabel(commitStep.nextState)).toBe(
      'コピーして切り替え中…',
    );
    expect(advanceConnectionApply(commitStep.nextState, true)).toEqual({
      kind: 'noop',
    });
  });

  test('モード・URL・コピー設定を変更すると上書き確認済みの状態が破棄され、再確認を必須にする', () => {
    const prepared = completePrepareTransfer(
      toggleWorkflowCopyRecords(
        setWorkflowServerUrl(
          setWorkflowMode(createConnectionWorkflowState(LOCAL_SAVED), 'server'),
          'https://host-a.ts.net:8443',
        ),
      ),
      PREPARED_FIXTURE,
    );

    expect(prepared.step.kind).toBe('confirm_overwrite');

    // 同じ URL の再セットは状態を壊さない
    expect(
      setWorkflowServerUrl(prepared, 'https://host-a.ts.net:8443').step.kind,
    ).toBe('confirm_overwrite');

    // URL 変更で上書き確認が必ず無効化される
    const editedUrl = setWorkflowServerUrl(
      prepared,
      'https://host-b.ts.net:8443',
    );

    expect(editedUrl.step.kind).toBe('idle');

    // コピー切替やモード切替でも上書き確認が無効化される
    expect(toggleWorkflowCopyRecords(prepared).step.kind).toBe('idle');
    expect(setWorkflowMode(prepared, 'local').step.kind).toBe('idle');
  });

  test('転送失敗時は idle に戻しエラーメッセージを保持する', () => {
    const preparing = advanceConnectionApply(
      toggleWorkflowCopyRecords(
        setWorkflowMode(createConnectionWorkflowState(SERVER_SAVED), 'local'),
      ),
      false,
    );

    if (preparing.kind !== 'prepare_transfer') {
      throw new Error('expected prepare_transfer');
    }

    const failed = failConnectionTransfer(
      preparing.nextState,
      '接続がタイムアウトしました',
    );

    expect(failed.step.kind).toBe('idle');
    expect(failed.error).toBe('接続がタイムアウトしました');
  });
});
