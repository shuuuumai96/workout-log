import { useAtomValue, useSetAtom } from 'jotai';
import {
  BlockTitle,
  List,
  ListItem,
  Segmented,
  SegmentedButton,
} from 'konsta/react';
import { changeThemeAtom, themeAtom, themes } from '../../journal';
import { DEMO_MODE, resetDemoData } from '../../lib/api';
import { isExpectedRequestError, logClassifiedError } from '../../lib/logger';
import { PageHeading } from '../../components/PageHeading';
import DataManagement from './DataManagement';
import {
  SETTINGS_ITEM_PROPS,
  SETTINGS_LIST_CLASS,
  SETTINGS_TITLE_CLASS,
  SettingsIcon,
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

      <BlockTitle className={SETTINGS_TITLE_CLASS}>トレーニング</BlockTitle>
      <List strong inset className={SETTINGS_LIST_CLASS}>
        <ListItem
          {...SETTINGS_ITEM_PROPS}
          link
          linkComponent="button"
          contentClassName="w-full text-left"
          linkProps={{ type: 'button' }}
          title="種目の管理"
          media={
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
        <ListItem
          {...SETTINGS_ITEM_PROPS}
          link
          linkComponent="button"
          contentClassName="w-full text-left"
          linkProps={{ type: 'button' }}
          title="テンプレートの管理"
          media={
            <SettingsIcon tone="emerald">
              <path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2" />
              <rect x="9" y="3" width="6" height="4" rx="1" />
              <path d="M9 12h6" />
              <path d="M9 16h4" />
            </SettingsIcon>
          }
          onClick={onManageTemplates}
        />
      </List>

      <DataManagement />

      <BlockTitle className={SETTINGS_TITLE_CLASS}>その他</BlockTitle>
      <List strong inset className={`${SETTINGS_LIST_CLASS} mb-4!`}>
        {DEMO_MODE && (
          <ListItem
            {...SETTINGS_ITEM_PROPS}
            link
            linkComponent="button"
            contentClassName="w-full text-left"
            linkProps={{ type: 'button' }}
            title="デモデータを初期状態に戻す"
            subtitle="このブラウザに保存されたデモ用記録をリセットします"
            media={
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
        <ListItem
          {...SETTINGS_ITEM_PROPS}
          title="バージョン"
          media={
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
      </List>
    </>
  );
}
