// Serverless v3's dashboard metadata reader uses the old callable CommonJS export.
// All operations and security checks still come from the patched upstream library.
const api = require('simple-git-maintained');
module.exports = Object.assign(api.simpleGit, api);
