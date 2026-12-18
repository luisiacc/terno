import { meetingLink } from "@terno/core";
import { expect, it } from "vitest";
import { meetingOf, outlookConference } from "./event-options";
import { descriptionFields, descriptionOf } from "./meeting";

it("recognizes conferencing hosts locally and keeps other HTTPS links generic", () => {
  expect(meetingLink(" meet.google.com/qwe ")).toMatchObject({ provider: "Google Meet", href: "https://meet.google.com/qwe" });
  expect(meetingLink("https://us02web.zoom.us/j/123?pwd=A%2Fb#join")?.provider).toBe("Zoom");
  expect(meetingLink("https://teams.microsoft.com/l/meetup-join/abc")?.provider).toBe("Microsoft Teams");
  for (const host of ["meet.google.com.example.org", "fakezoom.us", "teams.microsoft.com.test"]) {
    expect(meetingLink(host + "/foo")?.provider).toBeNull();
  }
  for (const value of ["", "http://zoom.us/j/123", "javascript:alert(1)", "https://zoom.us@other.test", "not a link"]) expect(meetingLink(value)).toBeNull();
});

it("round trips only a final meeting paragraph and preserves other links", () => {
  const detail = { notes: "Read https://example.org", meetingUrl: "https://us02web.zoom.us/j/123?pwd=A%2Fb#join" };
  const text = descriptionOf(detail)!;
  expect(descriptionFields(text.replaceAll("\n","\r\n"))).toEqual(detail);
  expect(descriptionFields(text + "\nMore")).toEqual({ notes: text + "\nMore" });
  expect(descriptionOf(descriptionFields(text))).toBe(text);
});

it("recognizes native Teams and Zoom conferences without trusting arbitrary conference domains", () => {
  const teams = "https://teams.microsoft.com/l/meetup-join/abc?context=a%2Fb";
  expect(outlookConference({ onlineMeeting: { joinUrl: teams } })).toBe(teams);
  const google = (uri: string) => ({ conferenceData: { entryPoints: [{ entryPointType: "video", uri }] } });
  expect(meetingOf(google("https://zoom.us/j/456"))).toBe("https://zoom.us/j/456");
  expect(meetingOf(google("https://zoom.us.invalid/j/456"))).toBeUndefined();
});
