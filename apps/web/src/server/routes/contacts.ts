import "server-only";
import { ORPCError } from "@orpc/server";

import { assertBookVisible, resolveAddressBookAccount } from "@/contacts/aggregate";
import {
  bookCatalog,
  createContact,
  deleteContact,
  getContact,
  lookupSavedContacts,
  searchContacts,
  updateContact,
} from "@/ops/contacts";
import type { ContactValue } from "@/ops/records";
import type { ContactDto } from "@/server/schema";

import { addressBookSession } from "../middlewares/address-book-session";
import { workspaceSession } from "../middlewares/workspace-session";
import {
  addressBookScopeSchema,
  contactRefInputSchema,
  contactSchema,
  createContactInputSchema,
  createContactOutputSchema,
  listContactsInputSchema,
  listContactsOutputSchema,
  listSessionBooksOutputSchema,
  lookupContactsInputSchema,
  lookupContactsOutputSchema,
  successSchema,
  updateContactInputSchema,
} from "../schema";

function toContact(contact: ContactValue): ContactDto {
  const { addressBookId, email: _email, ...rest } = contact;
  return { ...rest, accountId: addressBookId };
}

function fail(err: unknown): ORPCError<"BAD_GATEWAY", unknown> {
  return new ORPCError("BAD_GATEWAY", { cause: err });
}

export const contactsRouter = {
  books: addressBookSession(addressBookScopeSchema)
    .output(listSessionBooksOutputSchema)
    .handler(async ({ context }) => {
      const { addressBook } = context;
      const { books, groups, errors } = await bookCatalog(addressBook.accounts, {
        workspaceId: addressBook.workspaceId,
        addressBookSlug: addressBook.addressBookSlug,
      });
      return { books, groups, errors: errors.length ? errors : undefined };
    }),

  list: addressBookSession(listContactsInputSchema)
    .output(listContactsOutputSchema)
    .handler(async ({ input, context }) => {
      const accounts = input.accountId
        ? [resolveAddressBookAccount(context.addressBook.accounts, input.accountId)]
        : context.addressBook.accounts;
      const { contacts, errors } = await searchContacts(accounts, {
        bookIds: input.bookIds,
        groupId: input.groupId,
        query: input.query,
        limit: input.max,
      });
      return { contacts: contacts.map(toContact), errors: errors.length ? errors : undefined };
    }),

  get: addressBookSession(contactRefInputSchema)
    .output(contactSchema)
    .handler(async ({ input, context }) => {
      try {
        return toContact(await getContact(context.addressBook.accounts, input));
      } catch (err) {
        throw fail(err);
      }
    }),

  create: addressBookSession(createContactInputSchema)
    .output(createContactOutputSchema)
    .handler(async ({ input, context }) => {
      const account = resolveAddressBookAccount(context.addressBook.accounts, input.accountId);
      assertBookVisible(account, input.bookId);
      try {
        const created = await createContact(
          account,
          context.addressBook.workspaceId,
          input.bookId,
          input.contact,
        );
        return {
          id: created.id,
          bookId: created.bookId,
          accountId: account.accountId,
          addressBookSlug: account.accountSlug,
        };
      } catch (err) {
        throw fail(err);
      }
    }),

  update: addressBookSession(updateContactInputSchema)
    .output(successSchema)
    .handler(async ({ input, context }) => {
      const account = resolveAddressBookAccount(context.addressBook.accounts, input.accountId);
      assertBookVisible(account, input.bookId);
      try {
        await updateContact(
          account,
          context.addressBook.workspaceId,
          input.bookId,
          input.contactId,
          input.contact,
        );
        return { success: true as const };
      } catch (err) {
        throw fail(err);
      }
    }),

  delete: addressBookSession(contactRefInputSchema)
    .output(successSchema)
    .handler(async ({ input, context }) => {
      const account = resolveAddressBookAccount(context.addressBook.accounts, input.accountId);
      assertBookVisible(account, input.bookId);
      try {
        await deleteContact(
          account,
          context.addressBook.workspaceId,
          input.bookId,
          input.contactId,
        );
        return { success: true as const };
      } catch (err) {
        throw fail(err);
      }
    }),

  lookup: workspaceSession(lookupContactsInputSchema)
    .output(lookupContactsOutputSchema)
    .handler(async ({ input, context }) => ({
      matches: await lookupSavedContacts(context.appUser.workspaceId, input.emails),
    })),
};
