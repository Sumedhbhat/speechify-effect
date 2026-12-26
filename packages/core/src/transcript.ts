export interface Transcript {
  readonly committed: string;
  readonly tentative: string;
}

export const fullText = ({ committed, tentative }: Transcript) => (committed + tentative).trim();
