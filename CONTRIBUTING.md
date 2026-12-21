# Contributing to AppReviewQuest

Use Node.js 22 and npm 10. Follow the [local setup](README.md#local-development) with separate development credentials. Keep real reviews, personal data, deployment packages and environment files out of commits.

1. Create a branch for one change and describe the behavior you want to improve.
2. Add a regression test with synthetic fixtures. Mock outbound email, AI and store requests.
3. Run `npm run test:baseline` from the repository root and any additional tests for the code you changed.
4. Open a pull request with the change, test results and any new configuration. Use redacted screenshots for UI work.

Preserve account and app ownership checks. Keep paid AI calls opt-in. Report security issues privately using [SECURITY.md](SECURITY.md).
