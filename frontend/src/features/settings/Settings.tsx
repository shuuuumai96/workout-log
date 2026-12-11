import { useAtomValue, useSetAtom } from 'jotai';
import {
  BlockTitle,
  List,
  ListItem,
  Segmented,
  SegmentedButton,
} from 'konsta/react';
import { changeThemeAtom, themeAtom, themes } from '../../lib/theme';
import { DEMO_MODE } from '../../lib/api';
import { resetDemoData } from '../../lib/demoTransport';
import { PageHeading } from '../../components/PageHeading';
import DataManagement from './DataManagement';
import {
  SETTINGS_ITEM_PROPS,
  SETTINGS_LIST_CLASS,
  SETTINGS_TITLE_CLASS,
  SettingsIcon,
} from './SettingsIcon';

export default function Settings({ onManage }: { onManage: () => void }) {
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
              resetDemoData();
              window.location.reload();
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
