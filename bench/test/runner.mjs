// The repository's default Vitest glob also includes these standalone Node tests.
export const { test } = process.env.VITEST ? await import('vitest') : await import('node:test');
