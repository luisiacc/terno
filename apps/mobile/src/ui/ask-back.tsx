import { useIsFocused, useNavigation, useRouter } from "expo-router";
import type { ReactNode } from "react";
import { Keyboard, View } from "react-native";
import { GestureDetector, GestureStateManager, usePanGesture } from "react-native-gesture-handler";
import { scheduleOnRN } from "react-native-worklets";
import { haptic } from "../lib/haptics";
import { mailAccount } from "../lib/mail-scope";
import { useMailbox } from "../lib/mailbox-context";
import { EDGE, START } from "./swipe-math";

/** Ask is a tab root, so iOS has no screen to pop. Only here does Back cross to Mail (plan 495). */
export function AskBack({ children }: { children: ReactNode }) {
  const navigation = useNavigation();
  const router = useRouter();
  const { which } = useMailbox();
  const back = () => {
    // A source or history may have opened between release and the JS callback.
    if (!navigation.isFocused()) return;
    Keyboard.dismiss();
    haptic.back();
    mailAccount.open(which);
    // Pop any search or mailbox left over the existing Inbox, keeping its list and Ask's draft.
    router.dismissTo("/mail");
  };
  const pan = usePanGesture({
    enabled: useIsFocused(),
    maxPointers: 1,
    activeOffsetX: START,
    failOffsetX: -8,
    failOffsetY: [-10, 10],
    onTouchesDown: (e) => {
      "worklet";
      // iOS applies hitSlop to every touch, which would hide a second finger outside the edge.
      if (e.numberOfTouches !== 1 || e.changedTouches[0]!.absoluteX > EDGE) GestureStateManager.fail(e.handlerTag);
    },
    onDeactivate: (e) => {
      "worklet";
      // iOS counts from activation. A flick needs some travel too, and pulling back cancels.
      const { translationX: x, translationY: y, velocityX: vx } = e;
      if (e.canceled || x <= Math.abs(y) || vx < -100) return;
      if (x >= 90 || (x >= 28 && vx >= 500)) scheduleOnRN(back);
    },
  });
  return (
    <GestureDetector gesture={pan}>
      <View style={{ flex: 1 }}>{children}</View>
    </GestureDetector>
  );
}
