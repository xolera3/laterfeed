// Keep commits fast; run the canonical `yarn verify` check locally as needed.
module.exports = {
  '*.{ts,svelte}': 'eslint --max-warnings 0 --no-warn-ignored',
};

