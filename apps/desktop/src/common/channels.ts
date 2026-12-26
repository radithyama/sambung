/** Kept free of other imports so that the preload script stays tiny. */
export const invokeChannel = (method: string) => `sambung:invoke:${method}`;
export const eventChannel = (event: string) => `sambung:event:${event}`;
