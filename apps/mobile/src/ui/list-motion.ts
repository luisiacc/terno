import type { FlashListRef } from "@shopify/flash-list";
import { useCallback, useEffect, useRef, type RefObject } from "react";
import { LayoutAnimation, type LayoutAnimationConfig } from "react-native";
import { reducedNow } from "./reduce-motion";

/**
 * Rows leaving or coming back as the list closes or opens their gap: the rows below glide up (or down) and the one
 * coming back fades in, rather than the list jumping. Asked just before the change it animates (an act that takes rows
 * out, an Undo that brings them back), it arms the native layout animation for the next commit, on the UI thread, with
 * nothing per frame in JS. Each FlashList on screen first stops recycling for that render (`prepareForLayoutAnimationRender`,
 * which FlashList resets itself), so a cell isn't reused mid-glide. Reduce Motion: the change is instant.
 */
const LIST_CHANGE: LayoutAnimationConfig = {
  duration: 260,
  // on-screen movement: ease in and out; what comes and goes, a fade
  update: { type: LayoutAnimation.Types.easeInEaseOut },
  create: { type: LayoutAnimation.Types.easeOut, property: LayoutAnimation.Properties.opacity, duration: 200 },
  delete: { type: LayoutAnimation.Types.easeOut, property: LayoutAnimation.Properties.opacity, duration: 160 },
};

/** each mounted list's way to get ready for an animated render */
const lists = new Set<() => void>();

export function animateNextListChange(): void {
  if (reducedNow()) return;
  for (const prepare of lists) prepare();
  LayoutAnimation.configureNext(LIST_CHANGE);
}

/** A list whose rows can leave or come back: how it gets ready for an animated render, while it's mounted */
export function useListMotion(prepare: () => void): void {
  useEffect(() => {
    lists.add(prepare);
    return () => {
      lists.delete(prepare);
    };
  }, [prepare]);
}

/** A FlashList's ref that gets it ready for an animated render (no recycling for that render) */
export function useFlashListMotion<T>(): RefObject<FlashListRef<T> | null> {
  const ref = useRef<FlashListRef<T>>(null);
  useListMotion(useCallback(() => ref.current?.prepareForLayoutAnimationRender(), []));
  return ref;
}
