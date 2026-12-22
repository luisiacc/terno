// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { Time, TimeField } from "./time-field";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

it("says whether the time is whole once, whatever function it's given at each render (plan 531)", async () => {
  const said = vi.fn();
  let renders = 0;
  // as a caller that keeps both ends in one object: each answer draws it again, with a new function
  function Fields() {
    if (++renders > 20) throw new Error("it never rests");
    const [whole, setWhole] = useState({ start: false });
    return <TimeField aria-label={`Starts ${whole.start}`} value={new Time(9, 30)} onCompleteChange={(start) => {
      said(start);
      setWhole((was) => ({ ...was, start }));
    }} />;
  }
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<Fields />));
  expect(said.mock.calls).toEqual([[true]]);
  act(() => root.unmount());
  host.remove();
});
