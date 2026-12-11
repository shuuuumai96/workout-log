import { API_PATHS, apiPath, exportPath } from '../../shared/apiPaths.js';
import type { FastifyInstance } from 'fastify';
import type { Store } from '../db/store.js';
import { AnalysisExport } from '../../shared/analysisExport.js';
import {
  Backup,
  BackupImport,
  BackupImportResponse,
  ExportPeriod,
} from '../../shared/schemas.js';
import {
  BACKUP_IMPORT_BODY_LIMIT,
  BACKUP_IMPORT_TOO_LARGE,
  EXPORT_FILES,
} from '../../shared/exportFiles.js';
import { createAnalysisExport } from '../services/analysisExport.js';
import { createBackup, restoreBackup } from '../services/transfer.js';
import { HTTP_STATUS } from '../../shared/httpStatus.js';
import { APPLICATION_VERSION } from '../version.js';
import { ApiErrorResponse, errorResponses } from './responses.js';
import { sendMaybeCompressed } from './httpCache.js';

export function registerTransferRoutes(app: FastifyInstance, store: Store) {
  app.get(
    apiPath(exportPath('backup')),
    { schema: { response: { [HTTP_STATUS.OK]: Backup, ...errorResponses } } },
    async (req, reply) => {
      reply.header(
        'Content-Disposition',
        `attachment; filename="${EXPORT_FILES.backup.filename}"`,
      );
      const body = Buffer.from(
        JSON.stringify(
          createBackup(store.readBackupState(), APPLICATION_VERSION),
        ),
        'utf8',
      );

      return sendMaybeCompressed(req, reply, body);
    },
  );
  app.get<{ Querystring: typeof ExportPeriod.static }>(
    apiPath(exportPath('analysis')),
    {
      schema: {
        querystring: ExportPeriod,
        response: { [HTTP_STATUS.OK]: AnalysisExport, ...errorResponses },
      },
    },
    async (req, reply) => {
      reply.header(
        'Content-Disposition',
        `attachment; filename="${EXPORT_FILES.analysis.filename}"`,
      );
      const body = Buffer.from(
        JSON.stringify(
          createAnalysisExport(
            store.periodSlice(req.query.start, req.query.end),
            req.query,
          ),
        ),
        'utf8',
      );

      return sendMaybeCompressed(req, reply, body);
    },
  );
  app.post<{ Body: typeof BackupImport.static }>(
    apiPath(API_PATHS.importBackup),
    {
      bodyLimit: BACKUP_IMPORT_BODY_LIMIT,
      schema: {
        body: BackupImport,
        response: {
          [HTTP_STATUS.OK]: BackupImportResponse,
          ...errorResponses,
          [HTTP_STATUS.PAYLOAD_TOO_LARGE]: ApiErrorResponse,
        },
      },
      errorHandler: (error, _request, reply) => {
        if (error.code !== 'FST_ERR_CTP_BODY_TOO_LARGE') {
          return reply.send(error);
        }

        return reply.code(HTTP_STATUS.PAYLOAD_TOO_LARGE).send({
          error: {
            code: 'VALIDATION_ERROR',
            message: BACKUP_IMPORT_TOO_LARGE,
            details: [],
          },
        });
      },
    },
    async (req) => restoreBackup(store, req.body),
  );
}
