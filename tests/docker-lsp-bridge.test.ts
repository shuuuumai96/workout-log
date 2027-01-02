import { describe, expect, test } from 'bun:test';

import {
  createLspFrameParser,
  createUriTranslator,
  encodeLspMessage,
} from '../tools/docker-lsp-bridge';

describe('createUriTranslator', () => {
  test('macOS POSIX パスの URI を双方向変換し、前方一致する別ディレクトリは変換しない', () => {
    const translator = createUriTranslator(
      '/Users/admin/workspaces/workout-log',
      '/app',
    );

    expect(
      translator.toRemoteString('file:///Users/admin/workspaces/workout-log'),
    ).toBe('file:///app');
    expect(
      translator.toRemoteString(
        'file:///Users/admin/workspaces/workout-log/backend/server.ts',
      ),
    ).toBe('file:///app/backend/server.ts');
    expect(
      translator.toRemoteString(
        'file:///Users/admin/workspaces/workout-log-2/a.ts',
      ),
    ).toBe('file:///Users/admin/workspaces/workout-log-2/a.ts');
    expect(translator.toLocalString('file:///app/backend/server.ts')).toBe(
      'file:///Users/admin/workspaces/workout-log/backend/server.ts',
    );
  });

  test('Windows ドライブ文字の表記ゆれを吸収し、送信時の形式を保って返却する', () => {
    const variants = [
      'file:///C:/Users/dev/workout-log',
      'file:///c:/Users/dev/workout-log',
      'file:///c%3A/Users/dev/workout-log',
      'file:///C%3A/Users/dev/workout-log',
    ];

    for (const prefix of variants) {
      const translator = createUriTranslator(
        'C:\\Users\\dev\\workout-log',
        '/app',
      );

      expect(translator.toRemoteString(`${prefix}/frontend/src/App.tsx`)).toBe(
        'file:///app/frontend/src/App.tsx',
      );
      expect(translator.toLocalString('file:///app/shared/types.ts')).toBe(
        `${prefix}/shared/types.ts`,
      );
    }
  });

  test('空白や日本語を含むパス（percent-encoded URI）を双方向変換する', () => {
    const translator = createUriTranslator(
      'C:\\Users\\山田 太郎\\workout-log',
      '/app',
    );
    const encodedRoot =
      'file:///C:/Users/%E5%B1%B1%E7%94%B0%20%E5%A4%AA%E9%83%8E/workout-log';

    expect(
      translator.toRemoteString(`${encodedRoot}/backend/%E8%A8%AD%E5%AE%9A.ts`),
    ).toBe('file:///app/backend/%E8%A8%AD%E5%AE%9A.ts');
    expect(
      translator.toLocalString('file:///app/backend/%E8%A8%AD%E5%AE%9A.ts'),
    ).toBe(`${encodedRoot}/backend/%E8%A8%AD%E5%AE%9A.ts`);
  });

  test('initialize.params.rootPath を macOS / Windows 両形式で変換する', () => {
    const macTranslator = createUriTranslator(
      '/Users/admin/workspaces/workout-log',
      '/app',
    );
    const winTranslator = createUriTranslator(
      'C:\\Users\\dev\\workout-log',
      '/app',
    );

    expect(
      macTranslator.toRemoteString('/Users/admin/workspaces/workout-log'),
    ).toBe('/app');
    expect(winTranslator.toRemoteString('c:\\Users\\dev\\workout-log')).toBe(
      '/app',
    );
    expect(winTranslator.toRemoteString('C:/Users/dev/workout-log')).toBe(
      '/app',
    );
  });

  test('WorkspaceEdit.changes のオブジェクトキー URI を双方向で変換する', () => {
    const translator = createUriTranslator(
      'C:\\Users\\dev\\workout-log',
      '/app',
    );
    const clientMsg = {
      jsonrpc: '2.0',
      method: 'textDocument/didOpen',
      params: {
        textDocument: {
          uri: 'file:///c%3A/Users/dev/workout-log/backend/app.ts',
        },
      },
    };

    expect(translator.rewriteClientMessage(clientMsg)).toEqual({
      jsonrpc: '2.0',
      method: 'textDocument/didOpen',
      params: {
        textDocument: {
          uri: 'file:///app/backend/app.ts',
        },
      },
    });

    const serverMsg = {
      jsonrpc: '2.0',
      id: 2,
      result: {
        changes: {
          'file:///app/backend/app.ts': [
            { newText: 'ok', range: { start: { line: 0, character: 0 } } },
          ],
        },
      },
    };

    expect(translator.rewriteServerMessage(serverMsg)).toEqual({
      jsonrpc: '2.0',
      id: 2,
      result: {
        changes: {
          'file:///c%3A/Users/dev/workout-log/backend/app.ts': [
            { newText: 'ok', range: { start: { line: 0, character: 0 } } },
          ],
        },
      },
    });
  });
});

describe('createLspFrameParser / encodeLspMessage', () => {
  test('分割チャンク・結合フレーム・マルチバイト UTF-8 を正しく復元する', () => {
    const received: unknown[] = [];
    const parser = createLspFrameParser((payload) => {
      received.push(payload);
    });
    const first = { id: 1, text: '筋トレ記録アプリ' };
    const second = { id: 2, text: '有酸素運動チェック' };
    const firstBytes = encodeLspMessage(first);
    const secondBytes = encodeLspMessage(second);
    const combined = new Uint8Array(firstBytes.length + secondBytes.length);

    combined.set(firstBytes, 0);
    combined.set(secondBytes, firstBytes.length);

    const splitPoint = Math.floor(firstBytes.length / 2);

    parser.push(combined.subarray(0, splitPoint));
    expect(received).toEqual([]);

    parser.push(combined.subarray(splitPoint));
    expect(received).toEqual([first, second]);
  });
});
