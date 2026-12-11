import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ESLint } from 'eslint';
import { format, resolveConfig } from 'prettier';

test('可読性ルールで詰め込みを検出し、自動修正とPrettierの後も合格する', async () => {
  const filePath = 'frontend/src/readability-probe.ts';
  const source =
    'class Example { value = 1; method() { const first = 1, second = 2; if (first) return second; return first; } other() {} }';
  const checker = new ESLint();
  const [result] = await checker.lintText(source, { filePath });
  const rules = new Set(result.messages.map((message) => message.ruleId));

  for (const rule of [
    'one-var',
    'curly',
    '@stylistic/lines-between-class-members',
    '@stylistic/padding-line-between-statements',
  ]) {
    assert.ok(rules.has(rule), `${rule}が無効になっています`);
  }

  const fixer = new ESLint({ fix: true });
  const [fixed] = await fixer.lintText(source, { filePath });
  const formatted = await format(fixed.output ?? source, {
    ...(await resolveConfig(filePath)),
    filepath: filePath,
  });
  const [checked] = await checker.lintText(formatted, { filePath });

  assert.deepEqual(checked.messages, []);

  for (const [filePath, source] of [
    [
      'frontend/src/probe.ts',
      'export const identity = <T>(value: T): T => value;',
    ],
    ['frontend/src/probe.tsx', 'export const View = () => <p>記録</p>;'],
  ]) {
    const [parsed] = await checker.lintText(source, { filePath });

    assert.equal(parsed.fatalErrorCount, 0, JSON.stringify(parsed.messages));
  }
});
