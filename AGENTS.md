# Agents

Read [HACKING.md](HACKING.md) before making changes. It covers style
conventions, setup, testing and releasing.

## Pull requests, issues and commits

- Require substantial human input before opening a pull request. A human must
  have directed the design and reviewed and understood the code and its impact.
  For changes developed without substantial human input, open an issue
  describing the problem and preferred solution instead of a pull request, and
  leave implementation to the maintainers.
- No user facing text strings or comment strings should be written by an AI
  agent, as they rarely make for intuitive prose. Leave them empty and tell the
  user to fill them in themselves.
- Describe the human review. In pull requests and issues, state human or agent
  involvement.
- Never include a `Co-authored-by` trailer for an AI agent in commits.
