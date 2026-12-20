import type { AppState } from './schemas.js';
import { TEXT_MAX_LENGTH } from './setFields.js';

const PROGRAM_NOTE_TITLE_KEY = 'program_note_title';
const PROGRAM_NOTE_BODY_KEY = 'program_note_body';

export type ProgramNote = {
  title: string;
  body: string;
};

/** 全体のトレーニング方針・スケジュールメモを設定マップから読み取る。 */
export function readProgramNote(settings: AppState['settings']): ProgramNote {
  const title = Object.hasOwn(settings, PROGRAM_NOTE_TITLE_KEY)
    ? (settings[PROGRAM_NOTE_TITLE_KEY] ?? '')
    : '';
  const body = Object.hasOwn(settings, PROGRAM_NOTE_BODY_KEY)
    ? (settings[PROGRAM_NOTE_BODY_KEY] ?? '')
    : '';

  return { title, body };
}

/** 全体のトレーニング方針・スケジュールメモを設定マップへ保存する。 */
export function writeProgramNote(
  settings: AppState['settings'],
  note: ProgramNote,
) {
  const title = note.title.trim().slice(0, TEXT_MAX_LENGTH);
  const body = note.body.slice(0, TEXT_MAX_LENGTH);

  if (title) {
    settings[PROGRAM_NOTE_TITLE_KEY] = title;
  } else {
    delete settings[PROGRAM_NOTE_TITLE_KEY];
  }

  if (body.trim()) {
    settings[PROGRAM_NOTE_BODY_KEY] = body;
  } else {
    delete settings[PROGRAM_NOTE_BODY_KEY];
  }
}
