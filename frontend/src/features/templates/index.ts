export const loadTemplateLibrary = () =>
  import('./TemplateLibrary').then((module) => ({
    default: module.TemplateLibrary,
  }));
