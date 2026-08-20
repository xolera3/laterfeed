/** Runs project-wide contract checks from pre-commit without appending filenames to tsc. */

module.exports = {
  '*.{ts,tsx}': () => ['yarn typecheck', 'yarn lint', 'yarn knip', 'yarn test'],
};

