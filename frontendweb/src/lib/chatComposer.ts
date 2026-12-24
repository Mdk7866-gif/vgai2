import type { KeyboardEvent } from "react";

/** Keep composition and multiline input native. Holding Enter must never resend. */
export function handleChatEnter(event: KeyboardEvent<HTMLTextAreaElement>, send: () => void) {
  if (event.key !== "Enter" || event.shiftKey || event.altKey || event.nativeEvent.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  if (!event.repeat) send();
}
