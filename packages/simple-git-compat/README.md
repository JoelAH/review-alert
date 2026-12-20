# Private Git-tooling adapter

Serverless v3 calls `require('simple-git')()` when reading deployment metadata. Patched simple-git 4 exports a named `simpleGit` function. This private workspace bridges that export only; all commands and unsafe-operation checks come from upstream simple-git 4.3.0.

The local 4.3.1 version is an adapter version selected by the root override for the CLI's legacy dependency, not a claim that upstream published that version. It is never published to npm. The upstream dependency uses the `simple-git-maintained` npm alias to avoid resolving this workspace recursively. The tooling compatibility script checks the callable API against the real local Git repository without making remote requests.
