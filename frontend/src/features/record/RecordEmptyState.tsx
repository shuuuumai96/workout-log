import { Button, List, ListItem } from 'konsta/react';
import { useMemo } from 'react';
import type { AppState } from '../../../../shared/schemas';
import { summarizeTemplates } from '../../lib/templateCatalog';

export function RecordLoadErrorState({
  error,
  onRetry,
  onPickExercise,
}: {
  error: string;
  onRetry: () => void;
  onPickExercise: () => void;
}) {
  return (
    <div role="alert" className="record-empty space-y-4 py-12 text-center">
      <h2>この日の記録を読み込めませんでした</h2>
      <p>{error}</p>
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

export function RecordEmptyState({
  templates,
  templateExercises,
  exercises,
  onPickExercise,
  onApplyTemplate,
}: {
  templates: AppState['workout_templates'];
  templateExercises: AppState['template_exercises'];
  exercises: AppState['exercises'];
  onPickExercise: () => void;
  onApplyTemplate: (templateId: string) => void;
}) {
  const summaries = useMemo(
    () => summarizeTemplates(templates, templateExercises, exercises),
    [templates, templateExercises, exercises],
  );

  return (
    <div className="record-empty space-y-4 py-12 text-center">
      <h2>この日の記録はありません</h2>
      <Button rounded large inline className="primary" onClick={onPickExercise}>
        ＋ 最初の種目を追加
      </Button>
      {summaries.length > 0 && (
        <div className="mx-auto max-w-md space-y-2 pt-4 text-left">
          <div className="px-2 text-xs font-medium text-app-ink/55">
            テンプレートから開始
          </div>
          <List
            strong
            inset
            className="mx-0! my-0! overflow-hidden rounded-2xl! border border-app-ink/[0.07]"
          >
            {summaries.map(({ template, exerciseNames, subtitle }) => (
              <ListItem
                key={template.id}
                link
                linkComponent="button"
                linkProps={{ type: 'button' }}
                contentClassName="w-full text-left"
                title={template.name}
                subtitle={subtitle}
                after={
                  <span className="text-xs text-app-ink/50 tabular-nums">
                    {exerciseNames.length}種目
                  </span>
                }
                onClick={() => onApplyTemplate(template.id)}
              />
            ))}
          </List>
        </div>
      )}
    </div>
  );
}
