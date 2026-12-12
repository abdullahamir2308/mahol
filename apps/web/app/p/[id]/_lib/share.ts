/** WhatsApp "click to chat" link that opens the share picker with the text prefilled. */
export function whatsappHref(message: string): string {
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}
