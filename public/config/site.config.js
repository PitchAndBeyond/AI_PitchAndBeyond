// Public, non-sensitive configuration. Database settings (platform_settings) override these.
// The Supabase publishable (anon) key is safe to expose: Row Level Security protects all data.
export const SITE = {
  brand: "AI Pitch & Beyond",
  tagline: "More than an event. A network of opportunities.",
  secondaryTagline: "Discover. Connect. Collaborate.",
  siteUrl: "https://ai-pitchandbeyond.pages.dev",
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
  // Optional Cloudflare Turnstile site key (public). Set together with the TURNSTILE_SECRET function secret.
  turnstileSiteKey: "",
  social: {
    instagram: "https://www.instagram.com/ai_businessmindset/reels/",
    tiktok: "https://www.tiktok.com/@ai.business.minds",
    youtube: "https://www.youtube.com/@ai.businessmindset",
    linkedin: "" // hidden until configured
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

// Used only when Supabase is not configured (static preview). Mirrors seed.sql.
const RAW = [
  ["2027-01","AI Pitch Night","AI Beyond the Hype"],
  ["2027-02","AI Pitch Night","AI Agents: The Digital Workforce"],
  ["2027-03","AI Pitch Night","The One-Person Startup"],
  ["2027-04","AI Pitch Night","Reinventing Education with AI"],
  ["2027-04","Beyond Connections","Find Your Next Collaborator"],
  ["2027-05","AI Pitch Night","AI and the Future of Healthcare"],
  ["2027-05","Beyond Connections","Connect Across Industries"],
  ["2027-06","AI Pitch Night","Beyond Software: AI & Robotics"],
  ["2027-06","Beyond Connections","Meet Your Next Co-Founder"],
  ["2027-07","AI Pitch Night","Small Business. Big AI."],
  ["2027-07","Beyond Connections","Business Meets Technology"],
  ["2027-08","AI Pitch Night","The AI Creator Economy"],
  ["2027-08","Beyond Connections","Build Your Personal Brand"],
  ["2027-09","AI Pitch Night","Money Meets AI"],
  ["2027-09","Beyond Connections","Founders Meet Investors"],
  ["2027-10","AI Pitch Night","Can We Trust AI?"],
  ["2027-10","Beyond Connections","Building Trusted Networks"],
  ["2027-11","AI Pitch Night","The Future of Work"],
  ["2027-11","Beyond Connections","Your Next Career Opportunity"],
  ["2027-12","AI Pitch Night","The Annual AI Gathering"],
  ["2027-12","Beyond Connections","VIP Appreciation Night"]
];
export const slugify = s => s.toLowerCase().replace(/&/g,"and").replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");
export const FALLBACK_EVENTS = RAW.map(([m,type,theme],i)=>({
  id:`fallback-${i}`, slug:`${m}-${slugify(theme)}`,
  planned_month:`${m}-01`, event_type:type, theme, city_name:"Boston, Massachusetts",
  starts_at:null, venue_name:null, time_label:null, logistics_published:false,
  status: i===0 ? "coming_soon" : "planned", registration_status:"waitlist",
  expected_attendance: type==="AI Pitch Night" ? 40 : null,
  startup_slots: type==="AI Pitch Night" ? "4–5" : null,
  ticket_types: type==="AI Pitch Night"
    ? [{name:"General Admission",price_cents:2900,planned_standard_cents:4900},
       {name:"Startup Presenter",price_cents:5900,planned_standard_cents:9900}]
    : []
}));

// "What to Expect" when an event has none yet (preview mode, or before an admin writes one). No times, durations or
// schedules: those stay private until an admin confirms and publishes them.
export const DEFAULT_WHAT_TO_EXPECT = {
  "AI Pitch Night": "Discover innovative AI startups, hear directly from founders, explore emerging technologies, and participate in " +
    "interactive Q&A sessions. Connect with entrepreneurs, investors, industry professionals, and technology enthusiasts in an " +
    "environment designed to encourage meaningful conversations, collaboration, and new opportunities.\n\n" +
    "- Live startup presentations\n- Interactive Q&A with founders\n- AI innovation and emerging technologies\n" +
    "- Professional networking\n- Entrepreneurial connections\n- Collaboration and knowledge sharing",
  "Beyond Connections": "Meet entrepreneurs, professionals and technology enthusiasts in an environment designed for meaningful " +
    "conversations, collaboration, knowledge sharing and new business opportunities.\n\n" +
    "- Professional networking\n- Meaningful conversations\n- Collaboration and knowledge sharing\n- New business opportunities"
};
