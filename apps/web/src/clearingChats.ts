import { create } from "zustand";

/**
 * Fork: `/clear` briefly has two chats, the old one and its empty replacement. The sidebar leaves
 * out the one listed here, so the chat seems to empty in place.
 */
export const useClearingChats = create<{ readonly hiddenKeys: ReadonlySet<string> }>(() => ({
  hiddenKeys: new Set(),
}));

export function swapHiddenChat(show: string | null, hide: string | null): void {
  useClearingChats.setState(({ hiddenKeys }) => {
    const next = new Set(hiddenKeys);
    if (show !== null) {
      next.delete(show);
    }
    if (hide !== null) {
      next.add(hide);
    }
    return { hiddenKeys: next };
  });
}
