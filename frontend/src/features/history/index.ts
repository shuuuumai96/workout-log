export { default as History } from './History';

const loadAnalysisPageModule = () => import('./AnalysisPage');

export function loadAnalysisPage() {
  return loadAnalysisPageModule();
}

export function preloadAnalysisChunks() {
  void loadAnalysisPageModule().catch(() => undefined);
}
