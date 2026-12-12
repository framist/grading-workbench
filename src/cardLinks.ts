// A card is a bearer credential. Never navigate to a scanned URL or retain it in history.
function validCode(value: string): boolean {
  return /^GW-[0-9a-fA-F]{64}$/.test(value);
}

export function extractCard(url: URL): string | null {
  const fragment = new URLSearchParams(url.hash.slice(1));
  const codes = [...url.searchParams.getAll('card'), ...fragment.getAll('card')];
  if (!codes.length) return null;
  if (url.searchParams.has('card')) url.searchParams.delete('card');
  if (fragment.has('card')) {
    fragment.delete('card');
    url.hash = fragment.toString();
  }
  // The empty string signals an invalid or ambiguous link, distinct from no link.
  return codes.length === 1 && validCode(codes[0]) ? codes[0] : '';
}

export function readCardInput(input: string, origin: string): string | null {
  const text = input.trim();
  if (validCode(text)) return text;
  if (text.length > 2048 || !URL.canParse(text)) return null;
  const url = new URL(text);
  if (url.origin !== origin || url.username || url.password || !['http:', 'https:'].includes(url.protocol)) return null;
  return extractCard(url) || null;
}
