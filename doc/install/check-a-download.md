# Check a download

Every release has a file with checksums, and the workflow that builds a release signs
it. You can check that a file or an image was built by this project and was not changed
since.

| Check | It shows | What you need |
|---|---|---|
| Checksum | The file arrived complete and unchanged | Nothing else. [Direct download](direct-download.md) has the commands |
| Build record | The file or image was built by this project on GitHub | The [GitHub CLI](https://cli.github.com) and a GitHub account |
| Signature | The same, without an account | [Cosign](https://docs.sigstore.dev/cosign/system_config/installation/) 3 |

The [install script](install-script.md) checks the checksum by itself.

## The build record

Log in with `gh auth login` first. Use the name of the file that you downloaded:

```sh
gh attestation verify kladodraw_linux_amd64.tar.gz --repo kladostack/kladodraw
```

For the image, use this command:

```sh
gh attestation verify oci://ghcr.io/kladostack/kladodraw:latest --repo kladostack/kladodraw
```

The command ends with an error when something is wrong.

## The signature

For a file, download `checksums.txt` and `checksums.txt.sigstore.json` from the same
release into the same folder. First check the signature of the checksums:

```sh
cosign verify-blob checksums.txt \
  --bundle checksums.txt.sigstore.json \
  --certificate-identity https://github.com/kladostack/kladodraw/.github/workflows/release.yml@refs/heads/main \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

Then compare the file with its checksum, as described in
[Direct download](direct-download.md).

For the image, use this command:

```sh
cosign verify ghcr.io/kladostack/kladodraw:latest \
  --certificate-identity https://github.com/kladostack/kladodraw/.github/workflows/release.yml@refs/heads/main \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

To check another version of the image, write `<version>` in place of `latest`.
