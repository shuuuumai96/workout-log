import { Button, List, ListInput } from 'konsta/react';
import { useId, useState } from 'react';
import type { ExerciseRecord } from '../../../../shared/schemas';
import { trackingForEquipment } from '../../../../shared/exerciseRules';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { equipmentNames, muscleGroups } from '../../lib/labels';
import { identity, stamp } from '../../lib/identity';

export function ExerciseForm({
  initial,
  onSubmit,
  onCancel,
  record = false,
  muscleGroup,
}: {
  initial?: ExerciseRecord;
  onSubmit: (exercise: ExerciseRecord) => void;
  onCancel: () => void;
  record?: boolean;
  muscleGroup?: string;
}) {
  const inputId = useId();
  const [pendingSubmit, setPendingSubmit] = useState<ExerciseRecord | null>(
    null,
  );

  return (
    <>
      <form
        className="exercise-form"
        onSubmit={(e) => {
          e.preventDefault();
          const fields = new FormData(e.currentTarget);
          const name = String(fields.get('name')).trim();

          if (!name) {
            return;
          }

          const equipment = String(
            fields.get('equipment'),
          ) as ExerciseRecord['equipment'];
          const nextRecord: ExerciseRecord = {
            ...(initial || identity()),
            updated_at: stamp(),
            name,
            muscle_group: String(fields.get('muscle')),
            equipment,
            ...trackingForEquipment(equipment),
            is_archived: initial?.is_archived || false,
            is_favorite: initial?.is_favorite || false,
          };

          if (initial && equipment !== initial.equipment) {
            setPendingSubmit(nextRecord);

            return;
          }

          onSubmit(nextRecord);
        }}
      >
        <List strong className="m-0!">
          <ListInput
            label={<label htmlFor={inputId + '-name'}>種目名</label>}
            inputId={inputId + '-name'}
            autoFocus
            name="name"
            placeholder="例：ベンチプレス"
            defaultValue={initial?.name}
            required
            maxLength={120}
          />
          <ListInput
            label={<label htmlFor={inputId + '-muscle'}>部位</label>}
            inputId={inputId + '-muscle'}
            type="select"
            name="muscle"
            defaultValue={initial?.muscle_group || muscleGroup}
          >
            {muscleGroups.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </ListInput>
          <ListInput
            label={<label htmlFor={inputId + '-equipment'}>器具</label>}
            inputId={inputId + '-equipment'}
            type="select"
            name="equipment"
            defaultValue={initial?.equipment}
          >
            {Object.entries(equipmentNames).map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </ListInput>
        </List>
        <div className="actions flex flex-wrap items-center gap-2">
          <Button rounded large inline clear type="button" onClick={onCancel}>
            戻る
          </Button>
          <Button rounded large inline className="primary" type="submit">
            {record ? '登録して記録に追加' : initial ? '変更を保存' : '登録'}
          </Button>
        </div>
      </form>
      {pendingSubmit && (
        <ConfirmSheet
          title="器具を変更"
          message="器具の変更は過去の記録にも適用されます。"
          confirmLabel="変更する"
          destructive={false}
          onConfirm={() => onSubmit(pendingSubmit)}
          onClose={() => setPendingSubmit(null)}
        />
      )}
    </>
  );
}
