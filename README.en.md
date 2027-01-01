# DSH User Preferences

[中文](README.md) · MIT · DeepSeek Harness Web

Choose new-chat defaults per workspace and share Markdown prompt sections across agent presets.

## Built-in work guidelines

Since 4.0.6, the plugin includes five optional Chinese sections covering language and tasks, authorization, file management, persistent projects, and progress and delivery. The template follows the actual workspace and storage environment. Injection is off by default. Saved documents take precedence; installations without a saved document will see the updated template.

## Install

In **Plugins → Add plugin**, enter `https://github.com/BearOnSofa/dsh-user-preferences` or use the absolute host path to the [release tarball](https://github.com/BearOnSofa/dsh-user-preferences/releases/latest/download/dsh-user-preferences.tgz). Restart if prompted. Open **Settings → User preferences**. The interface is primarily in Chinese. Developed for DSH Web 0.3.0-rc.5; other versions are unverified. Do not enable alongside the local edition. Settings are independent.

## Usage and scope

- The first card expansion on each visit refreshes the model, preset and permission catalogs and global settings. Retry if needed.
- One Save action writes changed groups to native DSH settings in sequence. Partial saves are reported; Cancel does not roll back successful writes. Override model, reasoning, preset and permission per workspace. Save after resetting to inherit global choices. Full access can permit writes outside the workspace.
- The `sessionController.create` wrapper handles new Web sessions and scheduled sessions (`new` and the first creation for `new_once`). Explicit presets take priority. Directory-only requests must uniquely match a workspace main directory. Unloading removes the wrapper, not saved global changes. Existing sessions are not rewritten in bulk; reused blanks retain model and permissions. Connectors and subagents are not guaranteed to use these defaults.
- Under 提示词设置, split a document at unique `##` headings with 拆解, edit sections and save. Select sections for each preset and save separately. Nothing is injected by default. Full text includes the preamble and future sections; partial selections follow document order. Export any of up to five historical snapshots as Markdown.
- Settings, paths and history live in the local DSH profile. Matching prompts are sent to the selected model. Never enter secrets. Unsaved edits are discarded on exit.

## Test

Node.js 24: `npm ci --ignore-scripts`, `npm test`, `npm pack --ignore-scripts`. Parser, assignment and registration tests are not browser or cross-version integration tests.
