// These checks see literals only: a value the compiler knows only as `string` or `number` passes them,
// and the checks at run time catch it.

export interface Problem<M extends string> {
  readonly problem: M;
}

export type NonEmptyReason<W extends string> = W extends ""
  ? "hopwalk: give a reason, not an empty text"
  : W;

/** The whole numbers from 1 to `Most`. */
type UpTo<
  Most extends number,
  Count extends 0[] = [0],
  Found = never,
> = Count["length"] extends Most
  ? Found | Most
  : UpTo<Most, [...Count, 0], Found | Count["length"]>;
/** `S` when it can be the size of a network with up to `Most` bits, and otherwise a type that no number fits. */
export type NetworkSize<S extends number, Most extends number> = number extends S
  ? S
  : S extends UpTo<Most>
    ? S
    : Problem<`hopwalk: a size is a whole number from 1 to ${Most}`>;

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
