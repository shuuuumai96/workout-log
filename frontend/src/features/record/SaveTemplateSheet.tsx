import { Button } from 'konsta/react';
import { useState } from 'react';
import { BottomSheet } from '../../components/BottomSheet';

export function SaveTemplateSheet({
  defaultName,
  exerciseCount,
  onSave,
  onClose,
}: {
  defaultName: string;
  exerciseCount: number;
  onSave: (name: string, description: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(defaultName);
  const [description, setDescription] = useState('');
  const [error, setError] = useState('');

  return (
    <BottomSheet title="テンプレートとして保存" onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!name.trim()) {
            setError('テンプレート名を入力してください。');

            return;
          }

          onSave(name.trim(), description.trim());
        }}
      >
        <p className="m-0 text-sm text-app-ink/65">
          この日の{exerciseCount}
          種目の構成とセット数をテンプレートに保存します。次回から1タップでまとめて追加できます。
        </p>
        <label>
          テンプレート名
          <input
            type="text"
            value={name}
            placeholder="例：胸・肩の日"
            onChange={(event) => {
              setName(event.target.value);
              setError('');
            }}
          />
        </label>
        <label>
          メモ（任意）
          <input
            type="text"
            value={description}
            placeholder="例：週2回の基本メニュー"
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>
        {error && (
          <p
            className="m-0 text-xs text-red-700 dark:text-red-300"
            role="alert"
          >
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" rounded large className="primary flex-1">
            テンプレートを保存
          </Button>
          <Button type="button" rounded large inline clear onClick={onClose}>
            キャンセル
          </Button>
        </div>
      </form>
    </BottomSheet>
  );
}
