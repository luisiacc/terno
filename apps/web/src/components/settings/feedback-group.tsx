import { FEEDBACK_KINDS, feedbackRoom, type FeedbackKind } from "@terno/core/diag";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Input } from "@terno/ui/components/input";
import { Textarea } from "@terno/ui/components/textarea";
import { ToggleGroup, ToggleGroupItem } from "@terno/ui/components/toggle-group";
import { CircleCheck } from "@terno/ui/icons";
import { useEffect, useId, useRef } from "react";
import { FEEDBACK_AVAILABLE } from "~/lib/diag";
import { openLink } from "~/lib/open-link";
import { TERNO_LINKS } from "~/lib/terno-links";
import { canSendFeedback, editFeedback, feedbackAgain, leaveFeedback, submitFeedback, useFeedback } from "~/state/feedback";
import { findAttrs, PrivacyNote, SettingsGroup, SettingsRow } from "./parts";

const KIND_LABEL = { comment: "about.feedback.kind.comment", feature: "about.feedback.kind.feature", problem: "about.feedback.kind.problem" } as const satisfies Record<FeedbackKind, string>;
const PLACEHOLDER = { comment: "about.feedback.placeholder.comment", feature: "about.feedback.placeholder.feature", problem: "about.feedback.placeholder.problem" } as const satisfies Record<FeedbackKind, string>;

/** The counter shows only near the limit. */
const COUNT_FROM = 200;

/**
 * Plan 332: Settings → About → Feedback. A comment, a feature request or a problem, in the user's words, sent to the
 * team (Sentry's User Feedback) only by their Send. The draft is kept as they type (state/feedback.ts); a copy with
 * nowhere to send says so and points at GitHub instead of offering a form that can't work.
 */
export function FeedbackGroup() {
  const footer = <PrivacyNote title={t("ai.privacy")}>{t("about.feedback.footer")}</PrivacyNote>;
  if (!FEEDBACK_AVAILABLE) {
    return (
      <SettingsGroup title={t("about.feedback.title")} testId="feedback-group">
        <SettingsRow find={false} label={t("about.feedback.unavailable")} hint={t("about.feedback.unavailableHint")} testId="feedback-unavailable">
          {({ id: _id, "aria-labelledby": _l, ...a }) => (
            <Button {...a} {...findAttrs("about.feedback")} variant="outline" size="sm" onClick={() => openLink(TERNO_LINKS.newIssue)} data-testid="feedback-open-issue">
              {t("about.feedback.openIssue")}
            </Button>
          )}
        </SettingsRow>
      </SettingsGroup>
    );
  }
  return (
    <SettingsGroup title={t("about.feedback.title")} footer={footer} testId="feedback-group">
      <FeedbackForm />
    </SettingsGroup>
  );
}

function FeedbackForm() {
  const kind = useFeedback((s) => s.kind);
  const message = useFeedback((s) => s.message);
  const email = useFeedback((s) => s.email);
  const status = useFeedback((s) => s.status);
  const emailError = useFeedback((s) => s.emailError);
  const sentTo = useFeedback((s) => s.sentTo);
  const ids = { counter: useId(), emailError: useId(), error: useId() };
  const formRef = useRef<HTMLFormElement>(null);
  const messageRef = useRef<HTMLTextAreaElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const sentRef = useRef<HTMLDivElement>(null);
  /** where focus goes once the next state shows: the thank-you after a send from the form, the message after Send More */
  const focusNext = useRef<"sent" | "message" | null>(null);

  // leaving About ends a thank-you or an error it showed; a send on its way keeps going
  useEffect(() => leaveFeedback, []);

  useEffect(() => {
    const next = focusNext.current;
    // the thank-you takes focus only from the form it replaced (focus left on the page), never from wherever the user went meanwhile
    const lost = document.activeElement === null || document.activeElement === document.body;
    if (next === "sent" && status === "sent") {
      if (lost) sentRef.current?.focus({ preventScroll: true });
    } else if (next === "message" && status === "idle") messageRef.current?.focus({ preventScroll: true });
    else return;
    focusNext.current = null;
  }, [status]);

  useEffect(() => {
    if (emailError) emailRef.current?.focus({ preventScroll: true });
  }, [emailError]);

  if (status === "sent") {
    return (
      <div className="flex min-h-14 items-center gap-3 py-3" data-testid="feedback-sent">
        <CircleCheck aria-hidden className="size-4 shrink-0 self-start mt-0.5 text-success-ink" />
        <div ref={sentRef} tabIndex={-1} role="status" className="min-w-0 flex-1 outline-none">
          <p className="text-sm font-medium">{t("about.feedback.sent")}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">{sentTo ? t("about.feedback.sentReply", { email: sentTo }) : t("about.feedback.sentHint")}</p>
        </div>
        <Button
          {...findAttrs("about.feedback")}
          size="sm"
          variant="outline"
          onClick={() => {
            focusNext.current = "message";
            feedbackAgain();
          }}
          data-testid="feedback-more"
        >
          {t("about.feedback.more")}
        </Button>
      </div>
    );
  }

  const sending = status === "sending";
  const room = feedbackRoom(message, email);
  const ready = canSendFeedback({ kind, message, email });
  const error = status === "failed" ? t("about.feedback.failed") : status === "rate" ? t("about.feedback.rate") : null;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    // a second ⌘↩ while one is on its way changes nothing
    if (useFeedback.getState().status === "sending") return;
    // sent from the form, focus follows to the thank-you (Send, now busy, can't hold it)
    focusNext.current = formRef.current?.contains(document.activeElement) ? "sent" : null;
    void submitFeedback().then((s) => {
      if (s !== "sent" && focusNext.current === "sent") focusNext.current = null;
    });
  };
  // ⌘↩ (Ctrl+Enter off macOS) sends from either field, through the same submit; never mid-composition (an IME's Enter)
  const sendKey = (e: React.KeyboardEvent) => {
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    // a plain Enter in the address isn't a Send (the browser's implicit submit would be): only Send or ⌘↩ send
    if (!(e.metaKey || e.ctrlKey)) {
      if (e.currentTarget instanceof HTMLInputElement) e.preventDefault();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    formRef.current?.requestSubmit();
  };

  return (
    <form ref={formRef} noValidate onSubmit={submit} className="flex flex-col gap-3 py-3" data-testid="feedback-form">
      <ToggleGroup
        variant="segmented"
        aria-label={t("about.feedback.kinds")}
        value={[kind]}
        disabled={sending}
        onValueChange={(v: string[]) => v[0] && editFeedback({ kind: v[0] as FeedbackKind })}
        data-testid="feedback-kinds"
      >
        {FEEDBACK_KINDS.map((k) => (
          <ToggleGroupItem key={k} value={k} data-testid={`feedback-kind-${k}`}>
            {t(KIND_LABEL[k])}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <div>
        <Textarea
          {...findAttrs("about.feedback")}
          ref={messageRef}
          value={message}
          rows={3}
          readOnly={sending}
          aria-label={t("about.feedback.message")}
          aria-describedby={room < COUNT_FROM ? ids.counter : undefined}
          aria-invalid={room < 0 || undefined}
          placeholder={t(PLACEHOLDER[kind])}
          onChange={(e) => editFeedback({ message: e.target.value })}
          onKeyDown={sendKey}
          className="max-h-72 min-h-20 resize-none"
          data-testid="feedback-message"
        />
        {room < COUNT_FROM && (
          <p id={ids.counter} className={`mt-1 text-right text-xs tabular-nums ${room < 0 ? "text-destructive-ink" : "text-muted-foreground"}`} data-testid="feedback-counter">
            {room < 0 ? t("about.feedback.over", { count: -room }) : t("about.feedback.left", { count: room })}
          </p>
        )}
      </div>
      <div className="flex items-start gap-3">
        <div className="min-w-0 max-w-72 flex-1">
          <Input
            ref={emailRef}
            type="email"
            value={email}
            readOnly={sending}
            autoComplete="email"
            spellCheck={false}
            aria-label={t("about.feedback.email")}
            placeholder={t("about.feedback.email")}
            aria-invalid={emailError || undefined}
            aria-describedby={emailError ? ids.emailError : undefined}
            onChange={(e) => editFeedback({ email: e.target.value })}
            onKeyDown={sendKey}
            data-testid="feedback-email"
          />
          {emailError && (
            <p id={ids.emailError} role="alert" className="mt-1 text-xs text-destructive-ink" data-testid="feedback-email-error">
              {t("about.feedback.badEmail")}
            </p>
          )}
        </div>
        <Button type="submit" className="ml-auto" focusableWhenDisabled disabled={!ready} loading={sending} aria-describedby={error ? ids.error : undefined} data-testid="feedback-send">
          {t("about.feedback.send")}
        </Button>
      </div>
      {error && (
        <p id={ids.error} role="alert" className="text-xs text-destructive-ink" data-testid="feedback-error">
          {error}
        </p>
      )}
    </form>
  );
}
