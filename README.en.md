# Glimmer

Glimmer lets you use your phone and computer to direct AI coding assistants running on your computer. Start a session on the computer, or connect from your phone to follow progress, handle approvals, and move files.

Current version: **v4.1.2**

[中文](README.md) · [Releases](https://github.com/siyuren453-netizen/stardust/releases)

## Get started

### 1. Install the desktop app

Download the Glimmer package for your system from the [releases page](https://github.com/siyuren453-netizen/stardust/releases).

- macOS: open the disk image and drag `Glimmer.app` to Applications.
- Windows: run the Windows installer and follow the setup steps.

After opening the desktop app, follow its instructions to connect the AI coding assistants available on your computer, then choose a project or workspace.

### 2. Connect your phone

Open the computer connection page in the desktop app and keep its pairing QR code or pairing details ready. In Glimmer on your phone, open Add computer, scan the QR code, or enter the computer address and pairing code. After the connection succeeds, choose that computer to view and operate its sessions from your phone.

The available connection method depends on your network and the connection information shown by the desktop app. If the connection fails, make sure the desktop app is running and pair again from the phone's computer connection page.

### 3. The basic flow

1. In Sessions, start a session, choose a project or workspace, and tell the assistant what to do.
2. Review the assistant's replies, execution steps, and generated files. Approve or reject actions when the session asks you to decide.
3. After connecting the same computer on your phone, continue following sessions, handle pending actions, and transfer files between the computer and phone.
4. Use Settings to manage connections, accounts, appearance, notifications, and other options.

## Main features

- **Sessions**: chat with AI coding assistants and follow execution progress, changed files, and session artifacts.
- **Assistants**: use and manage assistants with separate materials and rules for different kinds of work.
- **File transfer**: upload, download, and browse files between your computer and phone. If a file with the same name already exists on the computer, Glimmer saves the incoming file under another name instead of overwriting it.
- **Accounts and quota**: view connected service accounts, remaining quota, and reset times. Account pools can switch among accounts that are available.
- **Guard**: inspect account status, quota, and problems so an account pool can avoid accounts that are temporarily unavailable. Guard features require the relevant account or service to be connected.
- **Settings**: manage computer connections, accounts and quota, assistants, notifications, appearance, shortcuts, and other app options.

### Experimental features

Settings → Experimental features contains optional capabilities that are off by default. Turn them on only when you need them, and follow the instructions shown in the app.

## Version and privacy

See [GLIMMER_CHANGELOG.md](GLIMMER_CHANGELOG.md) for the release history. Model requests are sent through the service channel you choose. Check the relevant service's account and privacy policies before use. Connection, account, and file settings are defined by what the app shows.

## Credits, license, and trademarks

Glimmer is based on T3 Code source code and retains the upstream project's relevant copyright and third-party notices. The source code is distributed under the [MIT License](LICENSE). Third-party components and copyright information are listed in [NOTICE.md](NOTICE.md).

Glimmer uses its own name and branding. The MIT License applies only to source code and does not grant rights to T3 Tools, Inc.'s trademarks, service marks, trade names, trade dress, or brand assets. See [TRADEMARK.md](TRADEMARK.md) for the policy. Glimmer is not an official T3 Tools, Inc. product and does not imply its endorsement or maintenance.
