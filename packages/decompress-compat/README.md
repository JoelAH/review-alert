# Private archive-extraction adapter

This workspace replaces the abandoned `decompress@4.2.1` used by Serverless v3's local tooling. It is not published to npm. The local `4.2.2` version is an adapter version, not an upstream release claim. npm's workspace resolution satisfies the CLI's `^4.2.1` range with this local workspace.

All extraction is delegated to the maintained `@xhmikosr/decompress@11.1.4`. The wrapper preserves the Promise API, Buffer/file inputs, output paths and options while bridging the CLI's CommonJS call to ESM. It introduces no hosted service or SaaS runtime behavior. Run the tooling compatibility check documented in `docs/HIGH_SECURITY_REMEDIATION.md` after changing this adapter or its extraction dependency.
