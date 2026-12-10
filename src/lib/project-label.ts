import { ltr } from "@/lib/utils";

/**
 * How a project is named in lists and pickers: the client, then the project's own name when it has
 * one (owner, Dec 2026: one client with four projects — «تُحمّل على» showed his name four times).
 */
export const projectLabel = (client: string, title: string | null | undefined) => (title?.trim() ? `${client} · ${title.trim()}` : client);

/**
 * The project in a WhatsApp text to the client (owner, Dec 2026: «they don't know our numbering»):
 * its own name; our number only for a project that has none (the owner sees the text before sending).
 */
export const waProjectName = (title: string | null | undefined, number: string) => title?.trim() || ltr(number);
