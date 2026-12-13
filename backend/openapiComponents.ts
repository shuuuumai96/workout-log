import type { FastifyInstance } from 'fastify';
import type { TSchema } from '@sinclair/typebox';
import { AnalysisExport } from '../shared/analysisExport.js';
import {
  AnalyticsActiveExercise,
  AnalyticsDailyPoint,
  AnalyticsExerciseDetailResponse,
  AnalyticsExerciseHighlight,
  AnalyticsExerciseSession,
  AnalyticsMuscleSummary,
  AnalyticsOverviewResponse,
  AnalyticsPerformedSet,
  AnalyticsSummaryRowSchema,
  Backup,
  BackupImport,
  BackupImportCounts,
  BackupImportResponse,
  BootstrapResponse,
  Exercise,
  ExercisePreviousContext,
  HistoryPageResponse,
  HistoryPreviousLink,
  HomeDaySummary,
  HomeMetricPoint,
  HomeOverviewResponse,
  MutationInspectRequest,
  MutationRequest,
  RecordDayResponse,
  ScopedSnapshotResponse,
  SetRecord,
  SettingsMap,
  State,
  Template,
  TemplateExercise,
  Workout,
  WorkoutCalendarDay,
  WorkoutCalendarResponse,
  WorkoutExercise,
} from '../shared/schemas.js';
import { ApiErrorResponse, ConflictErrorResponse } from './routes/index.js';

const SHARED_OPENAPI_SCHEMAS: ReadonlyArray<readonly [string, TSchema]> = [
  ['ApiErrorResponse', ApiErrorResponse],
  ['SettingsMap', SettingsMap],
  ['Exercise', Exercise],
  ['Workout', Workout],
  ['WorkoutExercise', WorkoutExercise],
  ['SetRecord', SetRecord],
  ['Template', Template],
  ['TemplateExercise', TemplateExercise],
  ['State', State],
  ['ScopedSnapshotResponse', ScopedSnapshotResponse],
  ['ConflictErrorResponse', ConflictErrorResponse],
  ['MutationRequest', MutationRequest],
  ['MutationInspectRequest', MutationInspectRequest],
  ['BootstrapResponse', BootstrapResponse],
  ['HomeDaySummary', HomeDaySummary],
  ['HomeMetricPoint', HomeMetricPoint],
  ['HomeOverviewResponse', HomeOverviewResponse],
  ['ExercisePreviousContext', ExercisePreviousContext],
  ['RecordDayResponse', RecordDayResponse],
  ['WorkoutCalendarDay', WorkoutCalendarDay],
  ['WorkoutCalendarResponse', WorkoutCalendarResponse],
  ['HistoryPreviousLink', HistoryPreviousLink],
  ['HistoryPageResponse', HistoryPageResponse],
  ['AnalyticsSummaryRow', AnalyticsSummaryRowSchema],
  ['AnalyticsDailyPoint', AnalyticsDailyPoint],
  ['AnalyticsMuscleSummary', AnalyticsMuscleSummary],
  ['AnalyticsExerciseHighlight', AnalyticsExerciseHighlight],
  ['AnalyticsActiveExercise', AnalyticsActiveExercise],
  ['AnalyticsOverviewResponse', AnalyticsOverviewResponse],
  ['AnalyticsPerformedSet', AnalyticsPerformedSet],
  ['AnalyticsExerciseSession', AnalyticsExerciseSession],
  ['AnalyticsExerciseDetailResponse', AnalyticsExerciseDetailResponse],
  ['Backup', Backup],
  ['BackupImport', BackupImport],
  ['BackupImportCounts', BackupImportCounts],
  ['BackupImportResponse', BackupImportResponse],
  ['AnalysisExport', AnalysisExport],
];

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const canonicalCache = new WeakMap<object, string>();

function canonicalize(value: unknown): string {
  if (typeof value !== 'object' || value === null) {
    return JSON.stringify(value);
  }

  const cached = canonicalCache.get(value);

  if (cached !== undefined) {
    return cached;
  }

  let serialized: string;

  if (Array.isArray(value)) {
    serialized = `[${value.map((item) => canonicalize(item)).join(',')}]`;
  } else {
    const record = value as JsonRecord;
    const entries = Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalize(record[key])}`);

    serialized = `{${entries.join(',')}}`;
  }

  canonicalCache.set(value, serialized);

  return serialized;
}

function replaceMatchingSchemas(
  node: unknown,
  refsByJson: ReadonlyMap<string, string>,
  skipSelf = false,
): unknown {
  if (Array.isArray(node)) {
    return node.map((item) => replaceMatchingSchemas(item, refsByJson));
  }

  if (!isRecord(node)) {
    return node;
  }

  const next: JsonRecord = {};

  for (const [key, value] of Object.entries(node)) {
    if (key === 'properties' && isRecord(value)) {
      const nextProps: JsonRecord = {};

      for (const [propKey, propSchema] of Object.entries(value)) {
        nextProps[propKey] = replaceMatchingSchemas(propSchema, refsByJson);
      }

      next[key] = nextProps;
      continue;
    }

    if (key === 'patternProperties' && isRecord(value)) {
      const nextPatterns: JsonRecord = {};

      for (const [pattern, patternSchema] of Object.entries(value)) {
        nextPatterns[pattern] = replaceMatchingSchemas(
          patternSchema,
          refsByJson,
        );
      }

      next[key] = nextPatterns;
      continue;
    }

    next[key] = replaceMatchingSchemas(value, refsByJson);
  }

  if (!skipSelf) {
    const refName = refsByJson.get(canonicalize(next));

    if (refName) {
      return { $ref: `#/components/schemas/${refName}` };
    }
  }

  return next;
}

function replaceSchemasInTree(
  node: unknown,
  refsByJson: ReadonlyMap<string, string>,
): unknown {
  if (Array.isArray(node)) {
    return node.map((item) => replaceSchemasInTree(item, refsByJson));
  }

  if (!isRecord(node)) {
    return node;
  }

  const next: JsonRecord = {};

  for (const [key, value] of Object.entries(node)) {
    next[key] =
      key === 'schema'
        ? replaceMatchingSchemas(value, refsByJson)
        : replaceSchemasInTree(value, refsByJson);
  }

  return next;
}

/** 共有TypeBoxスキーマをFastifyへ登録し、OpenAPIのcomponents.schemasへ出力させる。 */
export function registerOpenApiSchemas(app: FastifyInstance) {
  for (const [name, schema] of SHARED_OPENAPI_SCHEMAS) {
    app.addSchema({ ...schema, $id: name });
  }
}

/** Fastifyがインライン展開した重複スキーマをcomponents.schemasへの$refへ統一する。 */
export function deduplicateOpenApiObject<T extends JsonRecord>(
  openapiObject: T,
): T {
  const components = isRecord(openapiObject.components)
    ? openapiObject.components
    : undefined;
  const schemas =
    components && isRecord(components.schemas) ? components.schemas : undefined;

  if (!schemas) {
    return openapiObject;
  }

  const refsByJson = new Map<string, string>();
  const nextSchemas: JsonRecord = {};

  // 小さいスキーマから順に$ref化することで、複合スキーマ内のネスト参照も統一する
  const orderedNames = Object.keys(schemas).sort(
    (a, b) => canonicalize(schemas[a]).length - canonicalize(schemas[b]).length,
  );

  for (const name of orderedNames) {
    const raw = schemas[name];
    const replaced = replaceMatchingSchemas(raw, refsByJson, true);

    nextSchemas[name] = replaced;
    refsByJson.set(canonicalize(raw), name);
    refsByJson.set(canonicalize(replaced), name);
  }

  const nextPaths = isRecord(openapiObject.paths)
    ? replaceSchemasInTree(openapiObject.paths, refsByJson)
    : openapiObject.paths;

  return {
    ...openapiObject,
    components: {
      ...components,
      schemas: nextSchemas,
    },
    paths: nextPaths,
  };
}
