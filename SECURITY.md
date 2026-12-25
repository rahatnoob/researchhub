# Security policy

## Reporting a vulnerability

Please **don't open a public issue** for a security problem. Report it privately on GitHub:

1. Open this repository's **Security** tab.
2. Click **Report a vulnerability** and fill in the form.

Only the maintainers can see the report. Please include the steps to reproduce it, what an
attacker could do, and the commit you tested. How the feature works:
[GitHub's guide to private vulnerability reporting](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability).

Test only on your own local copy, never on someone else's site or data.

## Supported versions

Fixes go into the latest code on `main`. Older commits and forks aren't patched.

## Not a vulnerability

The `@lab.test` demo accounts, their password and the demo admin's two-step key are public on
purpose. They are for local use only and must never exist on a real site.
