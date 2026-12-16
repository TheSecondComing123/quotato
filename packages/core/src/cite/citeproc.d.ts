// The slice of citeproc-js 2.5.0 that render.ts uses; the package ships no types.
declare module 'citeproc' {
  interface Engine {
    setOutputFormat(format: string): void;
    updateItems(ids: string[]): void;
    makeBibliography(section?: {
      select?: { field: string; value: string }[];
      include?: { field: string; value: string }[];
    }): [{ entry_ids: string[][] }, string[]] | false;
    makeCitationCluster(cites: { id: string; position: number; locator?: string; label?: string }[]): string;
  }
  const CSL: {
    Engine: new (
      sys: { retrieveLocale(lang: string): unknown; retrieveItem(id: string): unknown },
      style: unknown,
      lang: string,
      forceLang: boolean,
    ) => Engine;
    Output: { Formats: Record<string, Record<string, unknown>> };
    getAmbiguousCite: (...args: unknown[]) => string;
  };
  export default CSL;
}
