export default function initialize(options: { locateFile: (name: string) => string }): Promise<{
  HEAPU8: Uint8Array;
  _malloc(bytes: number): number;
  _free(address: number): void;
  _normalize_rgba(address: number, width: number, height: number): number;
}>;

