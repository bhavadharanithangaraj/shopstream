import { canTransition, statusesThatCanBecome } from '../src/stateMachine';

describe('order state machine', () => {
  it.each([
    ['PENDING', 'CONFIRMED', true],
    ['PENDING', 'REJECTED', true],
    ['PENDING', 'CANCELLED', true],
    ['CONFIRMED', 'SHIPPED', true],
    ['CONFIRMED', 'CANCELLED', true],
    ['SHIPPED', 'DELIVERED', true],
    ['SHIPPED', 'CANCELLED', false],
    ['PENDING', 'SHIPPED', false],
    ['DELIVERED', 'SHIPPED', false],
    ['REJECTED', 'CONFIRMED', false],
    ['CANCELLED', 'CONFIRMED', false],
  ] as const)('%s → %s allowed: %s', (from, to, allowed) => {
    expect(canTransition(from, to)).toBe(allowed);
  });

  it('knows which statuses can be cancelled', () => {
    expect(statusesThatCanBecome('CANCELLED')).toEqual(['PENDING', 'CONFIRMED']);
  });
});
