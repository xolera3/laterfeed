// Keep commits fast; CI runs the canonical `yarn verify` check.
module.exports = {
  '*.{ts,svelte}': 'eslint --max-warnings 0 --no-warn-ignored',
};

