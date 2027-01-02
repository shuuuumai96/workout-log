#!/usr/bin/env sh
set -eu

# 外部公開（本番）構成のデプロイおよび起動後疎通チェックを行う。
# リリースディレクトリ切替時にも環境変数が失われないよう、共有 .env を明示指定して起動する。

ENV_FILE="${ENV_FILE:-/opt/workout-log/.env}"
COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:-workout-log}"
APP_PORT="${PORT:-3000}"
VERIFY_PUBLIC_ORIGIN="${VERIFY_PUBLIC_ORIGIN:-0}"

if [ ! -f "$ENV_FILE" ]; then
  echo "エラー: 環境変数ファイルが見つかりません: $ENV_FILE" >&2
  echo "共有 .env（例: /opt/workout-log/.env）を作成し、WORKOUT_ALLOWED_ORIGINS を設定してください。" >&2
  exit 1
fi

set -a
# shellcheck disable=SC1090
. "$ENV_FILE"
set +a

if [ -z "${WORKOUT_ALLOWED_ORIGINS:-}" ]; then
  echo "エラー: $ENV_FILE に WORKOUT_ALLOWED_ORIGINS が設定されていません。" >&2
  exit 1
fi

echo "==> コンテナをビルド・起動します (project: $COMPOSE_PROJECT_NAME, env: $ENV_FILE)"
docker compose \
  -p "$COMPOSE_PROJECT_NAME" \
  -f compose.yaml \
  -f compose.prod.yaml \
  --env-file "$ENV_FILE" \
  up --build -d --wait

CONTAINER_NAME="${COMPOSE_PROJECT_NAME}-workout-log-1"
EXPECTED_VOLUME="${COMPOSE_PROJECT_NAME}_workout-data"
MOUNTED_VOLUMES=$(docker inspect "$CONTAINER_NAME" --format '{{range .Mounts}}{{.Name}} {{end}}')
case " $MOUNTED_VOLUMES " in
  *" $EXPECTED_VOLUME "*)
    echo "  OK: 永続ボリューム接続を確認 ($EXPECTED_VOLUME)"
    ;;
  *)
    echo "エラー: 期待する永続ボリューム ($EXPECTED_VOLUME) がマウントされていません: $MOUNTED_VOLUMES" >&2
    exit 1
    ;;
esac

CONTAINER_UID=$(docker exec "$CONTAINER_NAME" id -u)
if [ "$CONTAINER_UID" = "0" ]; then
  echo "エラー: コンテナが root (uid=0) で動作しています。" >&2
  exit 1
fi
echo "  OK: 非 root ユーザーで稼働中 (uid=$CONTAINER_UID)"

echo "==> 許可オリジンの Host ヘッダーでヘルスチェックを実行します"
OLD_IFS="$IFS"
IFS=','
FIRST_HOST=""
for raw_origin in $WORKOUT_ALLOWED_ORIGINS; do
  origin=$(printf '%s' "$raw_origin" | tr -d '[:space:]')
  if [ -z "$origin" ]; then
    continue
  fi

  host=$(printf '%s' "$origin" | sed -E 's#^https?://([^/]+)/?$#\1#')
  if [ -z "$host" ] || [ "$host" = "$origin" ]; then
    echo "エラー: WORKOUT_ALLOWED_ORIGINS の形式が不正です: $origin" >&2
    IFS="$OLD_IFS"
    exit 1
  fi

  if [ -z "$FIRST_HOST" ]; then
    FIRST_HOST="$host"
  fi

  status=$(curl -sS -o /dev/null -w '%{http_code}' -H "Host: $host" "http://127.0.0.1:${APP_PORT}/api/v1/health")
  if [ "$status" != "200" ]; then
    echo "エラー: Host=$host のヘルスチェックに失敗しました (HTTP $status)" >&2
    IFS="$OLD_IFS"
    exit 1
  fi
  echo "  OK: Host=$host -> HTTP 200"

  if [ "$VERIFY_PUBLIC_ORIGIN" = "1" ]; then
    public_status=$(curl -sS -o /dev/null -w '%{http_code}' "${origin%/}/api/v1/health")
    if [ "$public_status" != "200" ]; then
      echo "エラー: 公開 URL (${origin%/}/api/v1/health) の疎通に失敗しました (HTTP $public_status)" >&2
      IFS="$OLD_IFS"
      exit 1
    fi
    echo "  OK: ${origin%/}/api/v1/health -> HTTP 200"
  fi
done
IFS="$OLD_IFS"

if [ -z "$FIRST_HOST" ]; then
  echo "エラー: 有効な WORKOUT_ALLOWED_ORIGINS が1件も見つかりませんでした。" >&2
  exit 1
fi

echo "==> 不正 Host と Funnel リクエストが 403 になることを確認します"
invalid_status=$(curl -sS -o /dev/null -w '%{http_code}' -H "Host: invalid.example" "http://127.0.0.1:${APP_PORT}/api/v1/health")
if [ "$invalid_status" != "403" ]; then
  echo "エラー: 不正 Host が 403 で拒否されませんでした (HTTP $invalid_status)" >&2
  exit 1
fi

funnel_status=$(curl -sS -o /dev/null -w '%{http_code}' -H "Host: $FIRST_HOST" -H "Tailscale-Funnel-Request: ?1" "http://127.0.0.1:${APP_PORT}/api/v1/health")
if [ "$funnel_status" != "403" ]; then
  echo "エラー: Tailscale-Funnel-Request が 403 で拒否されませんでした (HTTP $funnel_status)" >&2
  exit 1
fi

running_version=$(curl -sS -H "Host: $FIRST_HOST" "http://127.0.0.1:${APP_PORT}/api/v1/openapi.json" | sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)
echo "  OK: 稼働 API バージョン=${running_version:-unknown}"
echo "デプロイと疎通チェックが完了しました。"
