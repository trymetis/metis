import "server-only";
import {
  type AddressBookProvider,
  type ConnectionAuthRow,
  resolveConnectionAuth,
} from "@/connections";
import { getContactsAdapter } from "@/contacts/adapter";
import {
  adapterForAddressBook,
  assertBookVisible,
  getContactIn,
  listBooksAcross,
  listContactsAcross,
  type ResolvedAddressBook,
  tagContact,
} from "@/contacts/aggregate";
import { normalizedEmail, primaryEmail, withDisplayName } from "@/contacts/fields";
import { cachedBookList, forgetBookLists } from "@/contacts/list-cache";
import { type SavedContactEntry, savedContactIndex } from "@/contacts/lookup";
import type { ContactSourceError, ProviderBook } from "@/contacts/types";
import type { ContactDraft, ContactDto } from "@/server/schema";

import type { Output } from "./output";
import type { ContactValue } from "./records";
import { listAddressBooksOutput } from "./schema";

export interface ContactListing {
  contacts: ContactValue[];
  errors: ContactSourceError[];
}

export type ContactEdit = ContactDraft | ((current: ContactDraft) => ContactDraft);

export function contactValue(contact: ContactDto): ContactValue {
  const { accountId, ...rest } = contact;
  return { ...rest, addressBookId: accountId ?? "", email: primaryEmail(contact) };
}

export function contactDraft(contact: ContactDraft): ContactDraft {
  return {
    name: contact.name,
    nickname: contact.nickname,
    emails: contact.emails,
    phones: contact.phones,
    addresses: contact.addresses,
    organization: contact.organization,
    department: contact.department,
    title: contact.title,
    birthday: contact.birthday,
    urls: contact.urls,
    notes: contact.notes,
    groupIds: contact.groupIds,
  };
}

async function forgetLists(workspaceId: string | null): Promise<void> {
  if (workspaceId) await forgetBookLists(workspaceId);
}

export async function listProviderBooks(
  target: ConnectionAuthRow & { provider: AddressBookProvider },
): Promise<ProviderBook[]> {
  const auth = await resolveConnectionAuth(target);
  if (!auth) throw new Error("Could not authenticate that account");
  return getContactsAdapter(target.provider, auth, target.email).listBooks();
}

export async function bookCatalog(
  accounts: ResolvedAddressBook[],
  cache?: { workspaceId: string; addressBookSlug: string },
) {
  if (!cache) return listBooksAcross(accounts);
  return cachedBookList(cache.workspaceId, cache.addressBookSlug, () => listBooksAcross(accounts));
}

export async function lookupSavedContacts(
  workspaceId: string,
  emails: string[],
): Promise<SavedContactEntry[]> {
  const wanted = new Set(emails.map(normalizedEmail));
  const entries = await savedContactIndex(workspaceId);
  return entries.filter((entry) => entry.email && wanted.has(entry.email));
}

export async function listAddressBooks(
  accounts: ResolvedAddressBook[],
): Promise<Output<typeof listAddressBooksOutput>> {
  const { books, groups, errors } = await bookCatalog(accounts);
  return {
    accountCount: accounts.length,
    books: books
      .filter((b) => b.visible)
      .map((b) => ({
        addressBookId: b.accountId,
        accountEmail: b.accountEmail,
        provider: b.provider,
        bookId: b.id,
        name: b.name,
        primary: b.primary,
        readOnly: b.readOnly,
      })),
    groups: groups.flatMap((g) =>
      g.accountId
        ? [{ addressBookId: g.accountId, bookId: g.bookId, groupId: g.id, name: g.name }]
        : [],
    ),
    errors: errors.length ? errors : undefined,
  };
}

export async function searchContacts(
  accounts: ResolvedAddressBook[],
  args: { query?: string; bookIds?: string[]; groupId?: string; limit?: number },
): Promise<ContactListing> {
  const { contacts, errors } = await listContactsAcross(accounts, {
    bookIds: args.bookIds,
    groupId: args.groupId,
    query: args.query,
    max: args.limit,
  });
  return { contacts: contacts.map(contactValue), errors };
}

export async function getContact(
  accounts: ResolvedAddressBook[],
  ref: { accountId?: string; bookId: string; contactId: string },
): Promise<ContactValue> {
  return contactValue(await getContactIn(accounts, ref));
}

export async function createContact(
  account: ResolvedAddressBook,
  workspaceId: string | null,
  bookId: string,
  draft: ContactDraft,
): Promise<ContactValue> {
  assertBookVisible(account, bookId);
  const adapter = await adapterForAddressBook(account);
  const created = await adapter.create(bookId, withDisplayName(draft));
  await forgetLists(workspaceId);
  return contactValue(tagContact(created, account, [account], new Map()));
}

export async function updateContact(
  account: ResolvedAddressBook,
  workspaceId: string | null,
  bookId: string,
  contactId: string,
  edit: ContactEdit,
): Promise<ContactValue> {
  let draft: ContactDraft;
  if (typeof edit === "function") {
    const current = await getContactIn([account], {
      accountId: account.accountId,
      bookId,
      contactId,
    });
    draft = edit(contactDraft(current));
  } else {
    assertBookVisible(account, bookId);
    draft = edit;
  }
  const adapter = await adapterForAddressBook(account);
  const updated = await adapter.update(bookId, contactId, withDisplayName(draft));
  await forgetLists(workspaceId);
  return contactValue(tagContact(updated, account, [account], new Map()));
}

export async function deleteContact(
  account: ResolvedAddressBook,
  workspaceId: string | null,
  bookId: string,
  contactId: string,
): Promise<{ bookId: string; contactId: string }> {
  assertBookVisible(account, bookId);
  const adapter = await adapterForAddressBook(account);
  await adapter.delete(bookId, contactId);
  await forgetLists(workspaceId);
  return { bookId, contactId };
}

export async function primaryBookId(account: ResolvedAddressBook): Promise<string> {
  const { books } = await listBooksAcross([account]);
  const visible = books.filter((b) => b.visible && !b.readOnly);
  const book = visible.find((b) => b.primary) ?? visible[0];
  if (!book) throw new Error("This address book shows no writable book in this workspace");
  return book.id;
}
