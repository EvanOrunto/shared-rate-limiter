import { loadPolicies, parsePolicies } from '../../src/config/policies';

const valid = { name: 'login', limit: 10, perSeconds: 60, burst: 5, mode: 'enforce', whenRedisIsDown: 'deny' };

describe('the policy file', () => {
  it('that ships with the service is valid', () => {
    expect(loadPolicies('policies.json').size).toBeGreaterThan(0);
  });
  it.each([
    ['nothing to do when Redis is down', { ...valid, whenRedisIsDown: undefined }, 'whenRedisIsDown'],
    ['a limit of zero', { ...valid, limit: 0 }, 'limit'],
    ['a misspelt field', { ...valid, burts: 3 }, 'burts'],
    ['a mode that does not exist', { ...valid, mode: 'maybe' }, 'mode'],
  ])('is refused with %s', (_, policy, field) => {
    expect(() => parsePolicies(JSON.stringify([policy]))).toThrow(field);
  });
  it('is refused with two policies of one name, or none', () => {
    expect(() => parsePolicies(JSON.stringify([valid, valid]))).toThrow('same name');
    expect(() => parsePolicies('[]')).toThrow();
  });
});
