# Build and test

You need Go 1.26 or newer and Node.js 24 or newer.

## Build and run

```sh
cd web
npm ci
npm run build
cd ..
go build -o bin/kladodraw .
bin/kladodraw
```

The page is built first, because the program contains it. This build has no Google
Drive.

### With Google Drive

Google Drive needs your own Google OAuth client.

1. Create a project in the Google Cloud console, and turn on the Google Drive API.
2. Create an OAuth client of the type **Desktop app**, and add yourself as a test user.
3. Save the JSON file of the client outside this repository, as
   `~/.config/kladodraw-build/google-client.json`.
4. Build the page, and then run `scripts/build.sh`.

Never commit the JSON file.

## Work on the page

Run the app and the dev server side by side:

```sh
bin/kladodraw --no-browser --port 8099
```

```sh
cd web
npm run dev
```

Open the link that the app printed, with the port of the dev server in place of 8099.
Changes show at once. Check your change in a production build too, because the dev
server behaves differently in some cases.

## Tests

Run the ones for what you changed. Commands that start with `npm` or `npx` run in the
`web` folder.

| What | Command |
|---|---|
| Go code | `go vet ./... && go test ./...` |
| Types of the page | `npm run typecheck` |
| Page | `npm run test:app` |
| Drawing engine | `npm run test:engine` |
| The whole app in a browser | `npm run test:e2e`, after `npx playwright install --only-shell chromium` once |
| Install script | `scripts/test-install.sh` |
| Image and container examples | `scripts/test-image.sh`, after the page is built. Needs Docker or Podman |
| Rules for the next version | `scripts/test-release-version.sh` |
| Release build, without publishing | `scripts/test-release.sh`, after the page is built. Needs GoReleaser |
| Documentation | `scripts/check-docs.sh`. Uses ShellCheck for the examples |
| Names and license notices | `scripts/check-names.sh` and `scripts/check-notices.sh` |

The tests use temporary folders and a stand-in for Google Drive. They never need a
real account. Every pull request runs all of them except the release build.

After you change a dependency, run `npm run notices` to update
`THIRD_PARTY_NOTICES.md`.
