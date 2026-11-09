const fs = require('node:fs');
const path = require('node:path');

function assertNode22(template) {
  const functions = Object.entries(template.Resources || {}).filter(([, resource]) => resource.Type === 'AWS::Lambda::Function');
  if (!functions.length || functions.some(([, resource]) => resource.Properties?.Runtime !== 'nodejs22.x')) {
    throw new Error('Every packaged Lambda must explicitly use nodejs22.x');
  }
  return functions.length;
}

if (require.main === module) {
  const template = JSON.parse(fs.readFileSync(path.join(__dirname, '../.serverless/cloudformation-template-update-stack.json'), 'utf8'));
  console.log(`Verified Node.js 22 runtime for ${assertNode22(template)} packaged Lambda functions.`);
}
module.exports = { assertNode22 };
