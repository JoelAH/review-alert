const { assertNode22 } = require('../../../../scripts/check-package.cjs');
it('rejects legacy runtimes, missing overrides, and an empty template', () => {
  expect(() => assertNode22({ Resources: {} })).toThrow('nodejs22.x');
  expect(() => assertNode22({ Resources: { Legacy: { Type: 'AWS::Lambda::Function', Properties: { Runtime: 'nodejs20.x' } } } })).toThrow('nodejs22.x');
  expect(assertNode22({ Resources: { Modern: { Type: 'AWS::Lambda::Function', Properties: { Runtime: 'nodejs22.x' } } } })).toBe(1);
});
export {};
