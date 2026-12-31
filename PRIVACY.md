# Quill IDE privacy policy

Last updated: 31 December 2026. Applies to Quill IDE, published by [aaryanbindage](https://github.com/aaryanbindage). Quill IDE is built from Code - OSS, Microsoft's open-source editor, but it is not a Microsoft product.

**In short:** the publisher of Quill IDE collects nothing and runs no server that receives your data. Your files and settings stay on your device. Some editor features contact third-party services such as npm or GitHub; they are listed below, with how to turn them off.

## What Quill IDE accesses and stores on your device

| Data | Why | Where (Windows) |
|---|---|---|
| **Workspace files** you open | To edit, search, check, build and run your code. The bundled Quill compiler and language server read them locally. | Where you keep them. Builds, website output and packages are written to your project; temporary build files go to your temp folder. |
| **Settings, shortcuts and snippets** | To remember your preferences | `%APPDATA%\Quill IDE` |
| **Workspace and history data**: recent files and folders, open editors, trusted folders, search and command history, terminal sessions, local file history, and backups of unsaved files. Local history and backups contain file contents. | To restore your work | `%APPDATA%\Quill IDE` |
| **Caches and logs** (diagnostics) | Speed and troubleshooting | `%APPDATA%\Quill IDE` |
| **Extensions** you install, and their data | To run them | `%USERPROFILE%\.quill-ide` and `%APPDATA%\Quill IDE` |
| **Data shared between Quill IDE installations** | To share state | `%USERPROFILE%\.quill-ide-shared` |
| **Quill package cache** | To avoid downloading Git dependencies again | `%USERPROFILE%\.quill` |
| **Account sign-ins**, only if you sign in to GitHub or Microsoft | To use features that need the account | `%APPDATA%\Quill IDE`, encrypted using the operating system's credential protection |

On macOS the main folder is `~/Library/Application Support/Quill IDE`; the other folders are in your home folder.

## Telemetry, crash reports and updates

- **Telemetry** is off by default, and Quill IDE is built without a telemetry destination for the editor itself.
- **Crash reports** are not sent to the publisher or to Microsoft.
- **Updates** are not checked for or downloaded by the app. You update through GitHub Releases or a package manager.
- **Extension marketplace:** none is configured. You can install extensions from files.

## What can leave your device, and who receives it

As with any connection, the services below see your IP address and basic request details. Their own privacy policies apply.

**On by default, when you use the matching kind of file:**

| Feature | Recipient | What is sent | How to turn it off |
|---|---|---|---|
| Type definitions for JavaScript and TypeScript | npm registry | Names of the libraries your project uses | `js/ts.tsserver.automaticTypeAcquisition.enabled`: `false` |
| Package information in `package.json` and `bower.json` | npm and Bower registries | Names of the packages you look at or type | `npm.fetchOnlinePackageInfo`: `false` |
| JSON schemas | The schema's host, such as schemastore.org | The address of the schema | `json.schemaDownload.enable`: `false` |
| Rich links in Markdown | The linked service, such as GitHub | The link, and your sign-in if you have one | `markdown.experimental.richLinks.enabled`: `false` |

**Only when you choose to use them:**

- **Git** and **Quill packages** contact the repositories you or your project specify. Pushing sends your commits to that repository.
- **GitHub or Microsoft sign-in**, and features that use it, contact GitHub or Microsoft.
- **Port forwarding** and other remote features send the traffic you choose to share through their provider.
- **AI features** are off by default (`chat.disableAIFeatures`). If you turn them on, your prompts and related code and context are sent to the AI provider you use, such as GitHub Copilot, which may also collect its own telemetry.
- **Web pages** you open inside the IDE, including the LearnQuill course in versions that have it (hosted on GitHub Pages), are loaded from their hosts.
- **Extensions you install, and programs, tasks and terminal commands you run**, can access your files and the network on their own. Quill IDE does not control what they send.

The publisher does not receive, sell or share any of this data.

## How long data is kept, and how to delete it

Local data stays on your device until you delete it, although the editor limits how many logs and local history entries it keeps.

- Clear recent files, command history and local history with the matching **Clear** and **Local History: Delete All** commands in the Command Palette.
- Sign out from the **Accounts** menu.
- **Uninstalling Quill IDE does not delete your settings and history.** To remove everything, close the IDE and delete the folders in the first table. Your own projects are separate and are not affected.

For data held by a third-party service, use that service's controls.

## Security

Local data is protected by your operating system's account permissions. Apart from account sign-ins, it is not additionally encrypted, so programs running as you can read it. Folders you have not trusted open in a restricted mode that stops them from running code automatically. The Windows installers are not code-signed, so download Quill IDE only from its GitHub Releases or through a package manager that checks the file's hash.

## Changes and contact

Changes to this policy are published on this page, and its earlier versions are in the repository's history. For questions, open an issue at <https://github.com/aaryanbindage/Quill-IDE/issues>. Issues are public, so don't include personal data.
