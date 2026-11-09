const { classificationConfig } = require('../config');

it.each(['0', '-1', 'Infinity', 'NaN', '1.5', '9007199254740992', ''])('rejects an invalid budget (%s)', value => {
  process.env.AI_MONTHLY_GLOBAL_TOKEN_LIMIT = value;
  expect(() => classificationConfig('firebase-owner')).toThrow('AI_CONFIGURATION');
});

it('rejects an unverified model and accidental raw tracing', () => {
  process.env.AI_MONTHLY_GLOBAL_TOKEN_LIMIT = '1000000';
  process.env.AI_CLASSIFICATION_MODEL = 'unverified-model';
  expect(() => classificationConfig('firebase-owner')).toThrow('AI_CONFIGURATION');
  delete process.env.AI_CLASSIFICATION_MODEL;
  process.env.LANGSMITH_TRACING = 'true';
  expect(() => classificationConfig('firebase-owner')).toThrow('AI_CONFIGURATION');
  process.env.LANGSMITH_TRACING = 'false';
});

export {};
