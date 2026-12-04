# Seed Bible for iOS and Android

This folder wraps the Seed Bible web app in [Capacitor](https://capacitorjs.com/), which packages a web app as a native iOS or Android app. The native app is a full-screen web view that loads the Seed Bible from files bundled inside the app.

- `capacitor.config.ts` — the app's id, name, and Capacitor settings.
- `android/` — the Android Studio project.
- `ios/` — the Xcode project (Swift Package Manager, no CocoaPods).

## How it differs from the website

The website is rendered on a server for every request (see `server/index.ts`). The apps have no server: they ship one static copy of the page, built by `pnpm build:native` (`vite build --mode native`) into `standalone/dist/native/`. That build:

- **Fills in the page at build time.** The server normally fills placeholders in `index.html` (theme, config, pre-loaded data). `script/lib/nativeShell.ts` fills them with a fresh install's defaults instead, and the build fails if a new placeholder is ever added to `index.html` without a value there.
- **Renders on the device.** With no server-rendered markup to reuse, the app renders from scratch on start, the same path the website takes when it can't trust the server's HTML.
- **Skips the service worker.** The files are already on the device, and iOS can't run one from the app's local address anyway.
- **Serves everything from the app.** Assets are never loaded from the CDN, so the app shell opens offline. Bible text, accounts, and search still come from the same online services the website uses.

Updates to the web app only reach app users when a new app version is released to the stores.

## What you need

- The repo set up as usual (`pnpm install` at the root).
- **Android:** Android Studio, with the Android SDK and JDK 21.
- **iOS:** a Mac with Xcode.

See Capacitor's [environment setup](https://capacitorjs.com/docs/getting-started/environment-setup) for the exact versions Capacitor 8 needs.

## Building and running

Run these from the `mobile/` folder.

Build the web app and copy it into both native projects (run this after every web change):

```bash
pnpm sync
```

Open a native project in its IDE, to run on a simulator or device, or to make a release build:

```bash
pnpm open:android
```

```bash
pnpm open:ios
```

Or build and launch on a connected device or emulator straight from the terminal:

```bash
pnpm run:android
```

```bash
pnpm run:ios
```

## Builds in CI

`.github/workflows/native.yml` builds both apps. The full list of secrets is at the top of that file.

**Pull requests that touch the apps** get check builds, which need no secrets:

- Android: a debug APK that installs on any phone with "install unknown apps" allowed.
- iOS: a Simulator build (`SeedBible-simulator.zip`). Unzip it and drag `App.app` onto a running Simulator. It can't go on a real iPhone, because that needs signing.

**Every push to `develop`** goes to testers on both platforms:

- Android: published to **Google Play's Internal testing** track, so testers get it as an ordinary Play Store update. See [Publishing develop to Internal testing](#publishing-develop-to-internal-testing) for the one-time setup.
- iOS: uploaded to **App Store Connect**, where it shows up in **TestFlight** once Apple has processed it. See [Publishing develop to TestFlight](#publishing-develop-to-testflight).

The run also keeps the signed builds (App Bundle, APK and `.ipa`) as artifacts. The signed APK from the artifacts is signed with the upload key, and copies from Google Play with Google's key, so one can't update the other: switching between them means uninstalling first.

**Every push to `main`, or a manual run with "release" ticked** (Actions → Native Apps → Run workflow) gets the same signed store builds, but **only as artifacts of the run: nothing is sent to Google Play or App Store Connect**. Releasing to the stores is a team decision, so it stays a manual step: download the artifact and upload it, or promote a build that's already in testing.

- Android: an App Bundle (`.aab`) for Google Play, plus a signed APK.
- iOS: an `.ipa` for App Store Connect.

Each platform needs its signing secrets for signed builds:

- **Android:** `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`.
- **iOS:** `IOS_DISTRIBUTION_CERTIFICATE_BASE64`, `IOS_DISTRIBUTION_CERTIFICATE_PASSWORD`, `IOS_PROVISIONING_PROFILE_BASE64`. The profile must be an App Store profile for `org.seedbible.app` with Associated Domains turned on.

Until a platform's secrets are set, its signed builds come out as check builds instead, with a warning. The run still passes.

**Version numbers:** the version people see is `packages/seed-bible/package.json`'s version. The build number is the workflow's run number. Both stores refuse an upload whose build number isn't higher than the last one. If the run number ever starts over (for example, the workflow file is renamed), set the `NATIVE_BUILD_NUMBER_OFFSET` repository variable to push the numbers back up. Renaming the workflow file also stops the Google Play upload until Google's sign-in rule is updated; see [Publishing develop to Internal testing](#publishing-develop-to-internal-testing).

**iOS signing detail:** a signed run doesn't pass the signing settings to `xcodebuild` directly. Settings given that way reach Capacitor's Swift packages too, and those fail the build when handed a provisioning profile. Instead, `scripts/configureIosRelease.mjs` switches only the App target's Release settings to manual signing, inside the CI checkout.

### Publishing develop to Internal testing

After each push to `develop`, the workflow uploads the App Bundle to the Internal testing track, with the commit's first line as the release notes. One-time setup:

1. **Create the app in the Play Console** (package `org.seedbible.app`), and **upload the first App Bundle by hand**: Google's API can't upload to an app that has never had a build. Take the `.aab` from any signed run's artifacts. This is also when you accept Play App Signing.
2. **Make a service account for CI.** It lives in the Google Cloud project **Seed Bible App Publishing** (`seed-bible-app-publishing`) and is named `github-actions-play-publisher`. It has no roles in Google Cloud; everything it can do comes from the Play Console invite in the next step. To make it again, in Cloud Shell:

   ```sh
   gcloud iam service-accounts create github-actions-play-publisher \
     --project seed-bible-app-publishing \
     --display-name "GitHub Actions Play Publisher" \
     --description "Uploads Android builds from the seed-bible repo's Native Apps workflow to Google Play Internal testing."
   ```

3. **Let it publish:** in the Play Console, go to Users and permissions → Invite new users, and enter the service account's email address. Under App permissions, give it the Seed Bible app with the **Release apps to testing tracks** permission. Leave that permission off Account permissions, where it would cover every app in the developer account.
4. **Let the workflow sign in as it.** There is no key file: the organization blocks service account keys, and the workflow doesn't need one. Instead, Google trusts the GitHub repo directly (Workload Identity Federation). The workflow's **Publish to Google Play** job shows Google a token from GitHub saying which repo, workflow file and branch it is. In return it gets a short-lived credential for the service account, which only works while that job runs. Google only accepts `native.yml` running on `develop` in this repo, so pull requests and the repo's other workflows can't publish. The repo is checked by its permanent ID (`gh api repos/HelloAOLab/seed-bible --jq .id`), so another repo that later takes the same name wouldn't pass. Set it up once in Cloud Shell:

   ```sh
   PROJECT_ID=seed-bible-app-publishing
   PROJECT_NUMBER=$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')
   SERVICE_ACCOUNT="github-actions-play-publisher@$PROJECT_ID.iam.gserviceaccount.com"
   REPO_ID=1024336678

   gcloud services enable androidpublisher.googleapis.com iamcredentials.googleapis.com sts.googleapis.com --project "$PROJECT_ID"

   gcloud iam workload-identity-pools create github \
     --project "$PROJECT_ID" --location global --display-name "GitHub Actions"

   gcloud iam workload-identity-pools providers create-oidc seed-bible \
     --project "$PROJECT_ID" --location global --workload-identity-pool github \
     --display-name "seed-bible repo" \
     --issuer-uri "https://token.actions.githubusercontent.com" \
     --attribute-mapping "google.subject=assertion.sub,attribute.repository_id=assertion.repository_id,attribute.workflow_ref=assertion.workflow_ref" \
     --attribute-condition "assertion.repository_id == '$REPO_ID' && assertion.workflow_ref == 'HelloAOLab/seed-bible/.github/workflows/native.yml@refs/heads/develop'"

   gcloud iam service-accounts add-iam-policy-binding "$SERVICE_ACCOUNT" \
     --project "$PROJECT_ID" --role roles/iam.workloadIdentityUser \
     --member "principalSet://iam.googleapis.com/projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/github/attribute.repository_id/$REPO_ID"

   echo "projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/github/providers/seed-bible"
   ```

   The rule names the workflow file and the repo, so **renaming `native.yml` or the repo stops the upload** until it's updated with `gcloud iam workload-identity-pools providers update-oidc seed-bible` and the same `--attribute-condition`. To publish from `main` later, change its `workflow_ref` check the same way to `assertion.workflow_ref in ['…native.yml@refs/heads/develop', '…native.yml@refs/heads/main']`, with the full names.

   **Keep the `github` pool for Play publishing only.** The service account trusts every login setup ("provider") in the pool that carries this repo's ID, and the `native.yml`-on-`develop` rule lives on the `seed-bible` provider alone. A second provider added here with a looser rule would let other workflows, including ones that run on pull requests, publish to Play. Give any other GitHub-to-Google sign-in a pool of its own.

   Then add two GitHub **repository variables** (Settings → Secrets and variables → Actions → Variables; they aren't secret): `GOOGLE_PLAY_WORKLOAD_IDENTITY_PROVIDER`, set to the line the last command prints, and `GOOGLE_PLAY_SERVICE_ACCOUNT`, set to the service account's email.

5. **Add testers:** in the Play Console, go to Testing → Internal testing → Testers. Add their Google accounts, and send them the opt-in link shown there.

Until the app has been published once, on any track, Google only accepts uploads saved as drafts. Until then, set the repository variable `PLAY_INTERNAL_STATUS` to `draft`, and roll each build out by hand in the Play Console. Once it's published, delete the variable, and every `develop` push reaches testers automatically.

Without the two variables, `develop` runs still build and sign, and show a warning that nothing was uploaded.

**Re-running a run** that already uploaded fails at the Play step, because Google never accepts the same build number twice. Push a new commit instead, or start a fresh run with Actions → Native Apps → Run workflow on `develop`.

If only the **Publish to Google Play** job failed, before anything reached Play (for example "The caller does not have permission" while Google is still taking in a newly invited service account, which can take up to a day), use **Re-run failed jobs** instead. It retries just that job with the App Bundle the run already built, and keeps the same build number, so it doesn't use up a new one.

### Publishing develop to TestFlight

After each push to `develop`, the iOS job archives a signed App Store build and uploads the `.ipa` to App Store Connect with `altool`. Apple then processes it (usually 5–30 minutes), and it appears in TestFlight. Uploading to TestFlight never publishes to the App Store: that takes submitting a build for App Review in App Store Connect, which stays manual.

It needs the iOS signing secrets above, plus an App Store Connect API key (a **Team** key, from Users and Access → Integrations → App Store Connect API, with the App Manager role):

- `APP_STORE_CONNECT_API_KEY_ID`: the key's Key ID.
- `APP_STORE_CONNECT_API_ISSUER_ID`: the Issuer ID shown above the list of keys.
- `APP_STORE_CONNECT_API_KEY`: the contents of the downloaded `.p8` file, pasted as they are.

Without the key, `develop` runs still build and sign the `.ipa`, and show a warning that nothing was uploaded.

**Who gets the builds:** in App Store Connect, go to the app's TestFlight tab. **Internal testers** (people on the App Store Connect team, up to 100) get every processed build automatically if their group has automatic distribution turned on. **External testers** (anyone with an email address or public link) only get builds that are added to their group, and the first build of each version goes through a short beta review by Apple.

**Export compliance:** Apple asks whether each build uses encryption. The app answers in `ios/App/App/Info.plist`: `ITSAppUsesNonExemptEncryption` is `false`, because the app only uses the encryption built into iOS (HTTPS), the same answer given in App Store Connect for the first builds. Without that line, every new build would wait at "Missing Compliance" in TestFlight until someone answered by hand. If the app ever adds its own encryption, revisit the answer before the next upload.

**Re-running** the iOS job rebuilds and uploads with the same build number. That works if the earlier upload never reached Apple, but if Apple already accepted that build number, the upload is refused as a duplicate. Push a new commit or start a fresh run instead.

### Telling testers about newer builds

The `develop` builds check for a newer test build each time the app opens or comes back to the front. When there is one, they show a card with **Open Google Play** or **Open TestFlight**, and **Not now**. "Not now" hides it until an even newer build comes out. Store releases (`main`) never check: the web bundle's `VITE_NATIVE_TEST_BUILD` is only set for `develop` builds, and without it the code isn't in the app at all.

The two platforms find out differently, because only Google offers a way to ask:

- **Android** asks Google Play directly (Google's in-app updates API, through `@capawesome/capacitor-app-update`), so it only offers builds Play really has for that tester. It needs no setup. It only works in the app installed from Play: a sideloaded APK from the run's artifacts never offers anything. Play's own answer can lag a little behind a rollout; opening the Play Store app refreshes it.
- **iOS** can't ask TestFlight, so CI tells it. After the upload, the **Announce TestFlight build** job (on a Linux runner) polls App Store Connect until testers can actually install the build, usually 5–30 minutes. It then writes the build number to `native/testflight.json` in the website's S3 bucket, which the website serves at `https://seedbible.org/native/testflight.json`. The app compares that with its own build number. The script is `scripts/waitForTestFlightBuild.mjs`; it waits for the build to be **In Testing** for internal or external testers, so the internal group needs automatic distribution turned on (see "Who gets the builds" above). If a newer push cancels a run while it waits, that run's build isn't announced, but the newer one is once it's ready.

The iOS job needs an AWS role it can sign in as, the same way `cd.yml` signs in (GitHub's OIDC login, already set up in the AWS account). Give it its own role that can only read and write that one file. With `<ACCOUNT_ID>` and `<BUCKET>` (the `DEPLOY_BUCKET` secret) filled in:

1. Create the role `seed-bible-native-feed` with this trust policy, which only lets this repo's `develop` branch use it:

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Effect": "Allow",
         "Principal": {
           "Federated": "arn:aws:iam::<ACCOUNT_ID>:oidc-provider/token.actions.githubusercontent.com"
         },
         "Action": "sts:AssumeRoleWithWebIdentity",
         "Condition": {
           "StringEquals": {
             "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
             "token.actions.githubusercontent.com:sub": "repo:HelloAOLab/seed-bible:ref:refs/heads/develop"
           }
         }
       }
     ]
   }
   ```

2. Give it this permissions policy. It reads the file first so that a slower, older run never replaces a newer build's entry. If the bucket encrypts with a customer-managed KMS key, the role also needs `kms:Decrypt` and `kms:GenerateDataKey` on that key.

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Effect": "Allow",
         "Action": ["s3:GetObject", "s3:PutObject"],
         "Resource": "arn:aws:s3:::<BUCKET>/native/testflight.json"
       }
     ]
   }
   ```

3. Add the role's ARN as the GitHub secret `AWS_NATIVE_FEED_ROLE_ARN`. The job also uses the `DEPLOY_BUCKET` secret and `AWS_REGION` variable that `cd.yml` already has.

Until the secret is set, `develop` runs show a warning that the build wasn't announced, and iOS test builds never offer an update. After the first announced build, `https://seedbible.org/native/testflight.json` should show its build number.

## Links

### Links shared from the app

Inside the app the page's own address is `https://localhost` (Android) or `capacitor://localhost` (iOS), which only exists on that phone. So every link the app hands to someone else — sharing a passage or translation, session invites and their QR codes, playlists, reading plans, customizations, and verse links saved in notes — is rewritten to `https://seedbible.org` with the same path and query. The app build sets `publicOrigin` in the page config, and `toShareableUrl` in `packages/seed-bible/seed-bible/app/publicLinks.ts` does the rewrite. On the website nothing changes.

### Opening seedbible.org links in the app

Tapping a `https://seedbible.org/...` link on a phone with the app installed opens that page in the app instead of the browser, once the setup below is done. `standalone/native.ts` (only in the app build) handles three cases:

- **The app wasn't running:** it starts on the linked page.
- **The app was running:** it reloads at the linked page, so things only read at startup (a session to join, a customization) take effect.
- **A seedbible.org link tapped inside the app** (for example a link in a note written on the website): it stays in the app. A passage link (no query, or only `?verse=`) opens in place, like any in-app link. Anything else, such as a session invite, reloads the app at it, as above.

The reload works because `NavigationManager` lets reloads through. It handles every other same-site address change in place, which would otherwise skip what a link carries.

Each platform only lets an app claim a website's links after checking a file on that website that names the app:

1. **iOS (Universal Links).** The app requests `applinks:seedbible.org` in `ios/App/App/App.entitlements`. Turn on the Associated Domains capability for `org.seedbible.app` in the Apple Developer account, and set `APPLE_TEAM_ID` on the website server, which then serves `/.well-known/apple-app-site-association`.
2. **Android (App Links).** `android/app/src/main/AndroidManifest.xml` claims `https://seedbible.org` with `autoVerify`. Set `ANDROID_CERT_FINGERPRINTS` on the website server to the SHA-256 fingerprint of the key the store build is signed with (with Play App Signing, Google's key, under Setup → App signing in the Play Console; add the upload or debug key too to test local builds). The server then serves `/.well-known/assetlinks.json`.

Both variables are described in `server/README.md`. Until they're set, links keep opening in the browser; nothing breaks.

To check it works:

- iOS: on a device with the app installed, long-press a seedbible.org link in Notes or Messages; "Open in Seed Bible" should be offered.
- Android: run `adb shell pm get-app-links org.seedbible.app`. `seedbible.org` should show `verified`.

Two limits:

- Only `seedbible.org` is claimed, not `www.seedbible.org` or other subdomains.
- Branch deployments (`/b/...`) stay in the browser on iOS. Android can't exclude a path, so there they open in the app, which shows its not-found page.

## App icons and splash screens

Both apps' icons and splash screens are generated from the icon's shape in `packages/seed-bible/seed-bible/components/seedBibleIconShape.ts`, which the web app's icon uses too. After changing the icon or its intro animation, regenerate both from `mobile/`:

```bash
pnpm assets
```

To regenerate one platform only, run `pnpm assets:android` or `pnpm assets:ios`.

### Android

`pnpm assets:android` runs `scripts/generateAndroidAssets.ts`, which writes:

- **Launcher icon** (`drawable/ic_launcher_foreground.xml`): the dark Seed Bible mark on white, as an adaptive icon (Android 8+). The same shape is the themed icon that Android 13+ tints to match the wallpaper.
- **Older launcher icons** (`mipmap-*/ic_launcher*.png`): PNGs for Android 7, which has no adaptive icons.
- **Play Store icon** (`assets/play-store-icon.png`): the 512 × 512 icon Google Play asks for. Upload it in the Play Console.
- **Splash icon** (`drawable/splash_icon_animated.xml`):
  - On Android 12+, it plays the same intro as the web app's Books button: a seed appears, the trunk grows from it, and the pages open out from the trunk.
  - Android 7–11 show the finished icon, without the animation.
  - The background and icon colors follow the phone's light or dark mode (`sb_background` and `sb_icon` in `values/colors.xml` and `values-night/colors.xml`).

`MainActivity` keeps the splash screen up for the animation's full second. Without that, Android removes it as soon as the app draws its first frame, often mid-animation.

The animation copies the web intro's timings from `components/icons.css`; if those change, update them at the top of the generator too. One difference: on the web each page bends as it opens, but Android's vector format can't skew, so the pages there open with a slight overshoot instead.

### iOS

`pnpm assets:ios` runs `scripts/generateIosAssets.ts`, which writes into `ios/App/App/Assets.xcassets/`:

- **App icon** (`AppIcon.appiconset`): the dark mark on white, plus the dark and tinted versions iOS 18+ uses when the home screen is set to those styles. The main icon has no transparency, which the App Store requires.
- **Launch screen icon** (`LaunchIcon.imageset`): the finished icon, dark on light and light on dark.
- **Launch screen background** (`LaunchBackground.colorset`): the app's light or dark background, the same colors as Android's.

`Base.lproj/LaunchScreen.storyboard` shows that background with the icon centered, the same size as on Android.

Differences from Android:

- **No animation.** iOS launch screens are a still image by design, so they show the icon as Android's animation ends.
- **Updating on a test device.** iOS caches launch screens. If a change doesn't show up, delete the app and install it again.

## Before the first store release

These are left as placeholders on purpose; each needs a decision or an account.

- **App id.** `org.seedbible.app` is set in `capacitor.config.ts`, `android/app/build.gradle`, and the Xcode project. The stores never let an app change its id after it is first published, so confirm it first.
- **Store icons.** Upload `assets/play-store-icon.png` in the Play Console. App Store Connect takes the icon from the build itself.
- **Version numbers.** CI sets them (see [Builds in CI](#builds-in-ci)). Local builds default to 1.0 (build 1).
- **Link verification.** Set `APPLE_TEAM_ID` and `ANDROID_CERT_FINGERPRINTS` on the website server (see [Links](#links)).
- **Signing.** Add the signing secrets listed in [Builds in CI](#builds-in-ci). To sign a local build instead, select your Apple Developer team in Xcode, or set the `ANDROID_KEYSTORE_*` variables before running Gradle. Never commit the keystore or certificate.

## Known gaps

- **Cross-origin requests.** In the apps, the page's address is `https://localhost` on Android and `capacitor://localhost` on iOS, not `seedbible.org`. Any Seed Bible service that only accepts requests from the website's own address (the Bible API, sign-in and records, search, images) has to accept those two addresses too. This has not yet been checked against the live services.
- **Status bar.** The page sits between the status bar and the bottom system bar rather than behind them, because the reader's layout doesn't yet account for those areas everywhere (`ios.contentInset` and `SystemBars.insetsHandling` in `capacitor.config.ts`). The strips around the bars follow the system's light or dark mode, not a custom theme picked in Seed Bible.

## Generated files

Some files are rewritten by `pnpm sync` and shouldn't be edited by hand: `android/capacitor.settings.gradle`, `android/app/capacitor.build.gradle`, and `ios/App/CapApp-SPM/Package.swift`. They point at Capacitor's packages inside `node_modules/.pnpm/`, whose folder names include version numbers, so run `pnpm sync` again after updating any `@capacitor/*` package and commit the result.
