/* maker-core runs on no particular page, so it has no DOM types; these are the parts of cancelling it
   uses, which every browser and Node have. A page that imports maker-core has its own, fuller ones. */
declare class AbortController { readonly signal: AbortSignal; abort(): void }
declare interface AbortSignal { readonly aborted: boolean; addEventListener(type: 'abort', listener: () => void, options?: { once?: boolean }): void }
