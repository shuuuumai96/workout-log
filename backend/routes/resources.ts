import { Type as T, type TObject } from '@sinclair/typebox';
import type { FastifyInstance } from 'fastify';
import { apiPath } from '../../shared/apiPaths.js';
import { HTTP_STATUS } from '../../shared/httpStatus.js';
import {
  Exercise,
  Id,
  Params,
  SetRecord,
  Template,
  TemplateExercise,
  Workout,
  WorkoutExercise,
  type AppState,
  type RecordCollection,
} from '../../shared/schemas.js';
import type { ResourceService } from '../services/index.js';
import { errorResponses } from './responses.js';

function registerCrudRoutes<K extends RecordCollection>(
  app: FastifyInstance,
  resourceService: ResourceService,
  path: string,
  key: K,
  schema: TObject,
) {
  type Item = AppState[K][number];

  const collectionPath = apiPath(path);
  const itemPath = `${collectionPath}/:id`;

  app.get<{ Querystring: { workout_exercise_id?: string } }>(
    collectionPath,
    {
      schema: {
        ...(key === 'sets'
          ? { querystring: T.Object({ workout_exercise_id: T.Optional(Id) }) }
          : {}),
        response: {
          [HTTP_STATUS.OK]: T.Array(schema),
          ...errorResponses,
        },
      },
    },
    async (req) => resourceService.list(key, req.query.workout_exercise_id),
  );
  app.get<{ Params: { id: string } }>(
    itemPath,
    {
      schema: {
        params: Params,
        response: { [HTTP_STATUS.OK]: schema, ...errorResponses },
      },
    },
    async (req) => resourceService.find(key, req.params.id),
  );
  app.post<{ Body: Item }>(
    collectionPath,
    {
      schema: {
        body: schema,
        response: { [HTTP_STATUS.OK]: schema, ...errorResponses },
      },
    },
    async (req) => resourceService.create(key, req.body as Item),
  );
  app.patch<{ Params: { id: string }; Body: Partial<Item> }>(
    itemPath,
    {
      schema: {
        params: Params,
        response: { [HTTP_STATUS.OK]: schema, ...errorResponses },
        body: T.Partial(T.Omit(schema, ['id', 'created_at'])),
      },
    },
    async (req) =>
      resourceService.update(key, req.params.id, req.body as Partial<Item>),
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
    async (req) => resourceService.delete(key, req.params.id),
  );
}

export function registerResourceRoutes(
  app: FastifyInstance,
  resourceService: ResourceService,
) {
  registerCrudRoutes(app, resourceService, 'exercises', 'exercises', Exercise);
  registerCrudRoutes(app, resourceService, 'workouts', 'workouts', Workout);
  registerCrudRoutes(
    app,
    resourceService,
    'workout-exercises',
    'workout_exercises',
    WorkoutExercise,
  );
  registerCrudRoutes(
    app,
    resourceService,
    'workout-templates',
    'workout_templates',
    Template,
  );
  registerCrudRoutes(
    app,
    resourceService,
    'template-exercises',
    'template_exercises',
    TemplateExercise,
  );
  registerCrudRoutes(app, resourceService, 'sets', 'sets', SetRecord);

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
    async (req) =>
      resourceService.create('workout_exercises', {
        ...req.body,
        session_id: req.params.id,
      }),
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
    async (req) =>
      resourceService.create('sets', {
        ...req.body,
        workout_exercise_id: req.params.id,
      }),
  );
}
