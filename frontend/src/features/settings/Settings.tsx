import { useAtomValue, useSetAtom } from 'jotai';
import {
  BlockTitle,
  ListItem,
  Segmented,
  SegmentedButton,
  Toggle,
} from 'konsta/react';
import { PageHeading } from '../../components/PageHeading';
import {
  changeKeepAwakeAtom,
  changeThemeAtom,
  keepAwakeAtom,
  themeAtom,
  themes,
} from '../../journal';
import { DEMO_MODE, resetDemoData } from '../../lib/api';
import { isExpectedRequestError, logClassifiedError } from '../../lib/logger';
import { triggerHaptic } from '../../lib/nativeBridge';
import DataManagement from './DataManagement';
import {
  SettingsActionRow,
  SettingsIcon,
  SettingsInfoRow,
  SettingsSection,
} from './SettingsIcon';

const WAKE_LOCK_SUPPORTED =
  typeof navigator !== 'undefined' && 'wakeLock' in navigator;

export default function Settings({
  onManage,
  onManageTemplates,
}: {
  onManage: () => void;
  onManageTemplates: () => void;
}) {
  const theme = useAtomValue(themeAtom);
  const changeTheme = useSetAtom(changeThemeAtom);
  const keepAwake = useAtomValue(keepAwakeAtom);
  const changeKeepAwake = useSetAtom(changeKeepAwakeAtom);

  return (
    <>
      <PageHeading title="設定" className="mb-2" />
      <BlockTitle className="px-4! mt-2! mb-1.5! text-xs! font-medium! tracking-wide text-app-ink/50!">
        外観
      </BlockTitle>
      <Segmented
        strong
        rounded
        role="group"
        aria-label="表示テーマ"
        className="rounded-xl!"
      >
        {themes.map(([value, label]) => (
          <SegmentedButton
            key={value}
            active={theme === value}
            aria-pressed={theme === value}
            onClick={() => changeTheme(value)}
          >
            {label}
          </SegmentedButton>
        ))}
      </Segmented>

      <SettingsSection title="トレーニング">
        <SettingsActionRow
          title="種目の管理"
          icon={
            <SettingsIcon tone="blue">
              <path d="M6.5 6.5v11" />
              <path d="M17.5 6.5v11" />
              <path d="M3.5 9v6" />
              <path d="M20.5 9v6" />
              <path d="M6.5 12h11" />
            </SettingsIcon>
          }
          onClick={onManage}
        />
        <SettingsActionRow
          title="テンプレートの管理"
          icon={
            <SettingsIcon tone="emerald">
              <path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2" />
              <rect x="9" y="3" width="6" height="4" rx="1" />
              <path d="M9 12h6" />
              <path d="M9 16h4" />
            </SettingsIcon>
          }
          onClick={onManageTemplates}
        />
        {WAKE_LOCK_SUPPORTED && (
          <ListItem
            titleFontSizeIos="text-[15px]"
            innerClassName="py-2.5!"
            mediaClassName="me-3! py-1.5!"
            titleWrapClassName="gap-3"
            title={
              <span className="grid gap-0.5">
                <span>記録中は画面を消灯しない</span>
                <span className="text-xs leading-snug text-app-ink/50">
                  記録画面の表示中とタイマー計測中の自動ロックを防ぎます
                </span>
              </span>
            }
            media={
              <SettingsIcon tone="amber">
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2" />
                <path d="M12 20v2" />
                <path d="m4.93 4.93 1.41 1.41" />
                <path d="m17.66 17.66 1.41 1.41" />
                <path d="M2 12h2" />
                <path d="M20 12h2" />
                <path d="m6.34 17.66-1.41 1.41" />
                <path d="m19.07 4.93-1.41 1.41" />
              </SettingsIcon>
            }
            after={
              <Toggle
                checked={keepAwake}
                onChange={() => {
                  triggerHaptic('selection');
                  changeKeepAwake(!keepAwake);
                }}
              />
            }
          />
        )}
      </SettingsSection>

      <DataManagement />

      <SettingsSection title="その他" listClassName="mb-4!">
        {DEMO_MODE && (
          <SettingsActionRow
            title="デモデータを初期状態に戻す"
            subtitle="このブラウザに保存されたデモ用記録をリセットします"
            icon={
              <SettingsIcon tone="amber">
                <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                <path d="M3 3v5h5" />
              </SettingsIcon>
            }
            onClick={() => {
              void resetDemoData()
                .then(() => window.location.reload())
                .catch((error) => {
                  logClassifiedError(
                    'デモデータのリセットに失敗しました',
                    error,
                    isExpectedRequestError,
                  );
                });
            }}
          />
        )}
        <SettingsInfoRow
          title="バージョン"
          icon={
            <SettingsIcon tone="slate">
              <circle cx="12" cy="12" r="9" />
              <path d="M12 16v-4" />
              <path d="M12 8h.01" />
            </SettingsIcon>
          }
          after={
            <span className="text-[15px] tabular-nums text-app-ink/50">
              {__APP_VERSION__}
            </span>
          }
        />
      </SettingsSection>
    </>
  );
}
