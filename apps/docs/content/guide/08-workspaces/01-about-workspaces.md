---
title: About workspaces
description: What a workspace is, and how it uses the mailboxes, calendars, drives and address books you connect.
---

A workspace is a shared space with its own members, its own look and its own rules for AI. You might keep one workspace for yourself and another for your team. Each workspace has the same sections in the left rail: **Mail**, **Calendar**, **Drive**, **Contacts** and **Workflows**, plus **Workspace AI** when your instance has AI set up.

## Your accounts belong to you

When you connect a mailbox, a calendar account, a drive or an address book, it belongs to you, the person who connected it. A workspace only uses it. You decide which of your workspaces use each one.

- **One account, many workspaces.** The same mailbox can be in several workspaces at the same time.
- **Separate settings in each workspace.** Each workspace keeps its own choices for that mailbox, calendar, drive or address book: whether AI can read it, and for a mailbox, whether phishing detection scans it.
- **Removing is not disconnecting.** When a mailbox leaves a workspace, it stays connected on your account and keeps working in your other workspaces.
- **What you connected leaves with you.** If you are removed from a workspace, the mailboxes, calendars, drives and address books you connected leave that workspace too.

In these pages, a mailbox, a calendar account, a drive and an address book are together called **resources**.

## Your first workspace

Every account gets a personal workspace when it is created. It is named after you, for example "Sam Lee's workspace", or "Personal workspace" if your account has no name. You can create more workspaces at any time. See [Create a workspace](/guide/workspaces/create-a-workspace).

## Where a workspace opens

When you open a workspace, Metis Suite takes you to the **Inbox** of the mailbox you last had open there. The first time, it opens the first mailbox. See [What each section opens](#what-each-section-opens).

- If the workspace has no mailbox, it opens the calendar instead, then the drive, then Contacts.
- If it has none of these, it opens a page titled "Nothing in this workspace yet", where you can add a mailbox. See [Connect your first mailbox](/guide/get-started/connect-your-first-mailbox).
- If you open a link to a workspace you cannot reach, Metis Suite takes you to one you can.

Signing in takes you to your default workspace. See [Switch between workspaces](/guide/workspaces/switch-workspaces#choose-your-default-workspace).

### What each section opens

When you come to **Mail**, **Calendar**, **Drive** or **Contacts** from somewhere else, the section opens what you last had open in it:

| Section      | The first time                            | After that                                                     |
| ------------ | ----------------------------------------- | -------------------------------------------------------------- |
| **Mail**     | The **Inbox** of the first mailbox        | The **Inbox** of the mailbox you last had open                 |
| **Calendar** | **All calendars**                         | The calendar account you last had open                         |
| **Drive**    | The top level of the first drive          | The top level of the drive you last had open                   |
| **Contacts** | **All contacts** in **All address books** | **All contacts** in the address book account you last had open |

"First" means first in the order the workspace's owners and admins set. See [Change the order](/guide/workspaces/add-resources#change-the-order).

- **All inboxes**, **All calendars**, **All drives** and **All address books** count too. If you last had **All inboxes** open, **Mail** opens **All inboxes**.
- It does not matter how you opened it: with the switcher, from search or from a link.
- Each workspace has its own last opened mailbox, calendar account, drive and address book account.
- They are kept in this browser only. Another browser, the desktop app and the mobile app each keep their own.
- If the one you last had open is no longer in the workspace, the section opens as it does the first time. What it opens then counts as the last one you had open.
- [Signing out](/guide/account/sign-in#sign-out) clears them for every workspace. So does clearing this site's data in your browser. After that, each section opens as it does the first time.

## Who sees what

Every member of a workspace sees every mailbox, calendar, drive and address book added to it, whatever their role. To keep a resource away from a workspace's members, do not add it to that workspace. If it is already there, remove it from the workspace. See [Add and remove resources](/guide/workspaces/add-resources).

Every member also has a role: **owner**, **admin** or **member**. The role does not change which mailboxes, calendars, drives and address books they see.

For the full list of what each role can do, see [Roles and permissions](/guide/reference/roles-and-permissions).

## Confirm it's you

Some changes ask you to confirm it's you before they take effect, for example turning AI on for a mailbox or deleting a workspace. The box opens on your default way to confirm. You can confirm in any of the ways your account has:

- **Authenticator code:** if you set up an authenticator app, type the 6-digit code from it into the six boxes. If it is not your default, click **Use your authenticator instead** first.
- **Passkey:** if you added one, click **Use a passkey instead** (or start right there, if a passkey is your default or you have no authenticator app). Click **Use your passkey** and confirm it the way your device asks. When the box shows **Passkey confirmed**, click its button to finish.
- **Backup code:** click **Use a backup code instead** and enter one of your backup codes.

To add a passkey or an authenticator app, or to choose your default, see [Two-factor authentication](/guide/account/two-factor-authentication#codes-passkeys-and-backup-codes).

- A wrong code shows "Invalid authenticator or backup code".
- If you wait too long after **Passkey confirmed**, you see "Your passkey confirmation expired. Confirm with your passkey again." Click **Confirm again** under **Passkey confirmed**, use your passkey, then click the box's button again.
- Each kind of change allows 10 tries every 5 minutes. For example, turning AI on for mailboxes is one kind, deleting a workspace is another, and making someone an admin is a third. Deleting your account allows 5 tries every 5 minutes.
- After too many tries, you see "Too many attempts. Try again in 4 minutes.", or the time left. Wait for that time (at most 5 minutes), then try again.

## Names cannot be changed

You choose a workspace's name when you create it. The name and the web address made from it cannot be changed later.
