# Changelog

Notable changes to the Metis Suite server: the app, worker and preflight images, released together under `app-v<version>` tags. The server CLI, the mail gateways, the desktop app and the mobile app have their own changelogs in [`apps/cli/`](../cli/CHANGELOG.md), [`apps/gateway-resend/`](../gateway-resend/CHANGELOG.md), [`apps/gateway-ses/`](../gateway-ses/CHANGELOG.md), [`apps/gateway-cloudflare/`](../gateway-cloudflare/CHANGELOG.md), [`apps/desktop/`](../desktop/CHANGELOG.md) and [`apps/mobile/`](../mobile/CHANGELOG.md).

Each release's notes are in [`releases/`](../../releases/), listed under Releases below. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). While the major version is 0, any release may change behavior. Releases install forward only; **Upgrade notes** say what an operator does beyond clicking Upgrade.

## Unreleased

### Upgrade notes

- One migration adds the order of each workspace's mailboxes, calendars, address books and drives, keeping today's order; preflight applies it on upgrade.
- One migration adds the **Time format** preference (Automatic for everyone); preflight applies it on upgrade.
- One migration renames the **Clean tracking from links** preference's column, keeping each user's choice; preflight applies it on upgrade.
- The assistant's chats are copied into the app database during the upgrade. Keep `MASTRA_DATABASE_URL` set and that database reachable until it is done.
- **Deploy checks** lists every chat or message that could not be copied. Only the old database still has those.
- After the upgrade, remove `MASTRA_DATABASE_URL` and `MASTRA_DATABASE_AUTH_TOKEN` (or `db.mastra` in the config file) and delete the old database yourself. You cannot undo the upgrade after that.
- To go on without the old chats, remove `MASTRA_DATABASE_URL` before you upgrade.
- This release needs the `metis` CLI 0.3.0 or later.
- The stored answers of workflow **Ask** steps are converted to the new format. A workflow **Agent** step that was between two rounds of work when the app stopped does its task again from the start.

### Added

- **Message details**, the arrow beside the sender, lists From, Reply to, To, Cc, the full date, the message ID and the server's SPF, DKIM and DMARC checks, with a link to all headers.
- **Inbox** in the mail sidebar shows how many unread messages your provider counts there, for Gmail, Outlook, Microsoft 365 and IMAP mailboxes, and their sum in **All inboxes**. The mailbox switcher shows each mailbox's count when you open it. Zoho Mail and gateway mailboxes show no count.
- Workspace admins drag a workspace's mailboxes, calendars, address books and drives into order in its settings.
- **Time format** in Settings › Account › Date and time shows every time in 12-hour or 24-hour form, or follows your browser's language (Automatic), across the calendar, the event editor, mail, search, summary cards, workflows, the dashboard, printed messages and sign-in alert emails.
- Web links in a calendar event's location and description, a contact's website and notes, and the search preview open in a new tab. A location that is only a link gets a copy button.
- **Add device** in Settings › Account signs in the Metis desktop or mobile app with a QR code or a 10-character code, after you confirm it's you, without signing in through a browser on that device. The code works once, for one minute, and the dialog shows which device used it with a button to sign it out again.
- Workspace Assistant chats can be archived from their menu. Archived chats are listed at the bottom of the sidebar, where you can restore or delete them; a new message in one brings it back. Workspace search finds archived chats too, and archives, restores and deletes chats the same way.
- When the assistant wants to do several things that need approval at once, the card counts them (1 of 2) and nothing runs until you have answered them all.
- In every AI chat, each step is one line that says what was done and how long it took, such as **Searched mail for "rebrand", 12 found**. Click it to see the exact call and its full result, which you can copy. The model's thinking shows as a step too, when the model sends it.
- Once a reply is finished, more than three steps in a row fold into one line, such as "8 steps, 1 failed".

### Changed

- In the mail list, the date is at the right of the first line. Where the list is narrow, such as on a phone or beside an open message, a row has the sender and date first, the subject under them, and the label, mailbox and summary last.
- When a mailbox could not be loaded, a red banner above the message list names it, or says how many failed, with a **Reload** button and the reason each one failed, also when it fails while you scroll. The banner stays until a reload brings in all of that mailbox's mail, instead of going away while its older mail was still missing.
- An open message has larger toolbar icons, and **Read later**, **Mute**, **Print** and **View original** are under **More**. The label and **Snooze** show as icons. Where the message has little room, such as on a phone, **Forward**, **Star** and **Unsubscribe** are under **More** too.
- **Reply**, **Reply all** and the smart replies are on the subject row, which stays in view while you scroll. The stances and **Draft apology** are in the **Reply menu** beside them.
- The sender shows on one line, with the number of other recipients, and the blocked images and trackers buttons are larger.
- Opening a conversation marks all its messages as read instead of only the latest, a row looks unread while any of its loaded messages is unread, and **Read** and **Unread** on selected rows change every loaded message in them.
- Mail, Calendar, Contacts and Drive open the mailbox, calendar, address book or drive you last had open in that workspace on that browser. Until you open one there, or once it is removed, Mail and Drive open the workspace's first one, and Calendar and Contacts show all of them. Signing out forgets it.
- A mailbox, calendar, address book or drive added to a workspace goes to the end of its list instead of the top.
- **Where you're signed in**, sign-in alert emails and Security activity name a session of the desktop or mobile app "Metis app on" its operating system. Mobile app sessions need the app version that ships with this change.
- **Clean tracking from links** in Settings › Privacy also cleans links in calendar events, contacts and the search preview, not only in mail.
- The event popover and the search preview show an event's whole description, and the search preview shows a message's whole text, instead of cutting them off.
- In your account data export, the link-cleaning preference is named `cleanLinks` instead of `mailCleanLinks`.
- Adding a passkey on the Security page asks for your account password, like setting up an authenticator app, instead of a code or an existing passkey.
- A chat is deleted from the archive only: archive it first, then delete it there. Archiving a pinned chat unpins it.
- Stopping the assistant or closing the page ends its turn. What it finished is kept, a step that was running says it may still have finished, and **Retry** carries on from what really happened.
- An approval nobody answers expires after 24 hours and never runs. The chat says so and offers **Retry**.
- Your account data export marks archived chats and lists chat messages in a new shape (`version` 3).

### Removed

- **Show full message** and **Show less**: a long message shows in full.
- The number at the right of the mail list's tabs, which counted only the conversations loaded so far.
- The second database for the assistant, with its settings `MASTRA_DATABASE_URL` and `MASTRA_DATABASE_AUTH_TOKEN`.

### Fixed

- Lists in the AI chats' answers show their bullets and numbers.
- New mail no longer waits up to a minute for its AI label after you open mail lists many times in a row.
- Adding someone else's invitation no longer makes you its organizer and emails its guests again. The **Add an invitation file** workflow step keeps the original organizer and guests on Google Calendar and CalDAV, and names them in the description on Outlook and Zoho Calendar. **Add to calendar** on a meeting card adds the meeting without inviting anyone, and the card asks **Going?** only for an event with guests that someone else organizes.
- The **Add an invitation file** step adds a meeting once and updates it when a newer invitation arrives (Zoho Calendar events are never updated: a meeting whose title or time changed is added again), skips cancellations and guests' replies instead of adding them as events, and keeps the repeats, skipped dates and moved dates of a repeating meeting. When Outlook or Zoho Calendar cannot repeat a meeting the way its invitation does, the step is blocked and says why.
- A muted conversation no longer shows for a moment when the Inbox loads and then disappears, moving the messages under it.
- **All inboxes** no longer cuts off the date of a message in a narrow list. A long mailbox address is shortened instead.
- **All inboxes** and long folders stay in date order. When the list checked for new mail, older messages could land above newer ones until you reloaded the page: after a mailbox that failed to load answered again, after a mailbox was added to the workspace, or after mail left the inbox in another app.
- Outlook calendar events show their whole description instead of only its first lines, and editing one no longer saves the shortened text back to Outlook.
- Google Calendar and Zoho Calendar descriptions written with formatting show as text with their line breaks and links instead of raw HTML tags.
- Outlook and Microsoft 365 folders load past their first 50 messages, and the Starred folder lists flagged mail.
- Opening a conversation in an Outlook or Microsoft 365 mailbox no longer fails with "Couldn't load that conversation", and long conversations show every message instead of the first 50.
- Outlook and Microsoft 365 folder lists, search results and conversations load faster, because they no longer download every message's full body.
- Marking many Outlook or Microsoft 365 messages read or unread sends them in batches, and a batch Microsoft throttles waits and tries again instead of failing.
- Gmail folders, search and the All inboxes view no longer run out of Google's request limit after a few page loads: messages already shown are not fetched again for 10 minutes, and marking many messages read or unread is one request.
- Label filters and Read later show each message's real sender, subject, date and read and star state on Gmail, Outlook and Zoho Mail instead of "(no subject)", a blank sender and the current time, and they load without downloading every message's body. The assistant and connected AI apps also get the sender and subject when they read one of those messages.
- Zoho Mail starring, unstarring and moving to Trash use Zoho's documented requests, a starred message shows as starred whichever flag Zoho gives it, and attachments sent from a Zoho mailbox are all stored instead of being dropped when Zoho answers in another shape.
- On IMAP mailboxes, starring, marking, archiving, restoring or deleting a message that was already deleted or moved from another app now says it may have been moved or deleted instead of reporting success, and a bulk delete or mark read acts on the messages still there and says how many were no longer there.
- When star, mark read or unread, archive, restore, delete or snooze fails on the mail page, from the toolbar, a row, the selection bar or a keyboard shortcut, a message says why and the list shows the mailbox as it is, instead of the change appearing to have worked.
- On IMAP servers without UIDPLUS, a message that was moved or deleted keeps working afterwards instead of every later action targeting its old id.
- Moving, renaming or deleting a WebDAV folder fails when the server could not move or delete part of it, instead of reporting success.
- Passkeys made by phones, password managers and Windows Hello (ES256) work for signing in and confirming changes again; they failed with "Passkey verification failed".
- In a reply or forward, clicking into To before the composer finished opening no longer loses the cursor to the message body, and the To, Cc and Bcc suggestions no longer open on their own after you leave the field.
- When a mail provider limits requests, the message says when to try again, and mail lists load again by themselves after that wait. Workflows that hit the limit wait at least that long before they retry. A provider's used-up daily limit says to try again tomorrow, and workflows do not retry it on their own.
- Approving several actions one after another no longer leaves the assistant stuck on "Approved, running...".
- An approved action runs once, even when the chat is open in two tabs, reloaded or retried.
- An action you declined still shows as declined after a reload.
- A long assistant chat is saved again; one with many large results was refused by the database.
- When a conversation could not be summarized, the assistant and MCP clients are told so, instead of that nothing needed a summary.

### Security

- Outlook mail and OneDrive only follow page links that point at Microsoft Graph, so a page link sent from elsewhere is refused instead of fetched by the server.

## Releases

- [0.5.0](../../releases/app-v0.5.0.md) - 2026-12-17
- [0.4.2](../../releases/app-v0.4.2.md) - 2026-11-25
- [0.4.1](../../releases/app-v0.4.1.md) - 2026-11-17
- [0.4.0](../../releases/app-v0.4.0.md) - 2026-11-13
- [0.3.1](../../releases/app-v0.3.1.md) - 2026-11-08
- [0.3.0](../../releases/app-v0.3.0.md) - 2026-11-07
- [0.2.2](../../releases/app-v0.2.2.md) - 2026-11-05
- [0.2.1](../../releases/app-v0.2.1.md) - 2026-10-30
- [0.2.0](../../releases/app-v0.2.0.md) - 2026-10-28
- [0.1.2](../../releases/app-v0.1.2.md) - 2026-10-27
- [0.1.1](../../releases/app-v0.1.1.md) - 2026-10-26
- [0.1.0](../../releases/app-v0.1.0.md) - 2026-10-24
