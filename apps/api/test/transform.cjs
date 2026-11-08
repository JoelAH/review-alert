// Reuse the API's existing compiler. Tests declare mocks before requiring subjects;
// esbuild does not hoist jest.mock like Babel does. Type checking remains separate.
const { transformSync } = require('esbuild');

module.exports = {
  process(source, filename) {
    return transformSync(source, {
      loader: 'ts', format: 'cjs', target: 'node22',
      sourcefile: filename, sourcemap: 'inline',
    });
  },
};
