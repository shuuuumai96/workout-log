import { spawn } from 'node:child_process';

const HEADER_DELIMITER = new Uint8Array([13, 10, 13, 10]);
const WINDOWS_DRIVE_PATTERN = /^([a-zA-Z]):([\\/].*)?$/;
const FILE_URI_SCHEME = 'file://';
const ENCODER = new TextEncoder();
const DECODER = new TextDecoder();

export interface LspFrameParser {
  push: (chunk: Uint8Array) => void;
}

export interface UriTranslator {
  toRemoteString: (value: string) => string;
  toLocalString: (value: string) => string;
  rewriteClientMessage: (payload: unknown) => unknown;
  rewriteServerMessage: (payload: unknown) => unknown;
}

interface ParsedRoot {
  isWindows: boolean;
  /** 比較・結合用の正規化パス（Windows は `/` 区切り・ドライブ文字大文字、末尾スラッシュなし）。 */
  normalizedPath: string;
  /** ルート末尾までのパスセグメント数。受信 URI のエンコード形式を保って分割する。 */
  segmentCount: number;
  /** Sublime Text の `filename_to_uri` と同形式の既定 URI プレフィックス。 */
  defaultUriPrefix: string;
}

function stripTrailingSlashes(path: string, isWindows: boolean): string {
  if (isWindows) {
    if (/^[a-zA-Z]:[\\/]+$/.test(path)) {
      return `${path[0]?.toUpperCase() ?? ''}:/`;
    }

    return path.replace(/[\\/]+$/, '');
  }

  if (/^\/+$/.test(path)) {
    return '/';
  }

  return path.replace(/\/+$/, '');
}

function encodeUriSegment(segment: string): string {
  return encodeURIComponent(segment);
}

function parseRootPath(rawRoot: string): ParsedRoot {
  const driveMatch = WINDOWS_DRIVE_PATTERN.exec(rawRoot);

  if (driveMatch) {
    const driveLetter = (driveMatch[1] ?? '').toUpperCase();
    const rest = (driveMatch[2] ?? '').replace(/\\/g, '/');
    const normalized = stripTrailingSlashes(`${driveLetter}:${rest}`, true);
    const segments = normalized
      .split('/')
      .filter((segment) => segment.length > 0);
    const encodedRest = segments
      .slice(1)
      .map((segment) => encodeUriSegment(segment))
      .join('/');
    const defaultUriPrefix =
      encodedRest.length > 0
        ? `${FILE_URI_SCHEME}/${driveLetter}:/${encodedRest}`
        : `${FILE_URI_SCHEME}/${driveLetter}:/`;

    return {
      isWindows: true,
      normalizedPath: normalized,
      segmentCount: segments.length,
      defaultUriPrefix,
    };
  }

  const normalized = stripTrailingSlashes(rawRoot.replace(/\\/g, '/'), false);
  const segments = normalized
    .split('/')
    .filter((segment) => segment.length > 0);
  const defaultUriPrefix =
    segments.length > 0
      ? `${FILE_URI_SCHEME}/${segments.map((segment) => encodeUriSegment(segment)).join('/')}`
      : `${FILE_URI_SCHEME}/`;

  return {
    isWindows: false,
    normalizedPath: normalized,
    segmentCount: segments.length,
    defaultUriPrefix,
  };
}

function safeDecodeURIComponent(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function findHeaderEnd(buffer: Uint8Array): number {
  const limit = buffer.length - HEADER_DELIMITER.length;

  for (let index = 0; index <= limit; index += 1) {
    if (
      buffer[index] === HEADER_DELIMITER[0] &&
      buffer[index + 1] === HEADER_DELIMITER[1] &&
      buffer[index + 2] === HEADER_DELIMITER[2] &&
      buffer[index + 3] === HEADER_DELIMITER[3]
    ) {
      return index;
    }
  }

  return -1;
}

function parseContentLength(headerText: string): number | null {
  const lines = headerText.split('\r\n');

  for (const line of lines) {
    const match = /^content-length\s*:\s*(\d+)\s*$/i.exec(line);

    if (match?.[1]) {
      const length = Number.parseInt(match[1], 10);

      if (Number.isFinite(length) && length >= 0) {
        return length;
      }
    }
  }

  return null;
}

function concatBytes(first: Uint8Array, second: Uint8Array): Uint8Array {
  if (first.length === 0) {
    return second;
  }

  const merged = new Uint8Array(first.length + second.length);

  merged.set(first, 0);
  merged.set(second, first.length);

  return merged;
}

/**
 * LSP JSON-RPC メッセージを UTF-8 バイト列へシリアライズし、`Content-Length` ヘッダーを付与する。
 */
export function encodeLspMessage(payload: unknown): Uint8Array {
  const body = ENCODER.encode(JSON.stringify(payload));
  const header = ENCODER.encode(`Content-Length: ${body.byteLength}\r\n\r\n`);

  return concatBytes(header, body);
}

/**
 * 分割チャンク・複数フレーム結合・マルチバイト UTF-8 を正しく扱う LSP フレーミングパーサーを作成する。
 */
export function createLspFrameParser(
  onMessage: (payload: unknown) => void,
): LspFrameParser {
  let buffer: Uint8Array = new Uint8Array(0);

  return {
    push(chunk: Uint8Array) {
      buffer = concatBytes(buffer, chunk);

      while (true) {
        const headerEnd = findHeaderEnd(buffer);

        if (headerEnd === -1) {
          return;
        }

        const headerText = DECODER.decode(buffer.subarray(0, headerEnd));
        const contentLength = parseContentLength(headerText);

        if (contentLength === null) {
          throw new Error(`Invalid LSP message header: ${headerText}`);
        }

        const bodyStart = headerEnd + HEADER_DELIMITER.length;
        const bodyEnd = bodyStart + contentLength;

        if (buffer.length < bodyEnd) {
          return;
        }

        const bodyBytes = buffer.subarray(bodyStart, bodyEnd);

        buffer = buffer.subarray(bodyEnd);
        onMessage(JSON.parse(DECODER.decode(bodyBytes)));
      }
    },
  };
}

/**
 * 元の percent-encoding（例: `c%3A` や空白 `%20`）を壊さずに、
 * `rawPath` をホストルート末尾と相対サフィックスへ分割する。
 */
function splitRawUriPathAtSegmentCount(
  rawPath: string,
  segmentCount: number,
): { prefix: string; suffix: string } | null {
  let seen = 0;
  let index = 0;

  while (index < rawPath.length) {
    while (index < rawPath.length && rawPath[index] === '/') {
      index += 1;
    }

    if (index >= rawPath.length) {
      break;
    }

    while (index < rawPath.length && rawPath[index] !== '/') {
      index += 1;
    }

    seen += 1;

    if (seen === segmentCount) {
      return {
        prefix: rawPath.slice(0, index),
        suffix: rawPath.slice(index),
      };
    }
  }

  return null;
}

/**
 * ホスト側（macOS / Windows / Linux）とコンテナ側（POSIX `/app` 等）の間で
 * LSP メッセージ中の URI・パスを相互変換するトランスレーターを作成する。
 *
 * Sublime Text の `LSP` パッケージは送信 URI（`rootUri` / `didOpen` 等）へ `path_maps` を適用しないため、
 * コンテナ内で動作する本ブリッジが双方向の変換と `WorkspaceEdit.changes` 等のオブジェクトキー変換を担う。
 */
export function createUriTranslator(
  hostRoot: string,
  remoteRoot: string,
): UriTranslator {
  const host = parseRootPath(hostRoot);
  const remote = parseRootPath(remoteRoot);
  let preferredHostUriPrefix = host.defaultUriPrefix;

  function matchesHostRootPath(candidate: string): boolean {
    const normalizedCandidate = candidate.replace(/\\/g, '/');

    if (host.isWindows) {
      const stripped = normalizedCandidate.replace(/^\/([a-zA-Z]:)/, '$1');
      const target = host.normalizedPath.toLowerCase();
      const lower = stripped.toLowerCase();

      return lower === target || lower.startsWith(`${target}/`);
    }

    return (
      normalizedCandidate === host.normalizedPath ||
      normalizedCandidate.startsWith(`${host.normalizedPath}/`)
    );
  }

  function toRemoteString(value: string): string {
    if (value.startsWith(FILE_URI_SCHEME)) {
      const rawPath = value.slice(FILE_URI_SCHEME.length);
      const decodedPath = safeDecodeURIComponent(rawPath);

      if (decodedPath === null || !matchesHostRootPath(decodedPath)) {
        return value;
      }

      const split = splitRawUriPathAtSegmentCount(rawPath, host.segmentCount);

      if (!split) {
        return value;
      }

      preferredHostUriPrefix = `${FILE_URI_SCHEME}${split.prefix}`;

      const normalizedSuffix = split.suffix.replace(/%5[cC]/g, '/');

      return `${remote.defaultUriPrefix}${normalizedSuffix}`;
    }

    const normalizedValue = value.replace(/\\/g, '/');

    if (host.isWindows) {
      if (normalizedValue.toLowerCase() === host.normalizedPath.toLowerCase()) {
        return remote.normalizedPath;
      }
    } else if (normalizedValue === host.normalizedPath) {
      return remote.normalizedPath;
    }

    return value;
  }

  function toLocalString(value: string): string {
    if (value === remote.defaultUriPrefix) {
      return preferredHostUriPrefix;
    }

    if (value.startsWith(`${remote.defaultUriPrefix}/`)) {
      return (
        preferredHostUriPrefix + value.slice(remote.defaultUriPrefix.length)
      );
    }

    return value;
  }

  function mapDeep(
    payload: unknown,
    transform: (input: string) => string,
  ): unknown {
    if (typeof payload === 'string') {
      return transform(payload);
    }

    if (Array.isArray(payload)) {
      return payload.map((item) => mapDeep(item, transform));
    }

    if (isPlainObject(payload)) {
      const next: Record<string, unknown> = {};

      for (const [key, entryValue] of Object.entries(payload)) {
        next[transform(key)] = mapDeep(entryValue, transform);
      }

      return next;
    }

    return payload;
  }

  return {
    toRemoteString,
    toLocalString,
    rewriteClientMessage: (payload) => mapDeep(payload, toRemoteString),
    rewriteServerMessage: (payload) => mapDeep(payload, toLocalString),
  };
}

interface BridgeCliArgs {
  remoteRoot: string;
  hostRoot: string;
  command: string[];
}

function parseCliArgs(argv: string[]): BridgeCliArgs {
  let remoteRoot = process.cwd();
  let index = 0;

  while (index < argv.length) {
    const token = argv[index];

    if (token === '--remote-root') {
      const next = argv[index + 1];

      if (!next) {
        throw new Error('--remote-root requires a path value');
      }

      remoteRoot = next;
      index += 2;
      continue;
    }

    break;
  }

  const hostRoot = argv[index];

  if (!hostRoot) {
    throw new Error(
      'Usage: bun tools/docker-lsp-bridge.ts [--remote-root <path>] <host-root> -- <command> [args...]',
    );
  }

  index += 1;

  if (argv[index] !== '--') {
    throw new Error('Expected "--" before target LSP server command');
  }

  const command = argv.slice(index + 1);

  if (command.length === 0) {
    throw new Error('Missing target LSP server command after "--"');
  }

  return { remoteRoot, hostRoot, command };
}

function runBridge(argv: string[]): void {
  const { remoteRoot, hostRoot, command } = parseCliArgs(argv);
  const [executable, ...args] = command;

  if (!executable) {
    throw new Error('Missing target LSP server executable');
  }

  const translator = createUriTranslator(hostRoot, remoteRoot);
  const child = spawn(executable, args, {
    cwd: remoteRoot,
    stdio: ['pipe', 'pipe', 'inherit'],
  });

  const clientParser = createLspFrameParser((payload) => {
    const rewritten = translator.rewriteClientMessage(payload);

    child.stdin.write(encodeLspMessage(rewritten));
  });

  const serverParser = createLspFrameParser((payload) => {
    const rewritten = translator.rewriteServerMessage(payload);

    process.stdout.write(encodeLspMessage(rewritten));
  });

  process.stdin.on('data', (chunk: Buffer | string) => {
    const bytes =
      typeof chunk === 'string'
        ? ENCODER.encode(chunk)
        : new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);

    clientParser.push(bytes);
  });

  process.stdin.on('end', () => {
    child.stdin.end();
  });

  child.stdout.on('data', (chunk: Buffer | string) => {
    const bytes =
      typeof chunk === 'string'
        ? ENCODER.encode(chunk)
        : new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);

    serverParser.push(bytes);
  });

  const forwardSignal = (signal: NodeJS.Signals) => {
    child.kill(signal);
  };

  process.on('SIGTERM', () => forwardSignal('SIGTERM'));
  process.on('SIGINT', () => forwardSignal('SIGINT'));

  child.on('error', (error) => {
    process.stderr.write(`${String(error)}\n`);
    process.exit(1);
  });

  child.on('exit', (code, signal) => {
    if (signal) {
      process.kill(process.pid, signal);

      return;
    }

    process.exit(code ?? 0);
  });
}

if (import.meta.main) {
  runBridge(process.argv.slice(2));
}
