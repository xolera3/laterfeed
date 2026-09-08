/**
 * Runs contract checks and tests on staged files before commit.
 * - eslint and vitest run only on staged files for fast feedback.
 * - *.ts triggers canonical `yarn typecheck` (tsc --noEmit, ~3.5s).
 * - *.svelte triggers `yarn check:svelte` (svelte-check, ~6.5s).
 */
module.exports = {
  '*.ts': [
    'eslint --max-warnings 0 --no-warn-ignored',
    'vitest related --run --passWithNoTests',
    () => 'yarn typecheck',
  ],
  '*.svelte': [
    'eslint --max-warnings 0 --no-warn-ignored',
    'vitest related --run --passWithNoTests',
    () => 'yarn check:svelte',
  ],
};

