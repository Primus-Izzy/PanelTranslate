# Moved

This file used to hold untested "test results" and, dangerously, live API keys in plaintext.

The keys were removed on 4 August 2026 and MUST still be rotated (Google Cloud Console and DeepL account), because they sat here in plaintext for months.

That cleanup missed one copy: `mockups/02-options.html` still carried a
39-character `AIzaSyD-` Google key as the hardcoded `value` of a settings input.
It was redacted to a placeholder later the same day. Treat this as confirmation
that the Google key was exposed in more than one place and rotate it.

Current, real testing documentation lives in `TESTING_NOTES.md`. Automated proof: `npm test` and `npx playwright test`.
