# Desktop preview releases

1. Update the app version, Windows installer metadata, macOS Info.plist, README, platform guides, website and release notes. Reuse the version-free demo assets when their content still applies.
2. Run `python scripts/check_release_docs.py --tag vVERSION-preview.1` and push the checked source to `release/vVERSION-preview.1`. Use a fresh preview tag for each new release commit.
3. The **Publish desktop preview** workflow creates Windows and macOS online ZIPs, checks the Windows package on x64 and tests the macOS installer on Intel and Apple Silicon. After both pass it publishes both ZIPs with SHA-256 and updates GitHub Pages from the same source commit. Check the public downloads and website after deployment.
4. Keep manual live-call checks and installer-upgrade testing separate from the automated smoke tests. The Windows archive is an online installer. Publishing the offline binary bundle requires its separate redistribution and advisory checks.
