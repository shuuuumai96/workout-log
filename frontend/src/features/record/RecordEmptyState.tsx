import { Button, List, ListItem } from 'konsta/react';
import type { AppState } from '../../../../shared/schemas';

export function RecordEmptyState({
  dayLoadError,
  showLoadError,
  templates,
  templateExercises,
  exercises,
  onRetry,
  onPickExercise,
  onApplyTemplate,
}: {
  dayLoadError?: string;
  showLoadError: boolean;
  templates: AppState['workout_templates'];
  templateExercises: AppState['template_exercises'];
  exercises: AppState['exercises'];
  onRetry: () => void;
  onPickExercise: () => void;
  onApplyTemplate: (templateId: string) => void;
}) {
  if (showLoadError) {
    return (
      <div role="alert" className="record-empty space-y-4 py-12 text-center">
        <h2>この日の記録を読み込めませんでした</h2>
        <p>{dayLoadError}</p>
        <div className="flex flex-wrap justify-center gap-2">
          <Button rounded large inline className="primary" onClick={onRetry}>
            再試行
          </Button>
          <Button rounded large inline clear onClick={onPickExercise}>
            ＋ 種目を追加
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="record-empty space-y-4 py-12 text-center">
      <h2>この日の記録はありません</h2>
      <p>実施した種目を追加して、重量と回数を入力します。</p>
      <Button rounded large inline className="primary" onClick={onPickExercise}>
        ＋ 最初の種目を追加
      </Button>
      {templates.length > 0 && (
        <div className="mx-auto max-w-md space-y-2 pt-4 text-left">
          <div className="px-2 text-xs font-medium text-app-ink/55">
            テンプレートから開始
          </div>
          <List
            strong
            inset
            className="mx-0! my-0! overflow-hidden rounded-2xl! border border-app-ink/[0.07]"
          >
            {templates.map((template) => {
              const items = templateExercises
                .filter((item) => item.template_id === template.id)
                .sort((a, b) => a.order_index - b.order_index);
              const names = items
                .map(
                  (item) =>
                    exercises.find((ex) => ex.id === item.exercise_id)?.name,
                )
                .filter((name): name is string => Boolean(name));

              return (
                <ListItem
                  key={template.id}
                  link
                  linkComponent="button"
                  linkProps={{ type: 'button' }}
                  contentClassName="w-full text-left"
                  title={template.name}
                  subtitle={names.length > 0 ? names.join(' · ') : '種目なし'}
                  after={
                    <span className="text-xs text-app-ink/50 tabular-nums">
                      {names.length}種目
                    </span>
                  }
                  onClick={() => onApplyTemplate(template.id)}
                />
              );
            })}
          </List>
        </div>
      )}
    </div>
  );
}
