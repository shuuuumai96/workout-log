import type { PreparedConnectionTransfer } from '../../lib/api';
import {
  normalizeServerUrl,
  type ConnectionConfig,
  type ConnectionMode,
} from '../../lib/connectionConfig';

export type ConnectionWorkflowStep =
  | { kind: 'idle' }
  | { kind: 'confirm_draft_discard' }
  | { kind: 'preparing_transfer' }
  | { kind: 'confirm_overwrite'; prepared: PreparedConnectionTransfer }
  | { kind: 'committing_transfer'; prepared: PreparedConnectionTransfer };

export type ConnectionWorkflowState = {
  savedConfig: ConnectionConfig;
  mode: ConnectionMode;
  serverUrl: string;
  copyRecords: boolean;
  step: ConnectionWorkflowStep;
  error: string;
};

export type ApplyConnectionAction =
  | { kind: 'noop' }
  | { kind: 'require_draft_confirmation'; nextState: ConnectionWorkflowState }
  | { kind: 'switch_immediately'; targetConfig: ConnectionConfig }
  | {
      kind: 'prepare_transfer';
      sourceConfig: ConnectionConfig;
      targetConfig: ConnectionConfig;
      nextState: ConnectionWorkflowState;
    }
  | {
      kind: 'commit_transfer';
      targetConfig: ConnectionConfig;
      prepared: PreparedConnectionTransfer;
      nextState: ConnectionWorkflowState;
    };

export function createConnectionWorkflowState(
  savedConfig: ConnectionConfig,
): ConnectionWorkflowState {
  return {
    savedConfig,
    mode: savedConfig.mode,
    serverUrl: savedConfig.serverUrl,
    copyRecords: false,
    step: { kind: 'idle' },
    error: '',
  };
}

export function deriveConnectionValidation(state: ConnectionWorkflowState) {
  const normalizedInput = normalizeServerUrl(state.serverUrl);
  const hasChanges =
    state.mode !== state.savedConfig.mode ||
    (state.mode === 'server' &&
      normalizedInput !== state.savedConfig.serverUrl);
  const urlInvalid =
    state.mode === 'server' &&
    state.serverUrl.trim().length > 0 &&
    !normalizedInput;
  const canApply =
    hasChanges && (state.mode === 'local' || Boolean(normalizedInput));
  const targetConfig: ConnectionConfig = {
    mode: state.mode,
    serverUrl: normalizedInput ?? state.serverUrl,
  };
  const busy =
    state.step.kind === 'preparing_transfer' ||
    state.step.kind === 'committing_transfer';

  return {
    normalizedInput,
    hasChanges,
    urlInvalid,
    canApply,
    targetConfig,
    busy,
  };
}

export function resetWorkflowStep(
  state: ConnectionWorkflowState,
): ConnectionWorkflowState {
  return {
    ...state,
    step: { kind: 'idle' },
    error: '',
  };
}

export function setWorkflowMode(
  state: ConnectionWorkflowState,
  mode: ConnectionMode,
): ConnectionWorkflowState {
  if (mode === state.mode) {
    return state;
  }

  return resetWorkflowStep({ ...state, mode });
}

export function setWorkflowServerUrl(
  state: ConnectionWorkflowState,
  serverUrl: string,
): ConnectionWorkflowState {
  if (serverUrl === state.serverUrl) {
    return state;
  }

  return resetWorkflowStep({ ...state, serverUrl });
}

export function toggleWorkflowCopyRecords(
  state: ConnectionWorkflowState,
): ConnectionWorkflowState {
  return resetWorkflowStep({ ...state, copyRecords: !state.copyRecords });
}

/**
 * 保存先切替の実行可否・下書き破棄確認・コピー事前確認・本反映を純粋状態機械として判定する。
 * 不正 URL・未確認の下書き破棄・プレビュー前の無断上書きを構造的に防ぐ。
 */
export function advanceConnectionApply(
  state: ConnectionWorkflowState,
  hasUnsavedDrafts: boolean,
): ApplyConnectionAction {
  const { canApply, targetConfig, busy } = deriveConnectionValidation(state);

  if (!canApply || busy) {
    return { kind: 'noop' };
  }

  if (hasUnsavedDrafts && state.step.kind === 'idle') {
    return {
      kind: 'require_draft_confirmation',
      nextState: {
        ...state,
        step: { kind: 'confirm_draft_discard' },
        error: '',
      },
    };
  }

  if (!state.copyRecords) {
    return { kind: 'switch_immediately', targetConfig };
  }

  if (state.step.kind === 'confirm_overwrite') {
    return {
      kind: 'commit_transfer',
      targetConfig,
      prepared: state.step.prepared,
      nextState: {
        ...state,
        step: { kind: 'committing_transfer', prepared: state.step.prepared },
        error: '',
      },
    };
  }

  return {
    kind: 'prepare_transfer',
    sourceConfig: state.savedConfig,
    targetConfig,
    nextState: {
      ...state,
      step: { kind: 'preparing_transfer' },
      error: '',
    },
  };
}

export function completePrepareTransfer(
  state: ConnectionWorkflowState,
  prepared: PreparedConnectionTransfer,
): ConnectionWorkflowState {
  return {
    ...state,
    step: { kind: 'confirm_overwrite', prepared },
    error: '',
  };
}

export function failConnectionTransfer(
  state: ConnectionWorkflowState,
  message: string,
): ConnectionWorkflowState {
  return {
    ...state,
    step: { kind: 'idle' },
    error: message,
  };
}

const PRIMARY_LABELS: Record<
  ConnectionWorkflowStep['kind'],
  (state: ConnectionWorkflowState) => string
> = {
  preparing_transfer: () => 'データを確認中…',
  committing_transfer: () => 'コピーして切り替え中…',
  confirm_overwrite: () => '上書きして切り替え',
  confirm_draft_discard: (state) =>
    state.copyRecords ? 'コピー内容を確認' : '切り替えて再読み込み',
  idle: (state) =>
    state.copyRecords
      ? 'コピー内容を確認'
      : state.mode === 'local'
        ? 'この端末のみに切り替え'
        : 'このサーバーに接続',
};

export function connectionPrimaryLabel(state: ConnectionWorkflowState): string {
  return PRIMARY_LABELS[state.step.kind](state);
}
