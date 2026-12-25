# Contributing

Thanks for helping! For anything bigger than a small fix, please open an issue first.
Report security problems privately: see [SECURITY.md](SECURITY.md).

1. Fork the repository and make a branch.
2. Set the project up as described in the [README](README.md).
3. Make your change, and add a Playwright test in `tests/e2e/` for new behaviour.
4. Check that everything passes:
   ```bash
   npm run lint
   npm run build
   npm run test:e2e
   ```
5. Open a pull request that says what changed and why.

## Project rules

- Every page and server action checks permissions **on the server**, including ownership.
- Validate all form input with zod in the server action.
- After editing `src/db/schema.ts`, run `npm run db:generate` and commit the new migration. Keep `npm run db:setup` working.
- Write short comments that explain *why*, for a beginner reader.
- Never commit `.env` files, databases, real personal data or secrets.

By contributing, you agree that your work is released under the [MIT License](LICENSE).
