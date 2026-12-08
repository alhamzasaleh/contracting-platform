/**
 * How a project is named in lists and pickers: the client, then the project's own name when it has
 * one (owner, Dec 2026: one client with four projects — «تُحمّل على» showed his name four times).
 */
export const projectLabel = (client: string, title: string | null | undefined) => (title?.trim() ? `${client} · ${title.trim()}` : client);
