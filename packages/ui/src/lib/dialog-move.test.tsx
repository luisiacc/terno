// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { expect, it, vi } from "vitest"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@terno/ui/components/dialog"
import { clampSpot, focusNudge, overlayHeight } from "@terno/ui/lib/dialog-move"

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)

const sheet = { width: 820, height: 640 }

it("leaves the middle and anywhere inside alone", () => {
  const view = { width: 1400, height: 900 }
  expect(clampSpot({ x: 0, y: 0 }, sheet, view)).toEqual({ x: 0, y: 0 })
  expect(clampSpot({ x: 200, y: -100 }, sheet, view)).toEqual({ x: 200, y: -100 })
})

it("keeps a part in view on every side, and the top edge in the window", () => {
  const view = { width: 1400, height: 900 }
  // 120 px still showing at each side
  const right = clampSpot({ x: 9999, y: 0 }, sheet, view).x
  expect(view.width / 2 + right - sheet.width / 2).toBe(view.width - 120)
  const left = clampSpot({ x: -9999, y: 0 }, sheet, view).x
  expect(view.width / 2 + left + sheet.width / 2).toBe(120)
  // the top edge at the window's top, and 48 px above its bottom
  const up = clampSpot({ x: 0, y: -9999 }, sheet, view).y
  expect(view.height / 2 + up - sheet.height / 2).toBe(0)
  const down = clampSpot({ x: 0, y: 9999 }, sheet, view).y
  expect(view.height / 2 + down - sheet.height / 2).toBe(view.height - 48)
})

it("still moves in a window barely wider than the dialog", () => {
  const { x } = clampSpot({ x: 500, y: 0 }, sheet, { width: 860, height: 700 })
  expect(x).toBe(500)
})

it("a press in a portalled child doesn't move the dialog it bubbles to", async () => {
  const root = document.createElement("div")
  document.body.append(root)
  const mounted = createRoot(root)
  const capture = vi.fn()
  HTMLElement.prototype.setPointerCapture = capture
  await act(async () => mounted.render(
    <Dialog open>
      <DialogContent movable="unit-parent" data-testid="parent">
        <DialogHeader data-testid="parent-header"><DialogTitle>Parent</DialogTitle></DialogHeader>
        <Dialog open>
          <DialogContent data-testid="child"><DialogHeader data-testid="child-header"><DialogTitle>Child</DialogTitle></DialogHeader></DialogContent>
        </Dialog>
      </DialogContent>
    </Dialog>
  ))
  try {
    const press = (el: Element) => el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, pointerType: "mouse" }))
    await act(async () => { press(document.querySelector('[data-testid=child-header]')!) })
    expect(capture).not.toHaveBeenCalled()
    await act(async () => { press(document.querySelector('[data-testid=parent-header]')!) })
    expect(capture).toHaveBeenCalledOnce()
  } finally {
    await act(async () => mounted.unmount())
    root.remove()
  }
})

it("a press on the popup's own scrollbar scrolls, its margin drags", async () => {
  const root = document.createElement("div")
  document.body.append(root)
  const mounted = createRoot(root)
  const capture = vi.fn()
  HTMLElement.prototype.setPointerCapture = capture
  await act(async () => mounted.render(
    <Dialog open><DialogContent movable="unit-scroller" data-testid="scroller"><DialogTitle>Title</DialogTitle></DialogContent></Dialog>
  ))
  try {
    const popup = document.querySelector<HTMLElement>("[data-testid=scroller]")!
    // 400 × 300 inside, with a 12 px bar beyond that in both directions
    Object.defineProperty(popup, "clientWidth", { value: 400 })
    Object.defineProperty(popup, "clientHeight", { value: 300 })
    const press = (clientX: number, clientY: number) => act(async () => {
      popup.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, pointerType: "mouse", clientX, clientY }))
    })
    await press(405, 100)
    await press(100, 305)
    expect(capture).not.toHaveBeenCalled()
    await press(395, 295)
    expect(capture).toHaveBeenCalledOnce()
  } finally {
    await act(async () => mounted.unmount())
    root.remove()
  }
})

it("plan 366: on Windows a moved dialog's top stays below the window buttons' band; nowhere else is there one", () => {
  const wco = (visible: boolean) => ({ windowControlsOverlay: { visible, getTitlebarAreaRect: () => ({ height: 52 }) } })
  expect(overlayHeight(wco(true))).toBe(52)
  expect(overlayHeight(wco(false))).toBe(0)
  expect(overlayHeight({})).toBe(0)
  expect(overlayHeight(undefined)).toBe(0)
  // the box a dialog moves in is the window less the band, and the dialog is centred in it (--dialog-shift): dragged
  // all the way up, its top meets the band's bottom
  const sheet = { width: 400, height: 300 }
  const view = { width: 1200, height: 800 - 52 }
  const y = clampSpot({ x: 0, y: -9999 }, sheet, view).y
  expect(52 + view.height / 2 + y - sheet.height / 2).toBe(52)
})

it("plan 366: Tab to a control near the bottom moves nothing that's already in view; one under the band comes below it", () => {
  // Windows, 800 px tall with a 52 px band: the placing box is 748 px, but the window shows down to 800
  const seen = { width: 1200, top: 52, bottom: 800 }
  const at = (top: number, height = 30) => ({ left: 400, right: 600, top, bottom: top + height })
  // 760–790 sits below the placing box's 748 and is plainly in view: no move (the review's finding)
  expect(focusNudge(at(760), seen)).toEqual({ x: 0, y: 0 })
  // past the real bottom: back up to 8 px above it
  expect(focusNudge(at(790), seen)).toEqual({ x: 0, y: 800 - 8 - 820 })
  // under the buttons' band: down to 8 px below it
  expect(focusNudge(at(20), seen)).toEqual({ x: 0, y: 52 + 8 - 20 })
  // elsewhere there's no band: the window's top is the edge
  expect(focusNudge(at(20), { ...seen, top: 0 })).toEqual({ x: 0, y: 0 })
  expect(focusNudge({ left: -10, right: 50, top: 100, bottom: 130 }, seen)).toEqual({ x: 18, y: 0 })
})
