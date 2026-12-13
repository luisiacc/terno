// @vitest-environment jsdom
/** Plan 444: which sound a press makes, by what the element is. */
import { afterEach, describe, expect, it } from "vitest";
import { soundFor } from "./classify";

afterEach(() => document.body.replaceChildren());

function at(html: string, selector = "[data-hit]"): Element {
  document.body.innerHTML = html;
  return document.querySelector(selector)!;
}

describe("soundFor", () => {
  it("a button that says so taps; an icon inside it is the button", () => {
    expect(soundFor(at(`<button data-slot="button" data-ui-sound="button"><svg data-hit></svg></button>`))).toBe("button");
    // a trigger rendering a Button replaces data-slot (Codex critique #3): the sound attribute is what counts
    expect(soundFor(at(`<button data-slot="dropdown-menu-trigger" data-ui-sound="button" data-hit>More</button>`))).toBe("button");
  });

  it("anything else interactive clicks: rows, menu items, tabs, links, switches, plain buttons", () => {
    for (const html of [
      `<div role="listbox"><div role="option" data-hit>Ana · Lunch</div></div>`,
      `<div role="menu"><div role="menuitem"><span data-hit>Archive</span></div></div>`,
      `<div role="menuitemcheckbox" data-hit>Unread</div>`,
      `<div role="tab" data-hit>Inbox</div>`,
      `<a href="#x" data-hit>Open</a>`,
      `<button role="switch" data-hit></button>`,
      `<button type="button" data-hit>Inbox</button>`,
      `<input type="checkbox" data-hit>`,
    ]) expect(soundFor(at(html)), html).toBe("click");
  });

  it("a label's text sounds as its control: a checkbox clicks, a field or a disabled one is silent (code review of the press)", () => {
    expect(soundFor(at(`<label><button role="checkbox"></button><span data-hit>Work</span></label>`))).toBe("click");
    expect(soundFor(at(`<label for="c"><span data-hit>Work</span></label><input type="checkbox" id="c">`))).toBe("click");
    expect(soundFor(at(`<label><input type="checkbox" disabled><span data-hit>Work</span></label>`))).toBeNull();
    expect(soundFor(at(`<label><span data-hit>Name</span><input type="text"></label>`))).toBeNull();
  });

  it("text fields, disabled controls and plain content are silent", () => {
    for (const html of [
      `<input type="text" data-hit>`,
      `<textarea data-hit></textarea>`,
      `<div contenteditable="true"><p data-hit>Hello</p></div>`,
      `<button disabled data-ui-sound="button" data-hit>Send</button>`,
      `<button aria-disabled="true" data-hit>Send</button>`,
      `<div role="option" data-disabled data-hit>Gone</div>`,
      `<p data-hit>Just text</p>`,
      // a link in the composer's text: a plain click places the caret (Codex code review #6)
      `<div contenteditable="true"><p><a href="https://x.example" data-hit>x.example</a></p></div>`,
    ]) expect(soundFor(at(html)), html).toBeNull();
  });

  it("data-ui-sound decides: none silences everything under it, click and button name the sound", () => {
    expect(soundFor(at(`<div role="menuitem"><span data-ui-sound="none"><svg data-hit></svg></span></div>`))).toBeNull();
    expect(soundFor(at(`<div data-ui-sound="none"><button data-ui-sound="button" data-hit>Send</button></div>`))).toBeNull();
    expect(soundFor(at(`<div data-ui-sound="click" data-hit>Card</div>`))).toBe("click");
    expect(soundFor(at(`<button data-ui-sound="button" data-hit>New message</button>`))).toBe("button");
    // a value it doesn't know is no override: the element is what it is
    expect(soundFor(at(`<button data-ui-sound="loud" data-hit>Inbox</button>`))).toBe("click");
  });
});
