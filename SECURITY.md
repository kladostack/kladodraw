# Security policy

## Report a vulnerability

Please do not open a public issue for a security problem. Report it privately in
one of these ways.

- **On GitHub.** Click
  [Report a vulnerability](https://github.com/kladostack/kladodraw/security/advisories/new).
  Only the maintainers can read it.
- **By email.** Write to security@kladostack.com.

Say what the problem is, which version and operating system you use, how to
reproduce it, and what an attacker could do with it.

Do not send Google tokens, the start link of a running session, or private
drawings. A small sample drawing is enough.

## What happens next

You get an answer within five working days. If the problem is confirmed, the fix
is released first and an advisory is published with it. The advisory credits you,
unless you prefer not to be named.

## Supported versions

Security fixes go into the latest release only. To get them, upgrade to it.

## What matters most

Kladodraw runs on your own machine and has no server. These problems are
especially important to us.

- Another website or program reaches your drawings through the local address.
- The app reads or writes files outside the folder you chose.
- A Google token is exposed.
- An opened drawing runs code.
