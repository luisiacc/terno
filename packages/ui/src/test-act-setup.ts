// React 19 checks globalThis.IS_REACT_ACT_ENVIRONMENT inside act() calls across unit tests.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
