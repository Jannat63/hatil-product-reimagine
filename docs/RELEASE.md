# Releasing

## Direct download (GitHub Releases)
1. Set the version in `package.json`, commit, then push a tag such as `v1.0.0`.
2. The Release workflow builds the installer and portable app and attaches them, with `latest.yml`, to a GitHub release.
3. Installed copies find `latest.yml` and offer the update. The portable copy does not update itself.

Without code signing, Windows may show "Windows protected your PC" on first run. Options: ship through the Microsoft Store (below), or, if the project is open source, apply to the SignPath Foundation for free signing.

## Microsoft Store
Microsoft signs Store packages, so users see no warning, and the Store handles updates.
1. Register as a developer in Partner Center and reserve the app name. Check the current registration terms there.
2. In Partner Center, open the product identity page and copy the three values it shows (package name, publisher ID, publisher display name).
3. Add an `appx:` section to `electron-builder.yml` with those values as `identityName`, `publisher` and `publisherDisplayName`.
4. Build with `npx electron-builder --win appx` and upload the `.appx` or `.msix` file.
5. Fill in the listing. Link `PRIVACY.md` as the privacy policy.
Test the Store build on a clean Windows PC: the app's data folder may sit in a different place than the direct-download version.

## Before the first public release
- Choose and add a LICENSE file.
- Get HATIL's written agreement that this project may be released, because it began as a HATIL tool.
- Rename the repository and the `publish:` section of `electron-builder.yml` if the name changes.
- Test install, update and uninstall on a clean Windows PC.
