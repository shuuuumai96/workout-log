import { apiPath } from '../../shared/apiPaths.js';
import type { FastifyInstance } from 'fastify';
import { errorResponses } from './responses.js';
import { HTTP_STATUS } from '../../shared/httpStatus.js';
import type { Store } from '../db/store.js';
import { Type as T } from '@sinclair/typebox';
import {
  Exercise,
  Template,
  TemplateExercise,
  Id,
  Workout,
  WorkoutExercise,
  SetRecord,
  Params,
  type AppState,
} from '../../shared/schemas.js';
import {
  findResource,
  createResource,
  updateResource,
  deleteResource,
} from '../services/resources.js';

export function registerResourceRoutes(app: FastifyInstance, store: Store) {
  const resources = [
    { path: 'exercises', key: 'exercises', schema: Exercise },
    { path: 'workouts', key: 'workouts', schema: Workout },
    {
      path: 'workout-exercises',
      key: 'workout_exercises',
      schema: WorkoutExercise,
    },
    { path: 'workout-templates', key: 'workout_templates', schema: Template },
    {
      path: 'template-exercises',
      key: 'template_exercises',
      schema: TemplateExercise,
    },
    { path: 'sets', key: 'sets', schema: SetRecord },
  ] as const;

  for (const resource of resources) {
    const collectionPath = apiPath(resource.path);
    const itemPath = `${collectionPath}/:id`;

    app.get<{ Querystring: { workout_exercise_id?: string } }>(
      collectionPath,
      {
        schema: {
          ...(resource.key === 'sets'
            ? { querystring: T.Object({ workout_exercise_id: T.Optional(Id) }) }
            : {}),
          response: {
            [HTTP_STATUS.OK]: T.Array(resource.schema),
            ...errorResponses,
          },
        },
      },
      async (req) => {
        const parent = req.query.workout_exercise_id;

        return resource.key === 'sets' && parent
          ? store.readSetsByLink(parent)
          : store.readCollection(resource.key);
      },
    );
    app.get<{ Params: { id: string } }>(
      itemPath,
      {
        schema: {
          params: Params,
          response: { [HTTP_STATUS.OK]: resource.schema, ...errorResponses },
        },
      },
      async (req) => {
        return findResource(store, resource.key, req.params.id);
      },
    );
    app.post<{ Body: Record<string, unknown> }>(
      collectionPath,
      {
        schema: {
          body: resource.schema,
          response: { [HTTP_STATUS.OK]: resource.schema, ...errorResponses },
        },
      },
      async (req) => {
        return createResource(store, resource.key, req.body);
      },
    );
    app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>(
      itemPath,
      {
        schema: {
          params: Params,
          response: { [HTTP_STATUS.OK]: resource.schema, ...errorResponses },
          body: T.Partial(T.Omit(resource.schema, ['id', 'created_at'])),
        },
      },
      async (req) => {
        return updateResource(store, resource.key, req.params.id, req.body);
      },
    );
    app.delete<{ Params: { id: string } }>(
      itemPath,
      {
        schema: {
          params: Params,
          response: {
            [HTTP_STATUS.OK]: T.Object({ ok: T.Boolean() }),
            ...errorResponses,
          },
        },
      },
      async (req) => {
        return deleteResource(store, resource.key, req.params.id);
      },
    );
  }

  app.post<{
    Params: { id: string };
    Body: Omit<AppState['workout_exercises'][number], 'session_id'>;
  }>(
    apiPath('workouts/:id/exercises'),
    {
      schema: {
        params: Params,
        response: { [HTTP_STATUS.OK]: WorkoutExercise, ...errorResponses },
        body: T.Omit(WorkoutExercise, ['session_id']),
      },
    },
    async (req) => {
      return createResource(store, 'workout_exercises', {
        ...req.body,
        session_id: req.params.id,
      });
    },
  );
  app.post<{
    Params: { id: string };
    Body: Omit<AppState['sets'][number], 'workout_exercise_id'>;
  }>(
    apiPath('workout-exercises/:id/sets'),
    {
      schema: {
        params: Params,
        response: { [HTTP_STATUS.OK]: SetRecord, ...errorResponses },
        body: T.Omit(SetRecord, ['workout_exercise_id']),
      },
    },
    async (req) => {
      return createResource(store, 'sets', {
        ...req.body,
        workout_exercise_id: req.params.id,
      });
    },
  );
}
