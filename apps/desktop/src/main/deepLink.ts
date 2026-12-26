export const LINK_SCHEME = 'sambung';

const MESSAGE_LINK =
  /^sambung:\/\/message\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/i;

export const messageLink = (messageId: string) => `${LINK_SCHEME}://message/${messageId}`;

/** Any web page can open these links, so nothing but a message id gets through. */
export function messageIdFromLink(link: string): string | null {
  return MESSAGE_LINK.exec(link)?.[1]?.toLowerCase() ?? null;
}

export function linkFromArguments(args: string[]): string | null {
  return args.find((arg) => arg.toLowerCase().startsWith(`${LINK_SCHEME}://`)) ?? null;
}
