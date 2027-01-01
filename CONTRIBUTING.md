# Contributing

Thanks for helping. This page is how to propose a change to Kladodraw.

Everyone who takes part follows the [Code of Conduct](CODE_OF_CONDUCT.md).
Report a security problem privately, as described in the
[Security policy](SECURITY.md), and never in a public issue.

## Propose a change

1. Open an issue for anything larger than a fix, so the approach can be agreed
   first.
2. Branch from `main`.
3. Keep one change per pull request, such as one fix or one feature.
4. Add or update tests, and run the ones for what you changed.
5. Update the documentation in the same pull request, as described below.
6. Open the pull request, and say what you tested and on which system. Give it a
   release label, as described in [Versioning](#versioning).

The [developer guide](doc/developer-guide/README.md) explains how to build and test
the app, and how it works inside.

Never commit credentials, private drawings, or real names and hostnames. Use
placeholders such as `example.com`.

## License of contributions

Kladodraw is published under the [MIT License](LICENSE). By opening a pull
request you agree that your contribution is published under the same license, and
you confirm that you have the right to submit it. You keep your copyright. There
is no separate agreement to sign.

Name the source and the license of any code, font, icon, or image that is not
your own. Copyright lines and license texts already in the project stay as they
are.

## What to keep in mind

- Everything runs on the user's machine. A change that adds a server, tracking,
  or a script from another site will not be accepted.
- Linux, macOS, and Windows are all supported. Say so when a change behaves
  differently on one of them.
- A change to the `.kladodraw` format must still open older files.
- A change to saving or merging needs a test which shows that no work is lost.

## Versioning

Every merge to `main` is a release, unless its label is `release:none`. CI makes the
release. The git tag is the version, so do not write a release number in the code or
the docs.

Give your pull request one release label. It decides which number the merge raises.
The project uses [semantic versioning](https://semver.org).

| Label | Change | Example |
|---|---|---|
| `release:none` | Nothing that users install, such as documentation, tests, or CI | No release |
| `release:patch`, or no label | A fix | `1.2.3` to `1.2.4` |
| `release:minor` | A new feature, flag, or setting | `1.2.3` to `1.3.0` |
| `release:major` | A change that breaks something for users, such as a removed flag or a renamed setting | `1.2.3` to `2.0.0` |

Only maintainers can set a label. If you are not one, say in the pull request which
label fits. [CI and releases](doc/developer-guide/ci-and-releases.md) explains what
happens after the merge.

## Documentation

Pages for users explain how to install, run, and use the app. They have no source
file paths, class names, or internal code. Pages for contributors explain how the
app is built, tested, and released.

A feature and its documentation ship in the same pull request. Describe what works
today, and put a limit next to the feature it belongs to.

Every page follows these writing rules.

- Do not join two sentences with a semicolon.
- Use a colon only at the end of a line that introduces a list, a table, or a
  code block.
- Do not put extra context in parentheses. Give it its own sentence.
- Name a button or a menu by its label.

Run `scripts/check-docs.sh` after a change to the docs. Take pictures from made-up
drawings, and show no folder path, account, or start link in them.
