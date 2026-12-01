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
  starts_at:null, venue_name:null, time_label:"6:00–9:00 PM",
  status: i===0 ? "coming_soon" : "planned", registration_status:"waitlist",
  expected_attendance: type==="AI Pitch Night" ? 40 : null,
  startup_slots: type==="AI Pitch Night" ? "4–5" : null,
  ticket_types: type==="AI Pitch Night"
    ? [{name:"General Admission",price_cents:2900,planned_standard_cents:4900},
       {name:"Startup Presenter",price_cents:5900,planned_standard_cents:9900}]
    : []
}));

// Standard AI Pitch Night agenda, used only in preview mode. Mirrors seed.sql; the database copy is editable per event.
export const FALLBACK_AGENDA = [
  ["6:00–6:25 PM","Registration and networking"],["6:25–6:35 PM","Opening remarks and sponsor recognition"],
  ["6:35–6:50 PM","Startup 1 and public Q&A"],["6:50–7:05 PM","Startup 2 and public Q&A"],
  ["7:05–7:20 PM","Startup 3 and public Q&A"],["7:20–7:35 PM","Refreshment break"],
  ["7:35–7:50 PM","Startup 4 and public Q&A"],["7:50–8:05 PM","Startup 5 and public Q&A"],
  ["8:05–8:20 PM","The Beyond Round"],["8:20–8:25 PM","VIP Club introduction and announcements"],
  ["8:25–9:00 PM","Professional networking"]
].map(([time_label,title],i)=>({ position:i+1, time_label, title }));
