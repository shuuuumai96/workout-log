export { default as History } from './History';

export const preloadAnalysisChunks = () => {
  void import('./AnalysisPanel');
  void import('./HistoryChart');
};
