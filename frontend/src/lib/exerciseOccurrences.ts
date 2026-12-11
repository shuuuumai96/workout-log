/** 同日に同じ種目が複数枠あるときだけ、表示順に「1回目」「2回目」の補助ラベルを返す。 */
export function exerciseOccurrences(
  links: readonly { id: string; exercise_id: string }[],
) {
  const totals = new Map<string, number>();

  for (const { exercise_id } of links) {
    totals.set(exercise_id, (totals.get(exercise_id) ?? 0) + 1);
  }

  const counts = new Map<string, number>();
  const labels = new Map<string, string>();

  for (const { id, exercise_id } of links) {
    if ((totals.get(exercise_id) ?? 0) < 2) {
      continue;
    }

    const next = (counts.get(exercise_id) ?? 0) + 1;

    counts.set(exercise_id, next);
    labels.set(id, `${next}回目`);
  }

  return labels;
}
