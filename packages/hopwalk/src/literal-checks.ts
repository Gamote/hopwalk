// These checks see literals only: a name the compiler knows only as `string` passes them, and the
// checks at start catch it.

export interface Problem<M extends string> {
  readonly problem: M;
}

export type NonEmptyReason<W extends string> = W extends ""
  ? "hopwalk: give a reason, not an empty text"
  : W;

export type UnionToIntersection<U> = (U extends unknown ? (x: U) => void : never) extends (
  x: infer I,
) => void
  ? I
  : never;
export type Simplify<T> = { [K in keyof T]: T[K] } & {};

export type FirstDuplicate<
  Names extends readonly unknown[],
  Seen = never,
> = Names extends readonly [infer First, ...infer Rest]
  ? [First] extends [never]
    ? FirstDuplicate<Rest, Seen>
    : First extends Seen
      ? First
      : FirstDuplicate<Rest, Seen | First>
  : never;

export type UniqueList<L extends readonly string[]> = [FirstDuplicate<L>] extends [never]
  ? unknown
  : Problem<`hopwalk: ${FirstDuplicate<L> & string} is declared twice`>;
