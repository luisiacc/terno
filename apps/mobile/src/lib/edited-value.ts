/**
 * Plan 385 §5 (Astra's review, 3): what an editor page holds, apart from React's renders. A change merges into the value
 * as it is now (never a render's older copy, which lost what was typed meanwhile), and a change that finishes later (a
 * picture made ready and kept) is applied only within the editing session that asked for it: one ended by the page
 * closing or by another device's version loaded in its place drops it.
 */
export class EditedValue<V> {
  private session = 0;

  constructor(private value: V) {}

  get current(): V {
    return this.value;
  }

  /** the value with `patch`, as it now is */
  change(patch: Partial<V>): V {
    this.value = { ...this.value, ...patch };
    return this.value;
  }

  /** another value in its place (another device's version): what was asked before it is dropped */
  replace(value: V): void {
    this.value = value;
    this.session++;
  }

  /** the page went: nothing asked before applies */
  end(): void {
    this.session++;
  }

  /**
   * For a change that finishes later: `live` says whether its session still is (asked before each step that would only
   * be wasted or wrong after it: an upload, a word on the page; Astra's code review of §5, 5), and `apply` makes the
   * change to the value as it is then, or is false once the session ended.
   */
  later(): Later<V> {
    const asked = this.session;
    const live = () => this.session === asked;
    return { live, apply: (patch) => (live() ? this.change(patch(this.value)) : false) };
  }
}

/** A change that finishes later, held to the editing session that asked for it */
export interface Later<V> {
  live(): boolean;
  apply(patch: (now: V) => Partial<V>): V | false;
}
