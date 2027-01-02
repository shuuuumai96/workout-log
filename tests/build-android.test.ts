import assert from 'node:assert/strict';
import test from 'node:test';
import { parseJavaMajorVersion, selectJavaHome } from '../tools/build-android';

test('parseJavaMajorVersion は Java 21+・Java 11・Java 8 の出力からメジャー番号を抽出する', () => {
  assert.equal(
    parseJavaMajorVersion(
      'openjdk version "21.0.6" 2025-01-21\nOpenJDK Runtime Environment',
    ),
    21,
  );
  assert.equal(
    parseJavaMajorVersion('openjdk version "11.0.23" 2024-04-16'),
    11,
  );
  assert.equal(parseJavaMajorVersion('java version "1.8.0_402"'), 8);
  assert.equal(parseJavaMajorVersion('not a java version'), null);
});

test('selectJavaHome は古い JAVA_HOME（JDK 11）をスキップし JDK 21 以上の候補を自動選択する', () => {
  const versions = new Map<string, number | null>([
    ['/jdk-11', 11],
    ['/missing', null],
    ['/android-studio/jbr', 21],
    ['/jdk-22', 22],
  ]);

  const selected = selectJavaHome(
    ['/jdk-11', '/missing', '/android-studio/jbr', '/jdk-22'],
    (candidate) => versions.get(candidate) ?? null,
  );

  assert.deepEqual(selected, {
    javaHome: '/android-studio/jbr',
    major: 21,
  });

  const noneFound = selectJavaHome(
    ['/jdk-11', '/missing'],
    (candidate) => versions.get(candidate) ?? null,
  );

  assert.equal(noneFound, null);
});
