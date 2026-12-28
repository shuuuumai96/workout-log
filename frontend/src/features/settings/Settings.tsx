import { useAtomValue, useSetAtom } from 'jotai';
import { BlockTitle, Segmented, SegmentedButton } from 'konsta/react';
import { PageHeading } from '../../components/PageHeading';
import { changeThemeAtom, themeAtom, themes } from '../../journal';
import { DEMO_MODE, resetDemoData } from '../../lib/api';
import { isExpectedRequestError, logClassifiedError } from '../../lib/logger';
import DataManagement from './DataManagement';
import {
  SettingsActionRow,
  SettingsIcon,
  SettingsInfoRow,
  SettingsSection,
} from './SettingsIcon';

export default function Settings({
  onManage,
  onManageTemplates,
}: {
  onManage: () => void;
  onManageTemplates: () => void;
}) {
  const theme = useAtomValue(themeAtom);
  const changeTheme = useSetAtom(changeThemeAtom);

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
