import { create } from "zustand";

export const useDateReturn = create<{ go: (() => void) | null }>(() => ({ go: null }));
