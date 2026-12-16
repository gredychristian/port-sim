import { describe, expect, it } from 'vitest';
import rules from '../src/data/rules.json';

// Smoke test so `npm test` has something to run. Real tests come with
// each system (docs/architecture.md section 13).
describe('scaffold', () => {
  it('loads game data JSON with a version field', () => {
    expect(rules.version).toEqual(expect.any(Number));
  });
});
