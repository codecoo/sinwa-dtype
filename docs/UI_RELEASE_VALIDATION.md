# 0.1.18 Preview validation

This work follows the recent Settings and Meetings roadmap. P3 records regression and release checks. The optional enhancements in P2 have separate platform and media checks.

The subsequent [release verification](RELEASE_VERIFICATION.md) records the native credential checks, annotated meeting benchmarks, and evidence from the Windows installer.

| Priority | Implemented in this checkout |
| --- | --- |
| P0 | System, Dark, and Light with a custom primary color. Text Models shows the selected model, key status, and independent connection and generation results. Provider HTTP responses distinguish rejected credentials, credits, access, missing resources, and rate limits. Session keys survive renderer reloads. The optional Remember on this device setting selects Windows Credential Manager or macOS Keychain through keyring. A late connection response cannot mark a newly selected model as ready. |
| P1 | Meetings supports dropping multiple media files and transcribing the queue sequentially. FFmpeg failures remain retryable by item. Valid batch results save to history when automatic history saving is enabled. Transcript and Notes have separate views and summary source links return to the original rows and timestamp. Files in the import queue last for the current window session; completed transcripts can be saved to history. Imported media can be kept explicitly when saving a meeting. |
| P2 | Microphone-only recording supports Pause and Resume when live captions are off. The elapsed display excludes pauses and the configured recording limit still applies to the wall-clock session. Live captions can float inside the app and display original, translated when available, or both. Notes support general, brief, action items, and a custom emphasis. Cloud text still requires consent. Meeting detection sleeps without enumerating Windows titles when disabled, and a disappearing confirmed meeting can remind a manual recording user to stop. |
| P3 | Python and Chromium regression suites, offline real-model smoke tests, and timing an editable multi-language transcript with 500 and 2,000 rows. |

Speaker assignment sums a speaker's overlapping turns and keeps transcript rows from shrinking when ASR timestamps overlap. Optional live captions keep speaker labels stable across adjacent windows and treat the expected speaker count as an upper bound within each window. Whole-recording diarization still accepts the exact expected count when supplied.

## Verification

- Python passed 76 tests covering speaker assignment and continuity, history compatibility, cache, provider errors, summary evidence, and a simulated OS credential store across separate app server instances.
- Chromium passed 27 E2E scenarios using real FFmpeg and fixtures for ASR and text models. They cover mixed-success imports, Retry, pause/resume with a downloadable and transcribable recording, in-app live captions, language switching, theme and accent, speaker rename, and SRT export. A separate layout pass covered four viewports in English, Thai, and Simplified Chinese.
- Paxa ran offline against one Thai clip, one English clip, and one Thai–English clip. It made 7 character edits across 212 characters after benchmark normalization (3.3% CER). The short set checks that recognition works in all three scenarios.
- The offline Mandarin HTTP smoke test ran FFmpeg, Whisper Small int8, and pyannote Community-1 on a 12-second WebM. It returned two timestamped speaker labels in 35.3 seconds. Repeating the identical request hit the transcript cache.
- In a one-run Chromium timing sample, editing 2,000 rows took about 2.71 seconds to open before off-screen layout deferral and 0.56 seconds afterward. Group rename was about 1.30 seconds and 0.78 seconds, respectively. The two 500-row runs varied and these observations are specific to Cloud load. They guide further profiling on target machines.

## Checks still needed for release

- Install and run on Windows x64 with WebView2 and Qt fallback, and on supported macOS architectures. Confirm real Credential Manager or Keychain storage across restart, microphone permissions, Teams and Meet audio, and 100%, 125%, and 150% Windows scaling.
- Validate exact installer notices and corresponding source for the FFmpeg and Qt/Chromium binaries against the artifacts chosen for distribution. Test live Ollama and online provider accounts against the permission, quota, and timeout cases. The Linux test suite simulates those responses.
- Exercise a real long meeting, low disk space and forced termination on target machines. Validate pause across system audio, live captions and screen capture before offering these combinations. System audio muting and an OS-wide captions window also require platform-specific tests.
- Validate Mandarin live recognition and mixed-language accuracy independently of the existing post-stop Mandarin mode. Calendar integration and automatic mail were outside the active Meetings workflow. Meeting email drafting was removed at the user's request.
