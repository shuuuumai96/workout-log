export { HomeMenuBoard, RecordMenuBoardSheet } from './MenuBoard';

export const loadTemplateLibrary = () =>
  import('./TemplateLibrary').then((module) => ({
    default: module.TemplateLibrary,
  }));
