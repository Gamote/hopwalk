# Security

Can you make hopwalk return an address that you made up, or call an address `STRONG` when it isn't? Please tell us in private, through [GitHub's security advisories](https://github.com/Gamote/hopwalk/security/advisories/new). Don't open a public issue.

Include the settings, the request, and what you got. Fixes go into the latest release.

These are not security problems in hopwalk:

- A proxy that passes on what visitors write, or a server that can be reached around its proxy. [Choose your setup](docs/guides/choose-your-setup.md) says what to check.
- A `WEAK` address that another customer of the same CDN can fake. [How it works](docs/how-it-works.md#weak-and-strong) explains why.
