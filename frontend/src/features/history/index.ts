export { default as History } from './History';

const loadAnalysisPageModule = () => import('./AnalysisPage');
const loadHistoryChartModule = () => import('./HistoryChart');

export function loadAnalysisPage() {
  return loadAnalysisPageModule();
}

export function preloadAnalysisChunks() {
  void loadAnalysisPageModule().catch(() => undefined);
  void loadHistoryChartModule().catch(() => undefined);
}
