// Public, non-sensitive configuration. Database settings (platform_settings) override these.
// The Supabase publishable (anon) key is safe to expose: Row Level Security protects all data.
export const SITE = {
  brand: "AI Pitch & Beyond",
  tagline: "More than an event. A network of opportunities.",
  secondaryTagline: "Discover. Connect. Collaborate.",
  siteUrl: "https://aipitchandbeyond.com",
  // Public contact address. Leave empty until a real inbox exists: the site then hides it and links to the contact
  // form instead. Can also be set (and overridden) in the database: platform_settings.contact_email.
  contactEmail: "",
  defaultCity: "boston",
  defaultTimezone: "America/New_York",
  supabase: {
    // Production project. Empty url = static preview mode.
    url: "https://dattdlihrzfntmuqtjgx.supabase.co",
    // PUBLISHABLE key only (safe in the browser: Row Level Security decides what it can read). Never put the
    // secret / service_role key here.
    publishableKey: "sb_publishable_m_O19ewKDsHcI__2ep4Ebw_xGrSvBmH"
  },
  // Optional passkeys (Face ID, Touch ID, Windows Hello…) through Supabase Auth. Keep false until passkeys are turned
  // on in Supabase (Authentication → Sign In / Providers → Passkeys, relying party aipitchandbeyond.com): it shows the
  // "Sign in with a passkey" button and the Passkeys settings on the dashboard. See SETUP.md.
  passkeys: true,
  // Optional Cloudflare Turnstile site key (public). Set together with the TURNSTILE_SECRET function secret.
  turnstileSiteKey: "",
  social: {
    instagram: "https://www.instagram.com/ai_businessmindset/reels/",
    tiktok: "https://www.tiktok.com/@ai.business.minds",
    youtube: "https://www.youtube.com/@ai.businessmindset",
    linkedin: "https://www.linkedin.com/company/ai-pitch-beyond/"
  },
  // VIP membership terms. The database setting platform_settings.vip_offer (Admin → VIP Club → Offer and price) is the
  // source of truth; these values are only the fallback for static preview mode and must match it.
  vip: { complimentaryUntil: "2027-06-01", monthlyPriceCents: 499, currency: "USD", timezone: "America/New_York" },
  // Media page: videos shown if the database can't be reached (Admin → Media manages the live choice). The three latest
  // full-length interviews as of 1 December 2026, newest first; the page replaces them automatically as new ones appear.
  media: { defaultVideos: [
    { video_id: "iFRvtWEwZfY", title: "Can AI Grade Better Than Teachers? | The Future of Education w/ Jack Tran - Co-founder of GraideMind" },
    { video_id: "sa6hGksnxlU", title: "AGENCY BEFORE AGENTS | Why Human Agency Matters More Than AI Agents | Thena Founder Priya" },
    { video_id: "N2japLcXHxo", title: "Building, Investing & Winning in the AI Era | Paul Rios on Startup Success" }] },
  // 2027 international expansion roadmap (homepage). The database is the source of truth: cities rows with
  // show_on_roadmap (a market is a city, or a country-level target until an admin confirms a city), platform_settings.roadmap
  // (visible, target), managed in Admin → Partners → Roadmap. These values are only the preview fallback and mirror
  // migrations 29, 30 and 33. Every market except Boston is a TARGET, never presented as operating.
  roadmap: {
    visible: true, target: "December 2027",
    quarters: { 1: "Foundation", 2: "Expansion", 3: "Growth", 4: "Global Reach" },
    markets: [
      { slug: "boston", name: "Boston", country: "US", level: "city", quarter: 1, month: 1, status: "founding", lat: 42.3601, lon: -71.0589 },
      { slug: "houston", name: "Houston", country: "US", level: "city", quarter: 1, month: 2, status: "planned", lat: 29.7604, lon: -95.3698 },
      { slug: "new-york", name: "New York City", country: "US", level: "city", quarter: 1, month: 3, status: "planned", lat: 40.7128, lon: -74.006 },
      { slug: "washington-dc", name: "Washington DC", country: "US", level: "city", quarter: 2, status: "planned", lat: 38.9072, lon: -77.0369 },
      { slug: "chicago", name: "Chicago", country: "US", level: "city", quarter: 2, status: "planned", lat: 41.8781, lon: -87.6298 },
      { slug: "miami", name: "Miami", country: "US", level: "city", quarter: 3, status: "planned", lat: 25.7617, lon: -80.1918 },
      { slug: "austin", name: "Austin", country: "US", level: "city", quarter: 3, status: "planned", lat: 30.2672, lon: -97.7431 },
      { slug: "dallas", name: "Dallas", country: "US", level: "city", quarter: 3, status: "planned", lat: 32.7767, lon: -96.797 },
      { slug: "seattle", name: "Seattle", country: "US", level: "city", quarter: 4, status: "planned", lat: 47.6062, lon: -122.3321 },
      { slug: "los-angeles", name: "Los Angeles", country: "US", level: "city", quarter: 4, status: "planned", lat: 34.0522, lon: -118.2437 },
      { slug: "san-francisco", name: "San Francisco", country: "US", level: "city", quarter: 4, status: "planned", lat: 37.7749, lon: -122.4194 },
      { slug: "germany", name: "Germany", country: "DE", level: "country", quarter: 1, month: 2, status: "planned" },
      { slug: "north-macedonia", name: "North Macedonia", country: "MK", level: "country", quarter: 1, month: 3, status: "planned" },
      { slug: "united-kingdom", name: "United Kingdom", country: "GB", level: "country", quarter: 2, status: "planned" },
      { slug: "netherlands", name: "Netherlands", country: "NL", level: "country", quarter: 3, status: "planned" },
      { slug: "slovenia", name: "Slovenia", country: "SI", level: "country", quarter: 4, status: "planned" }
    ]
  },
  analytics: { enabled: false, provider: "", siteId: "" },
  features: {
    ticketing: false,   // stays off until an admin confirms date + venue
    vipClub: true,
    directory: true,
    beyondConnections: true,
    multiCity: false,
    media: true
  }
};

// Used only when Supabase is not configured (static preview). Mirrors seed.sql plus migration 27 (Beyond Connections
// themes keep their original slugs so existing links keep working).
const RAW = [
  ["2027-01","AI Pitch Night","AI Beyond the Hype"],
  ["2027-02","AI Pitch Night","AI Agents: The Digital Workforce"],
  ["2027-03","AI Pitch Night","The One-Person Startup"],
  ["2027-04","AI Pitch Night","Reinventing Education with AI"],
  ["2027-04","Beyond Connections","Find Your Next Co-Founder","2027-04-find-your-next-collaborator",
   "For founders looking for a co-founder or first teammates, and for people ready to build something together."],
  ["2027-05","AI Pitch Night","AI and the Future of Healthcare"],
  ["2027-05","Beyond Connections","Founders Meet Investors","2027-05-connect-across-industries",
   "Founders and people interested in early-stage investing meet in a relaxed setting to start real conversations."],
  ["2027-06","AI Pitch Night","Beyond Software: AI & Robotics"],
  ["2027-06","Beyond Connections","AI Meets Business","2027-06-meet-your-next-co-founder",
   "Business leaders and AI practitioners explore where AI can create real value, and who to build it with."],
  ["2027-07","AI Pitch Night","Small Business. Big AI."],
  ["2027-07","Beyond Connections","Talent Meets Opportunity","2027-07-business-meets-technology",
   "Professionals exploring their next move meet startups and teams that are growing."],
  ["2027-08","AI Pitch Night","The AI Creator Economy"],
  ["2027-08","Beyond Connections","From Ideas to Partnerships","2027-08-build-your-personal-brand",
   "Bring an idea or a need and leave with people who can help move it forward."],
  ["2027-09","AI Pitch Night","Money Meets AI"],
  ["2027-09","Beyond Connections","The Entrepreneur Exchange","2027-09-founders-meet-investors",
   "Founders and operators trade experience, contacts and practical advice."],
  ["2027-10","AI Pitch Night","Can We Trust AI?"],
  ["2027-10","Beyond Connections","AI Builders & Business Leaders","2027-10-building-trusted-networks",
   "People building with AI meet the leaders who want to put it to work."],
  ["2027-11","AI Pitch Night","The Future of Work"],
  ["2027-11","Beyond Connections","Growth, Sales & Strategy","2027-11-your-next-career-opportunity",
   "Founders and professionals focused on customers, revenue and the next stage of growth."],
  ["2027-12","AI Pitch Night","The Annual AI Gathering"],
  ["2027-12","Beyond Connections","Connections for 2028","2027-12-vip-appreciation-night",
   "Close the year by meeting the people you want to work with in 2028."]
];
export const slugify = s => s.toLowerCase().replace(/&/g,"and").replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");
const founding = m => m < "2027-04";
export const FALLBACK_EVENTS = RAW.map(([m,type,theme,slug,description],i)=>({
  id:`fallback-${i}`, slug: slug || `${m}-${slugify(theme)}`,
  planned_month:`${m}-01`, event_type:type, theme, description: description || null, city_name:"Boston, Massachusetts", city_slug:"boston", city_short:"Boston",
  starts_at:null, venue_name:null, time_label:null, logistics_published:false,
  status: i===0 ? "coming_soon" : "planned", registration_status:"waitlist",
  expected_attendance: type==="AI Pitch Night" ? 40 : null,
  startup_slots: type==="AI Pitch Night" ? "4–5" : null,
  // Preview prices mirror the database (admins change the real ones in Admin → Events). Founding Season has no VIP price:
  // VIP discounts never combine with Founding Season pricing.
  ticket_types: type==="AI Pitch Night"
    ? (founding(m)
      ? [{name:"General Admission",kind:"general",price_cents:2900,vip_price_cents:null},
         {name:"Startup Presenter",kind:"presenter",price_cents:5900,vip_price_cents:null}]
      : [{name:"General Admission",kind:"general",price_cents:4900,vip_price_cents:3900},
         {name:"Startup Presenter",kind:"presenter",price_cents:9900,vip_price_cents:null}])
    : [{name:"General Admission",kind:"general",price_cents:2900,vip_price_cents:1900}]
}));

// "What to Expect" when an event has none yet (preview mode, or before an admin writes one). No times, durations or
// schedules: those stay private until an admin confirms and publishes them.
export const DEFAULT_WHAT_TO_EXPECT = {
  "AI Pitch Night": "Discover innovative AI startups, hear directly from founders, explore emerging technologies, and participate in " +
    "interactive Q&A sessions. Connect with entrepreneurs, investors, industry professionals, and technology enthusiasts in an " +
    "environment designed to encourage meaningful conversations, collaboration, and new opportunities.\n\n" +
    "- Live startup presentations\n- Interactive Q&A with founders\n- AI innovation and emerging technologies\n" +
    "- Professional networking\n- Entrepreneurial connections\n- Collaboration and knowledge sharing",
  "Beyond Connections": "Meet with purpose. Connect with value.\n\n" +
    "Beyond Connections brings together founders, investors, entrepreneurs and professionals through facilitated networking, " +
    "targeted introductions and collaborative conversations. Find people who need what you offer — and offer what you need.\n\n" +
    "- Connection circles\n- Targeted professional introductions\n- Collaboration opportunities\n- Opportunity spotlights\n- Open networking"
};
