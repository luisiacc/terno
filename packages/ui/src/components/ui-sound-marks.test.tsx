// @vitest-environment jsdom
/** Plan 444: every kind of button says it taps as a button (Codex critique #3, code review #5), and a caller can say otherwise. */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { Button } from "./button";
import { ButtonGroup, ButtonGroupItem } from "./button-group";
import { CloseButton } from "./close-button";
import { DropdownMenu, DropdownMenuTrigger } from "./dropdown-menu";
import { IconButton } from "./icon-button";
import { Toggle } from "./toggle";
import { Toolbar, ToolbarButton } from "./toolbar";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

let cleanup: (() => void) | null = null;
afterEach(() => cleanup?.());

it("Button, IconButton, a trigger rendering a Button, ButtonGroupItem, CloseButton, ToolbarButton and Toggle are buttons", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <>
        <Button data-testid="button">Save</Button>
        <IconButton data-testid="icon" label="Archive">
          <svg />
        </IconButton>
        <DropdownMenu>
          <DropdownMenuTrigger data-testid="trigger" render={<Button>More</Button>} />
        </DropdownMenu>
        <ButtonGroup>
          <ButtonGroupItem data-testid="group-item">Reply</ButtonGroupItem>
        </ButtonGroup>
        <CloseButton data-testid="close" />
        <Toolbar>
          <ToolbarButton data-testid="toolbar">B</ToolbarButton>
        </Toolbar>
        <Toggle data-testid="toggle">Bold</Toggle>
        <Button data-testid="quiet" data-ui-sound="none">Send</Button>
      </>,
    ),
  );
  cleanup = () => {
    act(() => root.unmount());
    host.remove();
  };
  for (const id of ["button", "icon", "trigger", "group-item", "close", "toolbar", "toggle"]) {
    expect(host.querySelector(`[data-testid=${id}]`)?.getAttribute("data-ui-sound"), id).toBe("button");
  }
  expect(host.querySelector("[data-testid=quiet]")?.getAttribute("data-ui-sound")).toBe("none");
});
