---
title: Usage limits
description: How Metis Suite tells you that you did something too often, how long to wait, and the limits for mail, calendar, drive and contacts.
---

Metis Suite limits how often you can do some things in a short time. When you reach a limit, the action does not happen. In most places, a message tells you how long to wait. A few features, such as mail lists, wait and try again on their own, and a few show no message at all; their pages say so. Usually nothing is lost. A message that fails to send is the exception: see [Compose and send](/guide/mail/compose-and-send#undo-a-send). Wait, then do it again.

The person who runs your server can change most of these limits, so they may be different on your server. The values in this guide are the defaults. A few sign-in limits are the same on every server, such as the 15-minute lock after 10 wrong two-factor codes. See [Sign in](/guide/account/sign-in#if-something-goes-wrong).

## What the message says

The message says what there was too much of, then when you can try again. For example:

- "Too many requests. Try again in 42 seconds."
- "Too many searches. Try again in 1 minute."
- "Too many suggestions. Try again in 12 seconds."
- "Too many attempts. Try again in 4 minutes."
- "Too many connection attempts. Try again in 1 hour."

The time in the message is the time left before you can try again. It is often shorter than the limit's full period. Wait for the time shown, then try again.

## Mail, calendar, drive and contacts

By default, you can make up to 300 requests a minute in mail. Calendar, drive and contacts each have their own limit of 300 a minute. Normal use stays well below this. You may reach it only when you open, move or search many items very quickly.

- The mail limit covers all your mailboxes together. The same goes for your calendars, your drives and your address books.
- Each limit is yours alone. Other members of your workspace have their own.
- Reaching the mail limit does not stop you in calendar, drive or contacts.

When you reach one of these limits, what you were doing fails with "Too many requests. Try again in 20 seconds.", or with the time left. The message shows where that action usually shows its errors, for example in a short message at the bottom of the screen. With the default limits, you wait at most 1 minute. Address suggestions in the composer are an exception. When you reach the mail limit, **To**, **Cc** and **Bcc** show no suggestions and no message. They come back on their own while the composer stays open. See [Compose and send](/guide/mail/compose-and-send#write-a-new-message).

Mail lists are an exception too. When a folder, the **Unread** or **Starred** tab, a label filter or a search above the list cannot load because of a limit, the list waits and loads on its own. See [Read your mail](/guide/mail/read-your-mail#when-a-list-waits-for-a-limit).

## Limits for single features

Some features have their own limits. Each page below gives the limit, the message and how long you may have to wait. Where the person who runs your server can change a limit, the page gives its default:

- [Sign in](/guide/account/sign-in#if-you-try-too-many-times), [Change or reset your password](/guide/account/change-or-reset-your-password) and [Two-factor authentication](/guide/account/two-factor-authentication#if-something-goes-wrong)
- [Confirm it's you](/guide/workspaces/about-workspaces#confirm-its-you) and [Delete your account](/guide/account/delete-your-account)
- [How invites work](/guide/account/invite-people#rules-for-every-invite)
- [Compose and send](/guide/mail/compose-and-send#undo-a-send) (also for [address suggestions](/guide/mail/compose-and-send#write-a-new-message)), [Schedule a send](/guide/mail/schedule-a-send) and [Unsubscribe from mailing lists](/guide/mail/unsubscribe#limits)
- [AI help in mail](/guide/mail/ai-help#if-you-use-ai-help-very-often) and [Phishing warnings](/guide/mail/phishing-warnings)
- [Privacy and safety when reading](/guide/mail/privacy-and-safety#remote-images-are-blocked) and [Print and view the original](/guide/mail/print-and-view-original#if-the-page-cannot-open-the-message)
- [Upload files](/guide/drive/upload-files#when-an-upload-fails), [Download and open at the provider](/guide/drive/download-and-open#if-a-download-fails) and [Preview files](/guide/drive/preview-files)
- [Search: who sees what, and limits](/guide/search/limits)
- [Assistant limits and troubleshooting](/guide/assistant/limits-and-troubleshooting#a-reply-fails), including the [`@` list](/guide/assistant/limits-and-troubleshooting#other-things-to-know)
- [Manage signed-in devices](/guide/account/signed-in-devices#if-something-goes-wrong), [Export your data](/guide/account/export-your-data#if-the-download-does-not-work), [Privacy settings](/guide/account/privacy-settings#limit-on-changes), [Sign-in alerts](/guide/account/sign-in-alerts#turn-sign-in-alerts-off-or-on) and [Choose how times show](/guide/account/time-format#if-the-change-is-not-saved)
- [Desktop app](/guide/apps/desktop-app#sign-in) and [Mobile app](/guide/apps/mobile-app#sign-in), for signing in with your browser
- Signing in with a code from another device: [Desktop app](/guide/apps/desktop-app#if-signing-in-with-a-code-fails) and [Mobile app](/guide/apps/mobile-app#if-signing-in-with-a-code-fails)
- [Connect an account](/guide/workspaces/connect-an-account#if-the-connection-fails)
- [Workflow limits](/guide/workflows/limits) and [Manage MCP clients](/guide/assistant/manage-mcp-clients#common-messages)

Some of these limits also apply when the assistant or an AI app you connect works for you, such as scanning for mailing lists, unsubscribing, scheduling a send, summaries and invites. It gets the same message, with the time to wait.

## Limits set by your provider

Your mail, calendar, drive or contacts provider, such as Gmail, Outlook or Google Drive, has limits of its own. The person who runs your server cannot change them. When your provider refuses a request because there were too many, the message says what failed, then when to try again. For example:

- "Couldn't load your mail: too many requests just now. Try again in 1 minute."
- "Couldn't create that event: too many requests just now. Try again in 30 seconds."

In some places the message starts with "That didn't go through" instead, for example "That didn't go through: too many requests just now. Try again in 1 minute." You see this start in places such as these:

- the **Unread** and **Starred** tabs, label filters and **Read later** in mail
- workspace search
- the assistant's steps
- workflow runs and **Try on recent mail**

The wait is the time your provider asked for. When your provider gives no time, the wait is 1 minute. Wait for that time, then try again. Some places try again on their own after the wait:

- Mail lists. See [Read your mail](/guide/mail/read-your-mail#when-a-list-waits-for-a-limit).
- The phishing check. See [Phishing warnings](/guide/mail/phishing-warnings#if-the-check-could-not-run).
- Summary cards. See [AI help in mail](/guide/mail/ai-help#summary-cards).
- The **Security** row in Message details. See [Read your mail](/guide/mail/read-your-mail#message-details).
- Workflow runs. See [Automatic retries](/guide/workflows/run-and-check-history#automatic-retries).

Some mail servers do not say how long to wait. Then the message ends with "too many requests just now. Wait a moment and try again." Wait a moment, then try again. Mail lists, the phishing check and summary cards do not try again on their own after this message.

The AI service your server uses for **Ask** steps in workflows can also limit requests. You then see "That didn't go through: too many requests just now. Try again in 1 minute." See [Let AI decide with Ask and Branch](/guide/workflows/ask-and-branch#try-your-questions-on-recent-mail).

### When the daily limit is used up

Some providers also have a daily limit on requests. When it is used up, the message says so, for example "Couldn't load your mail: the provider's daily request limit is used up. Try again tomorrow."

- Nothing waits and tries again after a set time. A mail list that shows the error still checks again every 5 minutes, like any list. A workflow run is tried again only when another step failed for a reason that is tried again. See [When a provider's daily limit is used up](/guide/workflows/run-and-check-history#when-a-providers-daily-limit-is-used-up).
- The message does not say at what time the limit resets. Your provider decides.
- Try again the next day.

## Messages that are not these limits

Some messages look like these limits but come from somewhere else. They do not say how long to wait.

| Message                                                         | Where it comes from                                                                                                              |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| "The assistant is busy right now. Wait a moment and try again." | The AI service your server uses. See [Limits and troubleshooting](/guide/assistant/limits-and-troubleshooting#a-reply-fails).    |
| "Too many transfers are running. Wait for one to finish"        | You have too many drive transfers running at once. See [Upload files](/guide/drive/upload-files#when-an-upload-fails).           |
| "That run is already queued"                                    | A workflow's own **Rate limit** setting. See [Manage workflows](/guide/workflows/manage-workflows#change-the-workflow-settings). |
