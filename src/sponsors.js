// Sponsor config. Add an entry to go live; remove it (or set active:false) to switch it off.
// Sponsors are always shown as "Sponsored", link with rel="sponsored nofollow noopener", and are counted at /go/<id>.
// Rules: https links only, no real-money gaming/betting advertisers, no prizes tied to play (needs owner approval).
// { id: "acme", name: "Acme", tagline: "One line, max 80 chars.", url: "https://acme.example/?utm_source=snl", logo: "/sponsors/acme.svg", active: true }
export const SPONSORS = [];
export const DEMO = { id: "demo", name: "Demo Sponsor", tagline: "A test sponsor used only in local testing.", url: "https://example.com/", logo: null, active: true };
export const PLACEHOLDER_ID = "slot";
