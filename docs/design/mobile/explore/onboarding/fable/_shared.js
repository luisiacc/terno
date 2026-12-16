// Shared by Fable's onboarding proposals: the pieces every flow repeats, filled in where a <div data-t="…"> stands.
// Call fill() at the end of <body> (before kit.js hydrates the icons).
const AIM = '<svg class="aim" viewBox="0 0 24 24"><path d="M4 12A8 8 0 0 1 12 4V12H4Z"/><path d="M12 12H20A8 8 0 0 1 12 20V12Z"/><circle cx="17.5" cy="6.5" r="1.85" fill="currentColor" stroke="none"/></svg>';

// where the reel's strip settles: its last thirteen rows, the seven that matter among six that don't (onboarding-sample.ts)
const STRIP = [
  ["Securo", "Your password was changed", null, 0],
  ["Lumio Energy", "Your statement is ready", 0, 1],
  ["Nomad Stays", "Hosts near you are offering deals", null, 1],
  ["Maya", "Dinner on Friday?", 1, 1],
  ["Daniel", "Launch date", 2, 1],
  ["Audiobox", "Your playlist of the week", null, 0],
  ["Lumio Energy", "Payment reminder: €184.20 due", 0, 1],
  ["Ledgerly", "Reminder: submit your timesheet", null, 0],
  ["Maya", "Re: Dinner on Friday?", 1, 1],
  ["Daniel", "Launch date: the 14th or the 21st?", 2, 1],
  ["Postcard", "Someone sent you a card", null, 1],
  ["Lumio Energy", "Final notice before late fee", 0, 1],
  ["Wanderly", "Your travel guide to Lisbon", null, 0],
];

const FEED = [
  { face: '<span class="avatar logo"><i data-i="bolt"></i></span>', small: '<span class="avatar logo"><i data-i="bolt"></i></span>', sent: "Pay <b>€184.20</b> to <b>Lumio Energy</b>", plain: "Pay €184.20 to <b>Lumio Energy</b>", w: "Was due yesterday", tone: "late" },
  { face: '<span class="avatar" data-c="4">M</span>', sent: "<b>Maya</b> asks if you can make dinner on Friday at 7:30", w: "Today", tone: "today" },
  { face: '<span class="avatar" data-c="7">D</span>', sent: "<b>Daniel</b> asks which launch date you want, the 14th or the 21st", w: "Since Dec 9", tone: "" },
];

const T = {
  /** the strip: s = rush | lit | fall; n = how many of the seven have lit (lit only) */
  strip({ s = "rush", n = "7" }) {
    let lit = 0;
    const rows = STRIP.map(([from, subject, slot, unread]) => {
      const matters = slot !== null;
      let cls = unread || matters ? "m u" : "m";
      if (s !== "rush") {
        if (matters && lit < +n) { cls = "m lit"; lit++; }
        else cls += s === "fall" ? " gone" : " dimmed";
      }
      return `<div class="${cls}"><b>${from}</b><span>${subject}</span></div>`;
    }).join("");
    return `<div class="strip ${s === "rush" ? "rush" : ""}">${rows}</div>`;
  },
  /** the three What matters rows; faint="1,2" dims rows (not yet resolved), done="1" ticks one off, only="0,2" keeps some */
  items({ faint = "", done = "", only = "" }) {
    const f = faint.split(","), d = done.split(","), o = only ? only.split(",") : null;
    return FEED.map((r, i) => (o && !o.includes(String(i)) ? "" : `<div class="item${f.includes(String(i)) ? " faint" : ""}${d.includes(String(i)) ? " done" : ""}">${r.face}<div class="t"><div class="sent">${r.sent}</div><div class="w ${r.tone}">${r.w}</div></div>${d.includes(String(i)) ? '<span class="tick"><i data-i="check"></i></span>' : ""}</div>`)).join("");
  },
  /** Maya's card: the summary and the two answers; pressed = the index pressed */
  card({ pressed = "" }) {
    return `<div class="ai-card"><p>Maya found a place by the river for Friday at 7:30 and is booking a table for six.</p><div class="pills"><span class="pill${pressed === "0" ? " pressed" : ""}">I’ll be there</span><span class="pill${pressed === "1" ? " pressed" : ""}">I can’t make it</span></div></div>`;
  },
  /** page 1 as it is today: three Inbox rows, the mark, Terno, the lede */
  terno({ dots = "2" }) {
    const row = (c, ini, from, date, subj, snip, unread) => `<div class="row${unread ? " unread" : ""}">${unread ? '<span class="ud unread-dot"></span>' : ""}<span class="avatar" data-c="${c}">${ini}</span><div class="main"><div class="l1"><span class="from">${from}</span><span class="date">${date}</span></div><div class="subj">${subj}</div><div class="snip" style="-webkit-line-clamp:1">${snip}</div></div></div>`;
    return `<div data-status></div><span class="skip">Skip</span>
    <div class="pic">${row(5, "PN", "Priya Nair", "9:12", "Halden renewal: contract and pricing", "Both changes are in the latest version. All that’s left is your signature.", 1)}${row(2, "JW", "Jonas Weber", "8:47", "Offsite in Lisbon: quote for 14 people", "I’ll send the revised quote with the terrace option tomorrow.", 1)}${row(6, "EK", "Elif Kaya", "Yesterday", "Brochure proofs", "The proofs are with the printer; you’ll have them Thursday.", 0)}</div>
    <div class="words" style="top:452px"><div class="mark">t</div><h2>Terno</h2><p>Every account in one Inbox, and your mail stays on your devices.</p></div>
    <div class="bar">${dots === "0" ? "" : `<div class="dots"><span class="on"></span>${"<span></span>".repeat(+dots - 1)}</div>`}<div class="cta">Continue</div></div>`;
  },
  /** Terno Pro (plan 421): title = "a|b"; the rows are always the sample's and say so */
  pro({ title = "43 unread.|3 need you.", pains = "1", lede = "Terno Pro reads your mail as it arrives and shows only what needs you, and by when." }) {
    const [a, b] = title.split("|");
    return `<div data-status></div><span class="back"><i data-i="chevron-left"></i></span>
    <div class="ptitle">${a}<span>${b}</span></div>
    <div class="plede">${lede}</div>
    <div class="pcard">
      <div class="prow"><span class="avatar logo"><i data-i="bolt"></i></span><span class="s">Pay €184.20 to <b>Lumio Energy</b></span><span class="w late">Was due yesterday</span></div>
      <div class="prow"><span class="avatar" data-c="5">PN</span><span class="s">Send <b>Priya</b> the signed Halden contract</span><span class="w">Tomorrow</span></div>
      <div class="prow"><span class="avatar" data-c="3">SL</span><span class="s"><b>Sara</b> asks for your October receipts</span><span class="w">Since Dec 9</span></div>
      <div class="sample">Sample mail</div>
    </div>
    ${pains === "1" ? `<div class="pains">
      <div><b>“I’ll send it tomorrow.” Then tomorrow comes.</b>Pro keeps every promise, yours and theirs, until it’s done.</div>
    </div>` : ""}
    <div class="dock">
      <div class="choice"><div class="on">Monthly</div><div>Yearly<small>Save $48.89</small></div></div>
      <div class="cta">Get Pro · $11.99 a month</div>
      <div class="terms">Terno Pro, $11.99 a month, renews automatically. Cancel anytime in your Apple Account’s subscriptions.</div>
      <div class="txt" style="margin-top:4px">Continue without Pro</div>
      <div class="txt md">Already have Pro?</div>
      <div class="txt sm"><span>Restore</span><span>Terms</span><span>Privacy</span></div>
    </div>`;
  },
  /** Add your mail, as it is today */
  addmail({ sample = "1" }) {
    const g = '<svg width="20" height="20" viewBox="0 0 48 48"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.6 13.3l7.9 6.1C12.4 13.7 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.7 6c4.5-4.2 6.9-10.3 6.9-17.7z"/><path fill="#FBBC05" d="M10.5 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.1C.9 16.6 0 20.2 0 24s.9 7.4 2.6 10.7l7.9-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.7-6c-2.2 1.5-5 2.3-8.2 2.3-6.3 0-11.6-4.2-13.5-10l-7.9 6.1C6.6 42.6 14.6 48 24 48z"/></svg>';
    const ms = '<svg width="18" height="18" viewBox="0 0 22 22"><rect width="10" height="10" fill="#F25022"/><rect x="12" width="10" height="10" fill="#7FBA00"/><rect y="12" width="10" height="10" fill="#00A4EF"/><rect x="12" y="12" width="10" height="10" fill="#FFB900"/></svg>';
    return `<div data-status></div><span class="back"><i data-i="chevron-left"></i></span>
    <div class="words" style="top:196px"><div class="mark lg">t</div><h2 style="margin-top:22px">Add your mail</h2><p>Choose where your email is. You can add more accounts later in Settings.</p></div>
    <div style="position:absolute;left:0;right:0;bottom:${sample === "1" ? 34 : 70}px;display:flex;flex-direction:column;gap:12px">
      <div class="brand-btn">${g} Continue with Google</div><div class="brand-btn">${ms} Continue with Microsoft</div><div class="brand-btn"><i data-i="envelope"></i> iCloud or other mail</div>
      ${sample === "1" ? '<div class="txt">Look around with sample mail</div>' : ""}
    </div>`;
  },
};

function fill() {
  for (const el of [...document.querySelectorAll("[data-t]")]) {
    const html = T[el.dataset.t](el.dataset);
    if (el.classList.contains("phone")) el.innerHTML = html;
    else el.outerHTML = html;
  }
}
