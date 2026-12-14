import { NavLink } from 'react-router-dom';
import { useAtomValue } from 'jotai';
import { Glass, Tabbar, TabbarLink } from 'konsta/react';
import { journalStatus, journalStatusAtom } from '../journal';
import { DEMO_MODE } from '../lib/api';

const navItems = [
  ['/', 'ホーム'],
  ['/record', '記録'],
  ['/history', '履歴'],
  ['/settings', '設定'],
] as const;

function NavigationIcon({ index, active }: { index: number; active: boolean }) {
  const paths = [
    'M3 10 12 3l9 7v10H3z M9 20v-7h6v7',
    'M5 4h14v17H5z M9 2v4 M15 2v4 M8 11h8 M8 15h8',
    'M4 5h16v16H4z M4 9h16 M8 2v5 M16 2v5 M8 13h2 M14 13h2 M8 17h2',
    'M5 6h14 M5 12h14 M5 18h14 M9 3v6 M15 9v6 M9 15v6',
  ];

  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill={active ? 'currentColor' : 'none'}
      fillOpacity={active ? 0.14 : 0}
      stroke="currentColor"
      strokeWidth={active ? 2 : 1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[index]} />
    </svg>
  );
}

function SaveStatus() {
  const status = useAtomValue(journalStatusAtom);
  const presentation = journalStatus(status);
  const dotColor = presentation.error
    ? 'bg-red-500'
    : status === 'conflict'
      ? 'bg-amber-500'
      : status === 'saving' || status === 'pending'
        ? 'bg-primary'
        : status === 'saved'
          ? 'bg-emerald-500/75'
          : 'bg-app-ink/35';

  return (
    <span
      role="status"
      className={`status inline-flex items-center gap-1.5 text-xs leading-none font-medium ${
        presentation.error
          ? 'text-red-600 dark:text-red-300'
          : status === 'conflict'
            ? 'text-amber-700 dark:text-amber-300'
            : 'text-app-ink/60'
      }`}
    >
      <span
        aria-hidden="true"
        className={`inline-block size-1.5 rounded-full ${dotColor}`}
      />
      {presentation.label}
    </span>
  );
}

export function AppHeader({
  pathname,
  date,
}: {
  pathname: string;
  date: string;
}) {
  return (
    <>
      <header className="app-header border-b border-app-ink/8 bg-app-surface pt-[max(0.5rem,var(--k-safe-area-top))]">
        <div className="mx-auto flex min-h-11 max-w-3xl items-center justify-between gap-3 px-4">
          <NavLink
            className="app-name inline-flex items-center gap-1.5 text-[17px] leading-tight font-bold tracking-tight"
            to="/"
          >
            Workout Log
            {DEMO_MODE && (
              <span className="rounded-full bg-app-ink/10 px-1.5 py-0.5 text-[10px] font-medium text-app-ink/70">
                デモ
              </span>
            )}
          </NavLink>
          <SaveStatus />
        </div>
      </header>
      <Tabbar
        component="nav"
        aria-label="メインナビゲーション"
        icons
        labels
        className="app-nav fixed inset-x-0 bottom-0 z-30 mx-auto max-w-3xl"
      >
        {/* ToolbarPaneのタッチ処理はタブのリンクを二重に実行する。 */}
        <Glass className="relative flex h-full w-full items-center justify-between rounded-full md:w-auto">
          {navItems.map(([path, label], index) => {
            const active =
              path === '/' ? pathname === '/' : pathname.startsWith(path);

            return (
              <TabbarLink
                key={path}
                component={NavLink}
                linkProps={{
                  to: path === '/record' ? `/record?date=${date}` : path,
                  end: path !== '/record',
                }}
                active={active}
                data-active={active}
                icon={<NavigationIcon index={index} active={active} />}
                label={label}
              />
            );
          })}
        </Glass>
      </Tabbar>
    </>
  );
}
