export function createLocalSearchForm(field: HTMLLabelElement, signal: AbortSignal): HTMLFormElement {
  const form = document.createElement('form');
  form.className = 'ytwl-search-form';
  // Chromium skips single-field forms with a search action when classifying Autofill fields.
  form.action = '/search';
  form.autocomplete = 'off';
  form.addEventListener('submit', event => event.preventDefault(), { signal });
  form.append(field);
  return form;
}
