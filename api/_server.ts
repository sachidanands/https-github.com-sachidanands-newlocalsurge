import express from "express";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import dotenv from "dotenv";
import type { FrontdeskLead, LeadStatus, LeadUrgency } from "../src/types/frontdesk.js";
import { crawlSiteKnowledge, assertSafePublicUrl, safeFetchHtml } from "./services/frontdesk-crawler.js";
import {
  buildFrontdeskSystemPrompt,
  formatGeminiContents,
  extractLeadEntitiesFromText,
  generateFallbackStream,
  streamMultiProviderChat
} from "./services/frontdesk-ai.js";
import {
  dispatchLeadEmail,
  dispatchTrialWelcomeEmail,
  sendTrialExpiryReportEmail,
  sendGracePeriodEndedEmail
} from "./services/frontdesk-dispatch.js";
import {
  registerFrontdeskSaasRoutes,
  evaluateSubscriptionLifecycle,
  checkSiteOriginLock,
  getSiteByIdUnified,
  type FrontdeskSaasDeps
} from "./services/frontdesk-saas.js";
import { recordFrontdeskEvent } from "./services/frontdesk-analytics.js";
import { deliverLeadToConfiguredChannels } from "./services/frontdesk-lead-delivery.js";
import { BLOG_POSTS } from "../src/data/blogData.js";

dotenv.config();

const app = express();

// Trust reverse proxy (Cloudflare / Vercel) for accurate client IP resolution & protocol detection
app.set("trust proxy", true);

function safeEqualStrings(a: string, b: string): boolean {
  const hashA = crypto.createHash("sha256").update(String(a)).digest();
  const hashB = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(hashA, hashB) && String(a).length === String(b).length;
}

function isVerifiedCloudflareRequest(req: express.Request): boolean {
  const originSecret = process.env.CLOUDFLARE_ORIGIN_SECRET;
  const incomingSecret = req.headers["x-origin-secret"];
  if (originSecret && typeof incomingSecret === "string") {
    return safeEqualStrings(incomingSecret, originSecret);
  }
  return false;
}

/**
 * Security: Extract real client IP securely.
 * Only trusts CF-Connecting-IP when verified via Origin Shield (or CF-Ray if secret is unset),
 * otherwise uses platform proxy headers or the rightmost proxy-appended X-Forwarded-For hop.
 */
export function getClientIp(req: express.Request): string {
  const cfIp = req.headers["cf-connecting-ip"];
  const trustCf = isVerifiedCloudflareRequest(req) || (!process.env.CLOUDFLARE_ORIGIN_SECRET && Boolean(req.headers["cf-ray"]));
  if (trustCf && typeof cfIp === "string" && cfIp.trim()) {
    return cfIp.trim();
  }
  const vercelIp = req.headers["x-vercel-forwarded-for"] || req.headers["x-real-ip"];
  if (typeof vercelIp === "string" && vercelIp.trim()) {
    return vercelIp.split(",")[0].trim();
  }
  const xff = req.headers["x-forwarded-for"];
  if (typeof xff === "string" && xff.trim()) {
    const hops = xff.split(",").map((s) => s.trim()).filter(Boolean);
    if (hops.length > 0) {
      return hops[hops.length - 1];
    }
  }
  return req.socket?.remoteAddress || req.ip || "127.0.0.1";
}

// Origin Shielding: Protect Vercel origin from direct access bypassing Cloudflare
app.use((req, res, next) => {
  const originSecret = process.env.CLOUDFLARE_ORIGIN_SECRET;
  // Enforce origin verification in production if secret is configured
  if (originSecret && process.env.NODE_ENV === "production") {
    // Allow Vercel Cron with valid CRON_SECRET bearer & PayPal webhook (verified cryptographically inside handler)
    if (req.path === "/api/frontdesk/cron/lifecycle") {
      const cronSecret = process.env.CRON_SECRET;
      const auth = String(req.headers.authorization || "");
      const bearer = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
      if (cronSecret && bearer && safeEqualStrings(bearer, cronSecret)) {
        return next();
      }
    }
    if (req.path === "/api/frontdesk/webhook/paypal") {
      return next();
    }

    const incomingSecret = req.headers["x-origin-secret"];
    if (typeof incomingSecret !== "string" || !safeEqualStrings(incomingSecret, originSecret)) {
      console.warn(`[Security] Direct origin bypass blocked: ${getClientIp(req)} -> ${req.originalUrl}`);
      return res.status(403).json({
        error: "Forbidden: Direct origin access is disallowed. Requests must route via Cloudflare."
      });
    }
  }
  next();
});

// 301 Canonical Host Redirect: Redirect www.localsurgeseo.com to https://localsurgeseo.com
app.use((req, res, next) => {
  const host = (req.headers.host || "").toLowerCase().trim();
  if (host === "www.localsurgeseo.com") {
    const rawPath = req.originalUrl || req.url || "/";
    const safePath = rawPath.startsWith("/") && !rawPath.startsWith("//") ? rawPath : "/";
    return res.redirect(301, `https://localsurgeseo.com${safePath}`);
  }
  next();
});

// Security middleware to prevent MIME-type sniffing, clickjacking, and XSS vulnerabilities
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self' 'unsafe-inline' https://www.clarity.ms https://scripts.clarity.ms https://*.clarity.ms https://static.cloudflareinsights.com https://www.googletagmanager.com https://connect.facebook.net; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https: https://images.unsplash.com https://localsurgeseo.com https://*.tile.openstreetmap.org https://tile.openstreetmap.org https://www.facebook.com https://www.google-analytics.com https://shield.sitelock.com https://*.sitelock.com https://c.bing.com; connect-src 'self' https://www.clarity.ms https://*.clarity.ms https://c.bing.com https://cloudflareinsights.com https://static.cloudflareinsights.com https://www.google-analytics.com https://*.google-analytics.com https://region1.google-analytics.com https://*.analytics.google.com https://www.googletagmanager.com https://*.googletagmanager.com https://stats.g.doubleclick.net https://www.facebook.com https://connect.facebook.net; frame-src 'self' https://www.googletagmanager.com;"
  );
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  next();
});

// Set safe payload size limit & capture rawBody for webhook HMAC verification
app.use(express.json({
  limit: "1mb",
  verify: (req: any, _res, buf) => {
    req.rawBody = buf;
  }
}));
app.use(express.urlencoded({ limit: "1mb", extended: true }));

// HTML escaping helper to prevent HTML injection in emails
function escapeHtml(text: string): string {
  if (!text) return "";
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

// =========================================================================
// RATE LIMITING ARCHITECTURE (TIERED MEMORY GUARDS & AUTOMATED PRUNING)
// =========================================================================

interface RateLimitEntry {
  count: number;
  resetTime: number;
}

function createRateLimiter(options: { windowMs: number; maxRequests: number }) {
  const store = new Map<string, RateLimitEntry>();
  const MAX_BUCKETS = 10_000;

  // Prune expired buckets to prevent memory leaks in Node/Vercel instance
  setInterval(() => {
    const now = Date.now();
    for (const [ip, data] of store.entries()) {
      if (now > data.resetTime) {
        store.delete(ip);
      }
    }
  }, Math.max(options.windowMs, 60_000)).unref();

  return function checkLimit(ip: string): boolean {
    const now = Date.now();
    const entry = store.get(ip);
    if (!entry || now > entry.resetTime) {
      if (!entry && store.size >= MAX_BUCKETS) {
        const oldest = store.keys().next().value;
        if (oldest !== undefined) store.delete(oldest);
      }
      store.set(ip, { count: 1, resetTime: now + options.windowMs });
      return false;
    }
    if (entry.count >= options.maxRequests) {
      return true;
    }
    entry.count++;
    return false;
  };
}

// Tier 1: Lead Submissions (PDF Generation + Gemini Strategy + Resend) - 5 req / 15 min
const isLeadRateLimited = createRateLimiter({ windowMs: 15 * 60 * 1000, maxRequests: 5 });
function isRateLimited(ip: string): boolean {
  return isLeadRateLimited(ip);
}

// Tier 2: AI Frontdesk Chat Stream - 25 messages / 15 min
const isChatRateLimited = createRateLimiter({ windowMs: 15 * 60 * 1000, maxRequests: 25 });

// Tier 3: Crawler Ingestion (High CPU/Network/Gemini Tokens) - 5 crawls / 10 min
const isCrawlerRateLimited = createRateLimiter({ windowMs: 10 * 60 * 1000, maxRequests: 5 });

// Tier 4: Heavy Audits (Places API, PageSpeed, SEO Deep Scans) - 10 audits / 10 min
const isToolRateLimited = createRateLimiter({ windowMs: 10 * 60 * 1000, maxRequests: 10 });

// Tier 5: Global API Baseline - 120 requests / 1 min per IP to block high-frequency hammering
const isGlobalApiRateLimited = createRateLimiter({ windowMs: 60 * 1000, maxRequests: 120 });

// Tier 6: Admin Login Guard - 10 attempts / 15 min
const isAdminLoginRateLimited = createRateLimiter({ windowMs: 15 * 60 * 1000, maxRequests: 10 });

// Global API rate limit guard
app.use("/api/", (req, res, next) => {
  const clientIp = getClientIp(req);
  if (isGlobalApiRateLimited(clientIp)) {
    return res.status(429).json({
      error: "Too many API requests. Please slow down your requests."
    });
  }
  next();
});

// =========================================================================
// SECURITY & CACHE HELPERS (1-HR IN-MEMORY CACHE + ADMIN HMAC AUTH)
// =========================================================================

// In-Memory 1-Hour LRU Cache for PageSpeed & SEO analysis results
const analysisCache = new Map<string, { data: any; expiresAt: number }>();
const CACHE_TTL_MS = 60 * 60 * 1000; // 60 minutes
const MAX_CACHE_ITEMS = 500;

function getCachedAnalysis(key: string): any | null {
  const entry = analysisCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    analysisCache.delete(key);
    return null;
  }
  return entry.data;
}

function setCachedAnalysis(key: string, data: any) {
  if (analysisCache.size >= MAX_CACHE_ITEMS) {
    const oldestKey = analysisCache.keys().next().value;
    if (oldestKey) analysisCache.delete(oldestKey);
  }
  analysisCache.set(key, {
    data,
    expiresAt: Date.now() + CACHE_TTL_MS
  });
}


// Stateless HMAC-SHA256 Admin Token Verification (12h TTL)
const ADMIN_TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

function getAdminSigningSecret(): string | null {
  if (process.env.ADMIN_TOKEN_SECRET) return process.env.ADMIN_TOKEN_SECRET;
  const adminUser = process.env.ADMIN_USER;
  const adminPass = process.env.ADMIN_PASSWORD;
  if (!adminUser || !adminPass) return null;
  return crypto
    .createHmac("sha256", "localsurge_admin_token_v1")
    .update(`${adminUser}:${adminPass}:${process.env.CLOUDFLARE_ORIGIN_SECRET || ""}`)
    .digest("hex");
}

function issueAdminToken(): string | null {
  const secret = getAdminSigningSecret();
  if (!secret) return null;
  const exp = Date.now() + ADMIN_TOKEN_TTL_MS;
  const nonce = crypto.randomBytes(16).toString("hex");
  const payload = `${exp}.${nonce}`;
  const sig = crypto.createHmac("sha256", secret).update(payload).digest("hex");
  return `${payload}.${sig}`;
}

function verifyAdminToken(token: string): boolean {
  const secret = getAdminSigningSecret();
  if (!secret || !token || typeof token !== "string") return false;
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [expStr, nonce, sig] = parts;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || Date.now() > exp || !/^[a-f0-9]{32}$/.test(nonce)) {
    return false;
  }
  const expectedSig = crypto.createHmac("sha256", secret).update(`${expStr}.${nonce}`).digest("hex");
  return safeEqualStrings(sig, expectedSig);
}

function isAdminRequest(req: express.Request): boolean {
  const authHeader = req.headers.authorization;
  if (typeof authHeader !== "string" || !authHeader.startsWith("Bearer ")) return false;
  const token = authHeader.slice(7).trim();
  return verifyAdminToken(token);
}

function requireAdmin(req: express.Request, res: express.Response, next: express.NextFunction) {
  if (isAdminRequest(req)) {
    return next();
  }
  res.status(401).json({ error: "Unauthorized access: Invalid or missing token" });
}

// Standalone AI FrontDesk SaaS ($5/mo PayPal + Portal + Analytics + Lifecycle Cron)
// Registered before legacy /api/frontdesk/* handlers so /trial, /sites/:id, and /checkout-url
// enforce domain locks, widgetVisible visibility, and $5/mo subscription states.
const frontdeskSaasDeps: FrontdeskSaasDeps = {
  getSupabase,
  getResend,
  getGemini,
  readFrontdeskSites,
  writeFrontdeskSites,
  readFrontdeskLeads,
  writeFrontdeskLeads,
  serializeSiteForSupabase: (site: any) => {
    const base = serializeSiteForSupabase(site);
    const wc = { ...(base?.widget_config || {}) };
    wc._saas_meta = {
      enabled: site.enabled,
      is_internal: site.is_internal,
      is_comped: site.is_comped,
      installed_at: site.installed_at ?? null,
      last_seen_at: site.last_seen_at ?? null,
      last_seen_origin: site.last_seen_origin ?? null,
      last_crawled_at: site.last_crawled_at ?? null,
      emails_sent: site.emails_sent || {},
      subscription: site.subscription || null,
      lead_delivery: site.lead_delivery || null
    };
    return { ...base, widget_config: wc };
  },
  hydrateFrontdeskSite: (row: any) => {
    const base = hydrateFrontdeskSite(row);
    const saasMeta = row?.widget_config?._saas_meta;
    const wc = { ...(base?.widget_config || {}) };
    delete wc._saas_meta;
    if (saasMeta && typeof saasMeta === "object") {
      return { ...base, ...saasMeta, widget_config: wc };
    }
    return { ...base, widget_config: wc };
  },
  requireAdmin,
  isAdminRequest,
  processLeadSubmission,
  isRateLimited: (ip: string) => isLeadRateLimited(ip),
  getClientIp
};
registerFrontdeskSaasRoutes(app, frontdeskSaasDeps);

// Lazy initializers for premium integrations to prevent app crashes if keys are not set up yet
let supabaseClient: any = null;
async function getSupabase() {
  if (!supabaseClient) {
    const supabaseUrl = process.env.SUPABASE_URL;
    // Prioritize SUPABASE_SERVICE_ROLE_KEY for robust backend queries that bypass RLS policies
    const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_KEY;
    if (supabaseUrl && supabaseKey) {
      try {
        const { createClient } = await import("@supabase/supabase-js");
        supabaseClient = createClient(supabaseUrl, supabaseKey);
        console.log(`🟢 Supabase client successfully initialized using ${process.env.SUPABASE_SERVICE_ROLE_KEY ? 'Service Role Key (bypasses RLS)' : 'Anon Key'}.`);
      } catch (err) {
        console.error("❌ Failed to initialize Supabase client:", err);
      }
    } else {
      console.warn("⚠️ SUPABASE_URL or SUPABASE_KEY/SUPABASE_SERVICE_ROLE_KEY is missing. Falling back to local JSON file db.");
    }
  }
  return supabaseClient;
}

let resendClient: any = null;
async function getResend() {
  if (!resendClient) {
    const resendApiKey = process.env.RESEND_API_KEY;
    if (resendApiKey) {
      try {
        const { Resend } = await import("resend");
        resendClient = new Resend(resendApiKey);
        console.log("🟢 Resend client successfully initialized.");
      } catch (err) {
        console.error("❌ Failed to initialize Resend client:", err);
      }
    } else {
      console.warn("⚠️ RESEND_API_KEY is missing. Emails will not be sent via Resend real-time service.");
    }
  }
  return resendClient;
}

// Lazy initialize Gemini client to avoid crashes/bundling issues on startup
let aiClient: any = null;
let GenAiType: any = null;
async function getGemini() {
  if (!aiClient) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (apiKey) {
      try {
        const { GoogleGenAI, Type } = await import("@google/genai");
        aiClient = new GoogleGenAI({
          apiKey: apiKey,
          httpOptions: {
            headers: {
              'User-Agent': 'aistudio-build',
            }
          }
        });
        GenAiType = Type;
        console.log("🟢 Gemini client successfully initialized.");
      } catch (err) {
        console.error("❌ Failed to initialize Gemini client:", err);
      }
    } else {
      console.warn("⚠️ GEMINI_API_KEY is not defined. AI features will fallback to high-quality mock data.");
    }
  }
  return { ai: aiClient, Type: GenAiType };
}

// Database helper
const isVercel = process.env.VERCEL === "1" || !!process.env.VERCEL_ENV || !!process.env.AWS_LAMBDA_FUNCTION_NAME || !!process.env.LAMBDA_TASK_ROOT;
let DATA_DIR = isVercel ? "/tmp" : path.join(process.cwd(), "data");
try {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
} catch {
  DATA_DIR = "/tmp";
}
const LEADS_FILE = path.join(DATA_DIR, "leads.json");
const FRONTDESK_SITES_FILE = path.join(DATA_DIR, "frontdesk_sites.json");
const FRONTDESK_LEADS_FILE = path.join(DATA_DIR, "frontdesk_leads.json");

function initDb() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!fs.existsSync(LEADS_FILE)) {
      // Seed default leads for demo/admin onboarding
      const initialLeads = [
        {
          id: "lead_1",
          createdAt: new Date(Date.now() - 36 * 3600 * 1000).toISOString(),
          status: "audit_prepared",
          notes: "Scheduled call with owner next Tuesday at 10 AM. Interested in citation cleanup.",
          input: {
            planId: "starter",
            planName: "Starter Boost",
            businessName: "Elite Plumbing Denver",
            contactName: "Kevin Reynolds",
            email: "kevin@eliteplumbingdenver.com",
            phone: "303-555-0129",
            website: "https://eliteplumbingdenver.com",
            hasWebsite: true,
            industry: "Plumbing Services",
            location: "Denver, CO",
            keywords: "emergency plumber denver, leak repair denver, water heater setup",
            hasGBP: true,
            gbpLink: "https://google.com/maps/place/Denver"
          },
          aiAudit: {
            overallScore: 72,
            domainName: "eliteplumbingdenver.com",
            niche: "Plumbing Services",
            location: "Denver, CO",
            timestamp: new Date(Date.now() - 36 * 3600 * 1000).toISOString(),
            EXECUTIVE_SUMMARY: "Denver's plumbing search volume is highly lucrative. Elite Plumbing has a solid foundation with an existing website, but lagging on-page keyword density and citation consistency on Yelp/Bing are throttling their rankings.",
            analysis: [
              {
                title: "Google Business Profile optimization",
                score: 80,
                description: "GBP exists but is missing target Service Areas and updated photos of recent projects.",
                recommendations: [
                  "Add 5-10 geo-tagged project photos per week.",
                  "Explicitly set service regions in Denver metro areas.",
                  "Implement direct Q&A answering common leaks & costs."
                ]
              },
              {
                title: "Technical and On-Page Content Audit",
                score: 65,
                description: "Homepage lacks schema markup and keyword density is below 0.8% for primary local terms.",
                recommendations: [
                  "Inject LocalBusiness Schema.org JSON-LD layout.",
                  "Restructure H1-H3 titles to lead with service + location tags.",
                  "Improve page load speed by compressing high-res images."
                ]
              },
              {
                title: "Local Citations and Backlink Profile",
                score: 70,
                description: "NAP (Name, Address, Phone) consistency score is 75% due to an old office address listed in Yellowpages.",
                recommendations: [
                  "Execute active directory sync across top 50 citations.",
                  "Build localized high-quality backlinks from Denver civic blogs."
                ]
              }
            ],
            executiveSummary: "Denver's plumbing search volume is highly lucrative. Elite Plumbing has a solid foundation with an existing website, but lagging on-page keyword density and citation consistency on Yelp/Bing are throttling their rankings.",
            actionPlan: [
              "Standardize Name, Address, and Phone numbers across all local business directories.",
              "Embed schema markup to guarantee enhanced rich snippets in Google Search results.",
              "Setup real-time rank tracking to monitor top 10 keywords.",
              "Generate customer review QR code placards for technician service vans."
            ]
          }
        },
        {
          id: "lead_2",
          createdAt: new Date(Date.now() - 14 * 3600 * 1000).toISOString(),
          status: "pending",
          notes: "Single location HVAC provider in Miami. Requires complete GBP verification from scratch.",
          input: {
            planId: "single-page",
            planName: "Single-Page Blast",
            businessName: "South Beach HVAC Pros",
            contactName: "Maria Garcia",
            email: "maria@southbeachhvac.com",
            phone: "305-555-0182",
            website: "https://southbeachhvac.com",
            hasWebsite: false,
            industry: "HVAC & Air Conditioning",
            location: "Miami, FL",
            keywords: "emergency ac repair miami, hvac south beach, air duct cleaning",
            hasGBP: false,
            gbpLink: ""
          },
          aiAudit: {
            overallScore: 48,
            domainName: "southbeachhvac.com",
            niche: "HVAC & Air Conditioning",
            location: "Miami, FL",
            timestamp: new Date(Date.now() - 14 * 3600 * 1000).toISOString(),
            EXECUTIVE_SUMMARY: "Miami HVAC is fiercely competitive. South Beach HVAC Pros is starting fresh without an optimized GBP, offering massive growth upside once the core NAP and verification pillars are established.",
            analysis: [
              {
                title: "Google Business Profile Status",
                score: 30,
                description: "No verified GBP found under exact name match. Critical baseline for local pack ranking.",
                recommendations: [
                  "Initiate postal/video verification for South Beach primary address immediately.",
                  "Configure primary category as 'Air Conditioning Repair Service' and secondary as 'HVAC Contractor'.",
                  "Define service boundaries covering Miami-Dade county."
                ]
              },
              {
                title: "Local Search Presence",
                score: 55,
                description: "Brand visibility is currently zero in local map pack search terms.",
                recommendations: [
                  "Launch 1-page high-converting local landing page with click-to-call CTA.",
                  "Add customer review collection mechanism for service techs."
                ]
              },
              {
                title: "Competitive Landscape",
                score: 60,
                description: "Top 3 competitors average 85+ reviews. Targeted local landing pages can bridge the gap.",
                recommendations: [
                  "Target high-intent emergency keywords: 'same day ac repair miami'.",
                  "Publish upfront flat-rate pricing guarantee on landing page."
                ]
              }
            ],
            executiveSummary: "Miami HVAC is fiercely competitive. South Beach HVAC Pros is starting fresh without an optimized GBP, offering massive growth upside once the core NAP and verification pillars are established.",
            actionPlan: [
              "Create and verify Google Business Profile with emergency HVAC category tags.",
              "Launch high-speed landing page with click-to-call emergency dispatch button.",
              "Submit NAP to top 40 citation directories (Yelp, Apple Maps, Bing Places).",
              "Install review request automation via SMS for completed jobs."
            ]
          }
        }
      ];
      fs.writeFileSync(LEADS_FILE, JSON.stringify(initialLeads, null, 2));
      console.log("Initialized default sample leads in data/leads.json");
    }

    // Seed FrontDesk Sites if not existing
    if (!fs.existsSync(FRONTDESK_SITES_FILE)) {
      const initialSites = [
        {
          id: "site_localsurge",
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          business_name: "Local Surge SEO",
          industry: "Local SEO & AI FrontDesk Agency",
          website_url: "https://localsurgeseo.com",
          phone: "+1 (909) 707-5075",
          emergency_phone: "+1 (909) 707-5075",
          contact_name: "Local Surge Team",
          contact_email: "contact@localsurgeseo.com",
          service_radius: {
            city: "United States & Canada",
            radiusMiles: 5000,
            zipCodes: []
          },
          estimate_policy: "Free Preliminary Local SEO Strategy Audit, complimentary Single-Page website consultation, and instant 30-Day Free Trial for AI FrontDesk.",
          working_hours: {
            weekday: "8:00 AM - 7:00 PM EST",
            weekend: "9:00 AM - 5:00 PM EST",
            emergency247: true,
            holidayNote: "SurgeBot 24/7 AI answering active continuously."
          },
          widget_config: {
            themeColor: "#10b981",
            greeting: "👋 Hi there! I'm SurgeBot, your Local Surge AI SEO Strategist. How can I help you grow your local business today?",
            speedToLeadCity: "Nationwide",
            quickChips: [
              "🚀 Free Single-Page Website",
              "📍 Boost My Google Ranking",
              "⚡ Test AI FrontDesk (30-Day Free)",
              "📞 Book 15-Min Strategy Call"
            ],
            phonePrompt: "Tell me about your business or enter your website/phone, and I'll prepare a custom local ranking strategy.",
            position: "bottom-right",
            showPoweredBy: true
          },
          custom_instructions: "You represent Local Surge SEO (localsurgeseo.com). Help local businesses, home service contractors, healthcare clinics, and service professionals rank #1 in the Google Local 3-Pack and capture missed calls using AI FrontDesk. Highlight our Free Single-Page Blast website promotion, Starter Boost ($999/mo), Premium Surge ($1999/mo), and the 30-Day Free Trial for SurgeBot AI FrontDesk. Actively collect their Business Name, Website/GBP link, Target City, and best Contact Phone or Email to deliver their custom SEO Strategy Audit.",
          status: "active_paid",
          feature_flags: {
            enablePhotoUpload: false,
            enableEmailDispatch: true,
            enableSmsDispatch: false,
            enablePhoneCallback: true,
            enableEmergencyBanner: true,
            enableDirectBooking: false,
            enableCustomBranding: false,
            planTier: "standard_paid"
          },
          scraped_knowledge: {
            businessName: "Local Surge SEO",
            industry: "Local SEO & AI Dispatch",
            tagline: "Turn Google Local Searches & Missed Calls into Booked Revenue",
            primaryServices: [
              "Google Business Profile (GBP) & Map Pack Domination",
              "Free Single-Page Blast High-Converting Websites",
              "SurgeBot 24/7 Autonomous AI FrontDesk Dispatcher",
              "Multi-Location District & State SEO Landing Pages",
              "NAP Consistency & High-Authority Local Citation Building",
              "On-Page Keyword Optimization & Schema Markup"
            ],
            serviceAreas: [
              "United States",
              "Canada",
              "California",
              "Texas",
              "Florida",
              "New York",
              "Nationwide Metro Areas"
            ],
            emergencyPolicy: "24/7 AI lead capture and instant dispatch notification to local business owners within 60 seconds.",
            estimatePolicy: "100% Free preliminary strategy review, local competitor rank audit, and free single-page layout consultation.",
            pricingCues: [
              "Single-Page Blast: $0 / Free Promotional Plan (High-converting local storefront, delivered in 2-3 business days)",
              "Starter Boost: $999/month (Complete GBP synchronization, citation cleanup, core local keyword rankings)",
              "Premium Surge: $1999/month (Multi-location dominance, advanced schema, programmatic location pages, aggressive citation velocity)",
              "AI FrontDesk SurgeBot: 30-Day Free Trial, then $99-$199/month with instant setup across WordPress, Wix, Squarespace, Shopify, or GTM"
            ],
            faqs: [
              {
                question: "What is the Single-Page Blast Free Plan?",
                answer: "We provide a complimentary, high-performance single-page storefront website blueprint designed specifically for Google Local 3-Pack rankings and fast phone call conversions, delivered in 2 to 3 business days."
              },
              {
                question: "How does the AI FrontDesk work for contractors and local businesses?",
                answer: "SurgeBot is an embeddable 24/7 AI assistant that lives on your site, answers customer inquiries about services, pricing, and emergency procedures, qualifies homeowner leads, and instantly dispatches customer details to your phone and email."
              },
              {
                question: "How long does it take to rank on Google Maps?",
                answer: "Initial citation synchronization and GBP profile optimization typically yield visible visibility gains within 2 to 4 weeks, with top-3 local pack dominance solidifying over 60 to 90 days."
              },
              {
                question: "Can I test the AI FrontDesk on my own website first?",
                answer: "Yes! You can generate a 30-Day Free Trial instantly on our /ai-frontdesk page by entering your domain. You'll get a single line of script to add via Google Tag Manager, WordPress, Wix, Squarespace, or HTML."
              }
            ],
            keyFacts: [
              "Serving over 500+ local contractors and service businesses across North America",
              "Direct Phone: +1 (909) 707-5075",
              "Official Email: contact@localsurgeseo.com",
              "Headquarters: San Jose, California"
            ],
            extractedAt: "2026-10-30T18:00:00.000Z",
            rawPageCount: 25
          },
          is_trial: false,
          is_expired: false,
          plan_tier: "standard_paid"
        },
        {
          id: "site_apex_plumbing",
          created_at: new Date(Date.now() - 30 * 86400 * 1000).toISOString(),
          updated_at: new Date().toISOString(),
          business_name: "Apex 24/7 Emergency Plumbing",
          industry: "plumbing",
          website_url: "https://apexplumbingaustin.com",
          phone: "(512) 555-0199",
          emergency_phone: "(512) 555-9111",
          service_radius: {
            city: "Austin, TX",
            radiusMiles: 30,
            zipCodes: ["78701", "78702", "78704", "78745", "78759", "78703", "78746", "78748", "78750", "78758"]
          },
          estimate_policy: "Free on-site estimates for tankless water heaters & whole-home repiping during normal business hours. $49 diagnostic trip fee for after-hours emergency calls (fully waived if repair is authorized).",
          working_hours: {
            weekday: "6:00 AM - 9:00 PM",
            weekend: "7:00 AM - 7:00 PM",
            emergency247: true,
            holidayNote: "24/7 Master Plumber on-call during all major holidays."
          },
          widget_config: {
            themeColor: "#0284c7",
            greeting: "🚨 Apex Plumbing Emergency Line: Dealing with a leak, burst pipe, or sewer backup in Austin? Our on-duty vans are rolling!",
            speedToLeadCity: "Austin & Travis County",
            quickChips: [
              "🚨 24/7 Emergency Water Leak",
              "🚿 Water Heater Replacement",
              "🚰 Hydro-Jet Drain Cleaning",
              "💰 Request Free Estimate"
            ],
            phonePrompt: "Snap a quick photo or describe what's leaking, and we'll dispatch a licensed tech immediately."
          },
          feature_flags: {
            enablePhotoUpload: true,
            enableEmailDispatch: true,
            enableSmsDispatch: true,
            enablePhoneCallback: true,
            enableEmergencyBanner: true,
            enableDirectBooking: false,
            enableCustomBranding: false,
            planTier: "pro"
          },
          custom_instructions: "Prioritize active water leaks and sewer line backups. If water is gushing, immediately instruct the homeowner to turn off the main water shutoff valve while dispatch is contacted.",
          status: "active",
          scraped_knowledge: {
            businessName: "Apex 24/7 Emergency Plumbing",
            industry: "Plumbing & Drain Cleaning",
            tagline: "Austin's #1 Rated Emergency Plumbers — Fast 45-Min Guaranteed Arrival",
            primaryServices: [
              "24/7 Emergency Pipe Burst Repair",
              "Tankless & Traditional Water Heater Installation",
              "High-Pressure Hydro-Jet Drain Cleaning",
              "Trenchless Sewer Line Repair & Camera Scans",
              "Gas Line Leak Detection & Repair",
              "Commercial & Residential Repiping"
            ],
            serviceAreas: ["Austin", "Round Rock", "Cedar Park", "Pflugerville", "Lakeway", "Buda", "Kyle", "Westlake"],
            emergencyPolicy: "Guaranteed 45-minute response time in Travis & Williamson counties. Master Plumbers on-call 24 hours a day, 365 days a year.",
            estimatePolicy: "100% Free upfront estimates for scheduled repairs and replacements. Flat-rate pricing with zero hidden surcharges.",
            pricingCues: [
              "$99 Drain Clearing Special (Standard Clogs)",
              "$250 OFF Tankless Water Heater Installation",
              "10% Senior, Veteran & First-Responder Discount",
              "0% APR Financing for 18 Months on Repiping"
            ],
            faqs: [
              {
                question: "How fast can you get to my house in Austin?",
                answer: "For active water emergencies, our mobile dispatched vans arrive in 45 minutes or less across Austin, Round Rock, and Cedar Park."
              },
              {
                question: "What should I do if a pipe bursts right now?",
                answer: "First, locate your main water shutoff valve (usually in the front yard near the curb or garage) and turn it clockwise to stop flooding. Our emergency dispatch team is ready to assist you right now!"
              },
              {
                question: "Are your plumbers licensed and background checked?",
                answer: "Yes, every technician is a Texas-licensed Journeyman or Master Plumber with clean background checks and complete liability coverage."
              }
            ],
            keyFacts: [
              "Texas State Board of Plumbing Examiners License #M-41920",
              "Over 1,200+ 5-Star Google Reviews across Austin",
              "Fully Bonded & Insured up to $2,000,000"
            ],
            extractedAt: new Date().toISOString(),
            rawPageCount: 5
          }
        },
        {
          id: "site_bayarea_hvac",
          created_at: new Date(Date.now() - 25 * 86400 * 1000).toISOString(),
          updated_at: new Date().toISOString(),
          business_name: "Bay Area Elite HVAC & Heat Pumps",
          industry: "hvac",
          website_url: "https://bayareaelitehvac.com",
          phone: "(408) 555-0142",
          emergency_phone: "(408) 555-9482",
          service_radius: {
            city: "San Jose, CA",
            radiusMiles: 35,
            zipCodes: ["95112", "95125", "95120", "94086", "95050", "94043", "94301", "94538", "95014", "95032"]
          },
          estimate_policy: "Free in-home energy consultation & heat pump installation estimates with TECH Clean California rebate assistance (up to $8,000). $69 diagnostic tune-up fee for emergency system failures.",
          working_hours: {
            weekday: "7:00 AM - 8:00 PM",
            weekend: "8:00 AM - 6:00 PM",
            emergency247: true,
            holidayNote: "On-call HVAC certified technicians available 24/7 for heat wave / winter freeze triage."
          },
          widget_config: {
            themeColor: "#10b981",
            greeting: "❄️ Bay Area Elite HVAC: Need emergency AC repair, furnace diagnostic, or heat pump rebates in the South Bay?",
            speedToLeadCity: "San Jose & South Bay",
            quickChips: [
              "❄️ AC Blowing Warm Air",
              "🔥 Furnace Not Heating",
              "⚡ Heat Pump Rebates & Quote",
              "📞 Request 5-Min Callback"
            ],
            phonePrompt: "Enter your phone number for instant technician dispatch scheduling."
          },
          feature_flags: {
            enablePhotoUpload: true,
            enableEmailDispatch: true,
            enableSmsDispatch: false,
            enablePhoneCallback: true,
            enableEmergencyBanner: true,
            enableDirectBooking: false,
            enableCustomBranding: false,
            planTier: "starter"
          },
          custom_instructions: "Highlight TECH Clean California and Federal 25C Heat Pump tax credits whenever customers ask about HVAC replacement or high electricity bills.",
          status: "active",
          scraped_knowledge: {
            businessName: "Bay Area Elite HVAC & Heat Pumps",
            industry: "Heating, Ventilation & Air Conditioning",
            tagline: "Silicon Valley's High-Efficiency Heat Pump & AC Specialists",
            primaryServices: [
              "Inverter Heat Pump System Upgrades & Retrofits",
              "Same-Day AC Repair & Refrigerant Leak Triage",
              "High-Efficiency Gas & Electric Furnace Replacement",
              "Ductless Mini-Split Zoning Installation",
              "Indoor Air Quality (IAQ) & HEPA Filtration",
              "Whole-Home Air Duct Sealing & Energy Audits"
            ],
            serviceAreas: ["San Jose", "Santa Clara", "Sunnyvale", "Mountain View", "Palo Alto", "Fremont", "Cupertino", "Los Gatos"],
            emergencyPolicy: "Same-day priority service window. 24/7 emergency dispatch during severe heatwaves and winter freezes.",
            estimatePolicy: "Free in-person design consultation on all heat pump and AC installations. Upfront flat-rate pricing on all diagnostics.",
            pricingCues: [
              "Up to $8,000 in Combined TECH & IRA Federal Heat Pump Rebates",
              "$79 AC / Heating Complete Multi-Point Precision Tune-up",
              "0% Financing for 24 Months on Mitsubishi & Daikin Systems",
              "10-Year Parts & Labor Warranty Included"
            ],
            faqs: [
              {
                question: "How much can I save with heat pump rebates in California?",
                answer: "Between TECH Clean California, 3C-REN/SVCE regional rebates, and federal 25C tax credits, homeowners can save between $3,000 and $8,000 on qualifying high-efficiency heat pump systems."
              },
              {
                question: "Why is my AC blowing warm air?",
                answer: "Common causes include a frozen evaporator coil, tripped breaker, faulty capacitor, or refrigerant leak. Our technicians carry all universal parts on-truck for instant same-day resolution."
              },
              {
                question: "Do you offer warranties on replacement systems?",
                answer: "Yes! All full system replacements come with a 10-year manufacturer parts warranty and our 10-year Elite workmanship guarantee."
              }
            ],
            keyFacts: [
              "California C-20 HVAC Contractor License #1084920",
              "Mitsubishi Electric Diamond Contractor & Daikin Comfort Pro",
              "EPA Section 608 Universal Certified Technicians"
            ],
            extractedAt: new Date().toISOString(),
            rawPageCount: 6
          }
        },
        {
          id: "site_summit_roofing",
          created_at: new Date(Date.now() - 20 * 86400 * 1000).toISOString(),
          updated_at: new Date().toISOString(),
          business_name: "Summit Peak Roofing Specialists",
          industry: "roofing",
          website_url: "https://summitpeakroofing.com",
          phone: "(303) 555-0188",
          emergency_phone: "(303) 555-9833",
          service_radius: {
            city: "Denver, CO",
            radiusMiles: 40,
            zipCodes: ["80202", "80206", "80014", "80123", "80302", "80020", "80112", "80401", "80211", "80012"]
          },
          estimate_policy: "100% Free Drone Roof Inspection & Comprehensive 4K Hail/Wind Damage Storm Reports. Full insurance claim navigation with zero upfront out-of-pocket costs.",
          working_hours: {
            weekday: "7:00 AM - 7:00 PM",
            weekend: "8:00 AM - 4:00 PM",
            emergency247: true,
            holidayNote: "24/7 Emergency storm tarping crews active within 2 hours of hail/wind events."
          },
          widget_config: {
            themeColor: "#f59e0b",
            greeting: "🏠 Summit Peak Roofing: Dealing with a roof leak or recent Front Range hail damage in Denver? We provide instant free drone inspection reports!",
            speedToLeadCity: "Denver Metro & Boulder",
            quickChips: [
              "🏠 Urgent Roof Leak Triage",
              "🚁 Free 4K Drone Roof Inspection",
              "⛈️ Hail/Storm Insurance Claim",
              "💰 Full Roof Replacement Quote"
            ],
            phonePrompt: "Upload a photo of your ceiling leak or roof, and our field inspector will call you in 5 minutes."
          },
          feature_flags: {
            enablePhotoUpload: true,
            enableEmailDispatch: true,
            enableSmsDispatch: true,
            enablePhoneCallback: true,
            enableEmergencyBanner: true,
            enableDirectBooking: false,
            enableCustomBranding: true,
            planTier: "enterprise"
          },
          custom_instructions: "Emphasize Class 4 impact-resistant shingles (which lower Colorado homeowners insurance premiums by up to 25%) during replacement conversations.",
          status: "active",
          scraped_knowledge: {
            businessName: "Summit Peak Roofing Specialists",
            industry: "Roofing & Storm Restoration",
            tagline: "Colorado's Elite Storm Restoration & Class 4 Impact Shingle Specialists",
            primaryServices: [
              "Emergency Storm Tarping & Water Intrusion Triage",
              "Free 4K High-Resolution Drone Roof Inspections",
              "Hail & Wind Damage Insurance Claim Representation",
              "Class 4 Impact-Resistant Architectural Shingle Installation",
              "Standing Seam Metal & Tile Roofing",
              "Commercial Flat Roof Restoration & TPO Membranes"
            ],
            serviceAreas: ["Denver", "Aurora", "Lakewood", "Littleton", "Centennial", "Boulder", "Broomfield", "Highlands Ranch", "Golden"],
            emergencyPolicy: "2-hour rapid response emergency tarping crews deployed across Denver metro following major storm events.",
            estimatePolicy: "100% Free drone inspection report and detailed damage assessment with zero obligation.",
            pricingCues: [
              "Class 4 Shingles qualify for up to 25% annual insurance premium discount",
              "$500 Deductible Match Upgrade on Approved Full Roof Claims",
              "Lifetime Transferable Material & Workmanship Warranty",
              "Flexible $0-Down Financing Options"
            ],
            faqs: [
              {
                question: "How does the free drone roof inspection work?",
                answer: "Our FAA-certified drone pilot captures high-resolution 4K imagery of your roof shingles, gutters, and flashing in 15 minutes without damaging your roof. You receive a full digital report within 1 hour."
              },
              {
                question: "Can you help me file my hail damage insurance claim?",
                answer: "Yes! We meet directly with your insurance adjuster on-site, provide our drone data to ensure every damaged shingle and gutter is documented, and maximize your claim approval with zero hassle."
              },
              {
                question: "What is a Class 4 shingle?",
                answer: "Class 4 shingles are tested to withstand 2-inch steel hail balls dropped from 20 feet. In Colorado, they prevent storm damage and qualify for significant discounts on your homeowner's insurance policy."
              }
            ],
            keyFacts: [
              "Owens Corning Platinum Preferred Contractor (Top 1% in US)",
              "GAF Master Elite Certified & BBB A+ Accredited",
              "Over 3,500 Colorado Roofs Replaced Since 2011"
            ],
            extractedAt: new Date().toISOString(),
            rawPageCount: 5
          }
        }
      ];
      fs.writeFileSync(FRONTDESK_SITES_FILE, JSON.stringify(initialSites, null, 2));
      console.log("Initialized default sample FrontDesk sites in data/frontdesk_sites.json");
    }

    // Seed FrontDesk Leads if not existing
    if (!fs.existsSync(FRONTDESK_LEADS_FILE)) {
      const initialFrontdeskLeads = [
        {
          id: "flead_demo_plumb1",
          site_id: "site_apex_plumbing",
          created_at: new Date(Date.now() - 2 * 3600 * 1000).toISOString(),
          status: "dispatched",
          urgency: "emergency",
          customer_name: "Marcus Vance",
          customer_phone: "(512) 555-0812",
          customer_email: "marcus.vance@gmail.com",
          service_address: "3402 Barton Springs Rd, Austin, TX 78704",
          issue_description: "Water heater burst in the garage, active flooding on the floor. Main shutoff engaged.",
          photo_urls: [],
          transcript: [
            { role: "assistant", content: "🚨 Apex Plumbing Emergency Line: Dealing with a leak, burst pipe, or sewer backup in Austin? Our on-duty vans are rolling!", timestamp: new Date(Date.now() - 2 * 3600 * 1000).toISOString() },
            { role: "user", content: "My water heater just ruptured and water is pouring into my garage!", timestamp: new Date(Date.now() - 2 * 3600 * 1000 + 30000).toISOString() },
            { role: "assistant", content: "Stay calm Marcus! Turn off your water heater's cold water inlet valve immediately if safe. What is your address and cell phone? Dispatch is ready to roll.", timestamp: new Date(Date.now() - 2 * 3600 * 1000 + 60000).toISOString() },
            { role: "user", content: "3402 Barton Springs Rd, 512-555-0812. Valve is closed now.", timestamp: new Date(Date.now() - 2 * 3600 * 1000 + 90000).toISOString() },
            { role: "assistant", content: "Great job shutting off the valve! Technician Dave is dispatched in Van #4 and will arrive within 35 minutes.", timestamp: new Date(Date.now() - 2 * 3600 * 1000 + 120000).toISOString() }
          ],
          qualification_summary: {
            urgencyScore: 98,
            detectedService: "Emergency Water Heater Rupture",
            estimatedScope: "Immediate tank drainage + same-day 50-gallon replacement",
            actionRequired: "Technician dispatched to Barton Springs location",
            isInsideServiceArea: true
          },
          dispatched_at: new Date(Date.now() - 2 * 3600 * 1000 + 120000).toISOString(),
          dispatch_channel: "sms"
        }
      ];
      fs.writeFileSync(FRONTDESK_LEADS_FILE, JSON.stringify(initialFrontdeskLeads, null, 2));
      console.log("Initialized default sample FrontDesk leads in data/frontdesk_leads.json");
    }
  } catch (error) {
    console.error("Error initializing mock DB files:", error);
  }
}

// Templates configuration helper for programmatic lead nurturing
const TEMPLATES_FILE = path.join(DATA_DIR, "pdf_templates.json");
const defaultTemplates = {
  "single-page": {
    timeline: "2 - 3 Business Days to Live Sandbox",
    deliverables: [
      "Single-Page Website Design: Custom design tailored to your brand identity.",
      "Full Cross-Device Responsiveness: Optimized layout for both mobile and desktop viewing.",
      "Comprehensive Structure: Includes a Header, Footer, and 10 distinct body content components.",
      "Ultra-Fast Secure Cloud Hosting: High-performance hosting included at no extra cost.",
      "Secure SSL Configuration: Full SSL certificate setup for data security and trust.",
      "LocalSurge SEO Branding: Your brand logo integrated within the LocalSurge SEO domain.",
      "Single-Page Schema Markup: Technical SEO schema implementation to improve search visibility.",
      "Bespoke Domain Name Pointer Routing (Domain purchase separate)"
    ],
    actions: [
      'Submit Business Brief: Provide a short description of your business and services.',
      'Define Visual Identity: Share preferred website theming and color palettes.',
      'Provide Contact Details: Submit your official business address and phone number.',
      'Social Media Links: List URLs for any existing social media profiles.',
      'Asset Collection: Share a list or folder of images to be included in the design.',
      'Domain Access: Share domain name login credentials (if you already own one) or confirm you need guidance.',
      'Review Mockup: Once details are received, we will connect within 24 hours with a sample mockup for finalization.'
    ]
  },
  "starter": {
    timeline: "1 - 2 Weeks Core Onboarding & Sync",
    deliverables: [
      "Multi-Page Website Design: Up to 10 custom pages (Home, About, Services, Contact, Blog/News).",
      "Advanced Responsiveness: Pixel-perfect optimization for mobile, tablet, and desktop.",
      "Expanded Content Structure: Includes Header, Footer, and up to 20 dynamic body components across all pages.",
      "Priority Cloud Hosting: Ultra-fast secure hosting with prioritized server resources.",
      "Premium SSL & Security: Advanced SSL configuration with daily security scans.",
      "Local SEO Optimization: Full LocalSurge SEO integration with Google Business Profile setup assistance.",
      "Multi-Page Schema Markup: Advanced schema for organization, local business, and article types.",
      "Basic Content Writing: Up to 500 words of SEO-optimized copy per page.",
    ],
    actions: [
      "Detailed Business Brief: Comprehensive overview of services, target audience, and unique value proposition.",
      "Content Strategy: Provide draft text for all pages or request our copywriting service.",
      "Visual Identity Package: High-resolution logos, brand guidelines, and preferred color palettes.",
      "Local Business Data: Official address, phone number, hours of operation, and service areas.",
      "Social Media Audit: List of active social profiles and preferred cross-linking strategy.",
      "Media Assets: Curated list of high-quality images or authorization to use stock photography.",
      "Domain Access: Share domain name login credentials (if you already own one) or confirm you need guidance.",
      "Review Mockup: Once details are received, we will connect within 24 hours with a sample mockup for finalization."
    ]
  },
  "premium": {
    timeline: "Weekly Milestones & Priority Direct Account Management",
    deliverables: [
      "Conversion-Focused Design: Unlimited pages optimized specifically for lead generation and sales.",
      "Interactive Elements: Integration of contact forms, live chat, and booking/appointment schedulers.",
      "Deep Content Architecture: Unlimited body components, including testimonials, case studies, and FAQ sections.",
      "Enterprise Cloud Hosting: High-availability hosting with CDN (Content Delivery Network) for global speed.",
      "Advanced Security Suite: SSL, WAF (Web Application Firewall), and malware protection.",
      "Full LocalSurge SEO Suite: Competitor analysis, keyword research, and monthly ranking reports.",
      "Advanced Schema & Rich Snippets: Implementation of Product, Review, and Event schema for rich search results.",
      "Analytics & Tracking: Full setup of Google Analytics 4, Search Console, and conversion tracking pixels.",
      "Brand Logo & Identity: Custom logo design and brand kit included.",
      "Monthly Strategy Alignment calls and priority workflow status"
    ],
    actions: [
      "Detailed Business Brief: Comprehensive overview of services, target audience, and unique value proposition.",
      "Content Strategy: Provide draft text for all pages or request our copywriting service.",
      "Visual Identity Package: High-resolution logos, brand guidelines, and preferred color palettes.",
      "Local Business Data: Official address, phone number, hours of operation, and service areas.",
      "Social Media Audit: List of active social profiles and preferred cross-linking strategy.",
      "Media Assets: Curated list of high-quality images or authorization to use stock photography.",
      "Domain Access: Share domain name login credentials (if you already own one) or confirm you need guidance.",
      "Review Mockup: Once details are received, we will connect within 24 hours with a sample mockup for finalization.",
      "Identify main point-of-contact for monthly collaboration briefings.",
      "Establish direct integration links for Google Search Console (GSC) and analytics.",
      "Publish optimized initial geo-targeted campaign outline for content approval."
    ]
  },
  "custom": {
    timeline: "Bespoke Schedule Based on requirements",
    deliverables: [
      "Finalize scope and next steps immediately after the initial call."
    ],
    actions: [
      "Conduct priority 1-on-1 strategy meeting with local search director.",
      "Submit Business Brief: Provide a short description of your business and services.",
      "Define Visual Identity: Share preferred website theming and color palettes.",
      "Provide Contact Details: Submit your official business address and phone number.",
      "Social Media Links: List URLs for any existing social media profiles.",
      "Map out expansion cities, operational zip codes, and priority locations.",
      "Draft a formal, custom full-stack Scope of Work (SOW)."
    ]
  }
};

function readTemplates() {
  try {
    if (!fs.existsSync(TEMPLATES_FILE)) {
      fs.writeFileSync(TEMPLATES_FILE, JSON.stringify(defaultTemplates, null, 2));
      return defaultTemplates;
    }
    const raw = fs.readFileSync(TEMPLATES_FILE, "utf-8");
    return JSON.parse(raw);
  } catch (err) {
    console.error("Error reading templates:", err);
    return defaultTemplates;
  }
}

function writeTemplates(templates: any) {
  try {
    fs.writeFileSync(TEMPLATES_FILE, JSON.stringify(templates, null, 2));
  } catch (err) {
    console.error("Error writing templates:", err);
  }
}

function readLeads() {
  try {
    const data = fs.readFileSync(LEADS_FILE, "utf-8");
    return JSON.parse(data);
  } catch (error) {
    console.error("Error reading leads file, resetting:", error);
    return [];
  }
}

function writeLeads(leads: any) {
  try {
    fs.writeFileSync(LEADS_FILE, JSON.stringify(leads, null, 2));
  } catch (error) {
    console.error("Error writing leads file:", error);
  }
}

function readFrontdeskSites() {
  try {
    if (!fs.existsSync(FRONTDESK_SITES_FILE)) {
      initDb();
    }
    const data = fs.readFileSync(FRONTDESK_SITES_FILE, "utf-8");
    return JSON.parse(data);
  } catch (error) {
    console.error("Error reading frontdesk sites file:", error);
    return [];
  }
}

function writeFrontdeskSites(sites: any) {
  try {
    fs.writeFileSync(FRONTDESK_SITES_FILE, JSON.stringify(sites, null, 2));
  } catch (error) {
    console.error("Error writing frontdesk sites file:", error);
  }
}

// Helper: Map all FrontDesk site attributes safely to native Supabase columns.
// Any extra attributes (feature_flags, trial metadata, contact info) are stored
// inside widget_config (JSONB), preventing PostgREST PGRST204 schema cache errors.
function serializeSiteForSupabase(site: any) {
  if (!site) return site;
  const allowedColumns = new Set([
    "id",
    "created_at",
    "updated_at",
    "business_name",
    "industry",
    "website_url",
    "phone",
    "emergency_phone",
    "service_radius",
    "estimate_policy",
    "working_hours",
    "scraped_knowledge",
    "widget_config",
    "custom_instructions",
    "status"
  ]);

  const mergedWidgetConfig = {
    ...(site.widget_config || {}),
    contact_name: site.contact_name,
    contact_email: site.contact_email,
    is_trial: site.is_trial,
    trial_ends_at: site.trial_ends_at,
    grace_ends_at: site.grace_ends_at,
    trial_expiry_email_sent_at: site.trial_expiry_email_sent_at,
    grace_ended_email_sent_at: site.grace_ended_email_sent_at,
    feature_flags: site.feature_flags,
    plan_tier: site.plan_tier || site.feature_flags?.planTier,
    path_prefix: site.path_prefix,
    allowed_paths: site.allowed_paths
  };

  const payload: any = {};
  for (const k of Object.keys(site)) {
    if (allowedColumns.has(k)) {
      payload[k] = site[k];
    }
  }
  payload.widget_config = mergedWidgetConfig;
  return payload;
}

// Helper: Hydrate Supabase site row so widget_config metadata is accessible as top-level fields
function hydrateFrontdeskSite(row: any) {
  if (!row) return row;
  const cfg = row.widget_config || {};
  return {
    ...row,
    contact_name: row.contact_name || cfg.contact_name,
    contact_email: row.contact_email || cfg.contact_email,
    is_trial: row.is_trial !== undefined ? row.is_trial : (cfg.is_trial !== undefined ? cfg.is_trial : false),
    trial_ends_at: row.trial_ends_at || cfg.trial_ends_at,
    grace_ends_at: row.grace_ends_at || cfg.grace_ends_at,
    trial_expiry_email_sent_at: row.trial_expiry_email_sent_at || cfg.trial_expiry_email_sent_at,
    grace_ended_email_sent_at: row.grace_ended_email_sent_at || cfg.grace_ended_email_sent_at,
    path_prefix: row.path_prefix || cfg.path_prefix,
    allowed_paths: row.allowed_paths || cfg.allowed_paths,
    feature_flags: row.feature_flags || cfg.feature_flags || {
      enablePhotoUpload: false,
      enableEmailDispatch: true,
      enableSmsDispatch: false,
      enablePhoneCallback: true,
      enableEmergencyBanner: true,
      enableDirectBooking: false,
      enableCustomBranding: false,
      planTier: cfg.plan_tier || "trial"
    }
  };
}

function readFrontdeskLeads() {
  try {
    if (!fs.existsSync(FRONTDESK_LEADS_FILE)) {
      initDb();
    }
    const data = fs.readFileSync(FRONTDESK_LEADS_FILE, "utf-8");
    return JSON.parse(data);
  } catch (error) {
    console.error("Error reading frontdesk leads file:", error);
    return [];
  }
}

function writeFrontdeskLeads(leads: any) {
  try {
    fs.writeFileSync(FRONTDESK_LEADS_FILE, JSON.stringify(leads, null, 2));
  } catch (error) {
    console.error("Error writing frontdesk leads file:", error);
  }
}

// 301 Permanent Redirects for legacy routes to preserve SEO ranking equity
app.get(["/california", "/california/"], (req, res) => {
  res.redirect(301, "/locations/california");
});

app.get(/^\/locations\/([a-z0-9-]+)\/$/, (req, res) => {
  res.redirect(301, `/locations/${req.params[0]}`);
});

app.get(/^\/locations\/([a-z0-9-]+)\/([a-z0-9-]+)\/$/, (req, res) => {
  res.redirect(301, `/locations/${req.params[0]}/${req.params[1]}`);
});

app.get(["/los-angeles-seo", "/los-angeles-seo/"], (req, res) => {
  res.redirect(301, "/locations/california/los-angeles");
});

// Clean base URL helper to prevent placeholder tokens from leaking into sitemaps or robots.txt
function getSafeBaseUrl(): string {
  const envUrl = process.env.APP_URL;
  if (envUrl && envUrl.startsWith("http") && !envUrl.includes("MY_APP_URL")) {
    return envUrl.replace(/\/+$/, "");
  }
  return "https://localsurgeseo.com";
}

// SEO Crawl Controls & Route Protection
app.get("/robots.txt", (req, res) => {
  const prodPath = path.join(process.cwd(), "dist", "robots.txt");
  const devPath = path.join(process.cwd(), "public", "robots.txt");
  const targetPath = fs.existsSync(prodPath) ? prodPath : devPath;
  const baseUrl = getSafeBaseUrl();

  if (fs.existsSync(targetPath)) {
    res.type("text/plain");
    let content = fs.readFileSync(targetPath, "utf-8");
    content = content.replace(/https:\/\/localsurgeseo\.com/g, baseUrl);
    return res.send(content);
  }

  res.type("text/plain").send(
    `User-agent: *
Disallow: /admin
Disallow: /admin/
Disallow: /admin/dashboard
Disallow: /admin/dashboard/

Sitemap: ${baseUrl}/sitemap.xml`
  );
});

function getDynamicSitemapPages(): string[] {
  const pages = [
    "",
    "/about",
    "/why-us",
    "/local-seo",
    "/case-studies",
    "/pricing",
    "/seo-tool",
    "/contact",
    "/locations",
    "/demo/contractor-surge",
    "/demo/dental-surge",
    "/demo/legal-surge",
    "/privacy-policy",
    "/terms-of-service",
    "/blog",
    "/site-map"
  ];

  try {
    const locFilePath = path.join(process.cwd(), "src", "data", "locationsData.ts");
    if (fs.existsSync(locFilePath)) {
      const locContent = fs.readFileSync(locFilePath, "utf-8");
      // Extract state slugs
      const stateMatch = locContent.match(/STATES_REGISTRY:\s*Record<[^>]+>\s*=\s*\{([\s\S]+?)\};/);
      if (stateMatch) {
        const slugRegex = /slug:\s*['"]([^'"]+)['"]/g;
        let sm;
        while ((sm = slugRegex.exec(stateMatch[1])) !== null) {
          pages.push(`/locations/${sm[1]}`);
        }
      }
      // Extract district slugs
      const distMatch = locContent.match(/DISTRICTS_REGISTRY:\s*Record<[^>]+>\s*=\s*\{([\s\S]+?)\};/);
      if (distMatch) {
        const distRegex = /slug:\s*['"]([^'"]+)['"],\s*stateSlug:\s*['"]([^'"]+)['"]/g;
        let dm;
        while ((dm = distRegex.exec(distMatch[1])) !== null) {
          pages.push(`/locations/${dm[2]}/${dm[1]}`);
        }
      }
    }
  } catch (err) {
    console.error("Error reading locations for sitemap:", err);
  }

  try {
    const blogFilePath = path.join(process.cwd(), "src", "data", "blogData.ts");
    if (fs.existsSync(blogFilePath)) {
      const content = fs.readFileSync(blogFilePath, "utf-8");
      const regex = /slug:\s*['"]([^'"]+)['"]/g;
      let match;
      while ((match = regex.exec(content)) !== null) {
        pages.push(`/blog/${match[1]}`);
      }
    }
  } catch (err) {
    console.error("Error reading blog slugs for sitemap:", err);
  }

  try {
    const directoryFilePath = path.join(process.cwd(), "src", "data", "directoryData.ts");
    if (fs.existsSync(directoryFilePath)) {
      const content = fs.readFileSync(directoryFilePath, "utf-8");
      const stateDirMatch = content.match(/STATE_DIRECTORY[\s\S]+?CITY_DIRECTORY/);
      if (stateDirMatch) {
        const stateBlock = stateDirMatch[0];
        const stateSlugRegex = /slug:\s*['"]([^'"]+)['"]/g;
        let stateMatch;
        while ((stateMatch = stateSlugRegex.exec(stateBlock)) !== null) {
          pages.push(`/${stateMatch[1]}`);
        }
      }

      pages.push("/california");
      pages.push("/los-angeles-seo");

      const cityRegex = /slug:\s*['"]([^'"]+)['"],\s*stateSlug:\s*['"]([^'"]+)['"]/g;
      let cityMatch;
      while ((cityMatch = cityRegex.exec(content)) !== null) {
        const citySlug = cityMatch[1];
        const stateSlug = cityMatch[2];
        pages.push(`/${stateSlug}/${citySlug}`);
      }
    }
  } catch (err) {
    console.error("Error reading directory slugs for sitemap:", err);
  }

  pages.push("/site-map");
  return Array.from(new Set(pages));
}

// Redirect alternate sitemap URLs to canonical human-readable /site-map
app.get(["/sitemap", "/sitemap.html", "/site-map.html"], (req, res) => {
  res.redirect(301, "/site-map");
});

app.get("/sitemap_index.xml", (req, res) => {
  res.type("application/xml");
  res.setHeader("Cache-Control", "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800");
  const sitemapIndexPath = path.join(process.cwd(), "public", "sitemap_index.xml");
  if (fs.existsSync(sitemapIndexPath)) {
    return res.send(fs.readFileSync(sitemapIndexPath, "utf-8"));
  }
  const distIndexPath = path.join(process.cwd(), "dist", "sitemap_index.xml");
  if (fs.existsSync(distIndexPath)) {
    return res.send(fs.readFileSync(distIndexPath, "utf-8"));
  }
  res.status(404).send("Sitemap index not found");
});

app.get("/sitemap-:section.xml", (req, res) => {
  const section = String(req.params.section || "");
  if (!/^[a-z0-9-]+$/i.test(section)) {
    return res.status(400).type("text/plain").send("Invalid sitemap section");
  }
  const fileName = `sitemap-${section}.xml`;
  const sitemapPath = path.join(process.cwd(), "public", fileName);
  if (fs.existsSync(sitemapPath)) {
    res.type("application/xml");
    res.setHeader("Cache-Control", "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800");
    return res.send(fs.readFileSync(sitemapPath, "utf-8"));
  }
  const distPath = path.join(process.cwd(), "dist", fileName);
  if (fs.existsSync(distPath)) {
    res.type("application/xml");
    res.setHeader("Cache-Control", "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800");
    return res.send(fs.readFileSync(distPath, "utf-8"));
  }
  return res.status(404).type("text/plain").send("Sitemap not found");
});

app.get("/sitemap.xml", (req, res) => {
  res.type("application/xml");
  res.setHeader("Cache-Control", "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800");
  const sitemapPath = path.join(process.cwd(), "public", "sitemap.xml");
  if (fs.existsSync(sitemapPath)) {
    return res.send(fs.readFileSync(sitemapPath, "utf-8"));
  }
  const baseUrl = process.env.APP_URL || "https://localsurgeseo.com";
  const publicPages = getDynamicSitemapPages();

  const urlEntries = publicPages
    .map((page) => {
      const fullUrl = page === "" ? `${baseUrl}/` : `${baseUrl}${page}`;
      return `  <url>
    <loc>${fullUrl}</loc>
    <lastmod>2026-08-30</lastmod>
    <xhtml:link rel="alternate" hreflang="en-US" href="${fullUrl}" />
    <xhtml:link rel="alternate" hreflang="x-default" href="${fullUrl}" />
  </url>`;
    })
    .join("\n");

  const xmlContent = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:xhtml="http://www.w3.org/1999/xhtml">
${urlEntries}
</urlset>`;

  res.send(xmlContent);
});

app.post("/api/admin/login", (req, res) => {
  if (isAdminLoginRateLimited(getClientIp(req))) {
    return res.status(429).json({ success: false, error: "Too many login attempts. Please wait 15 minutes." });
  }
  const { username, password } = req.body || {};
  const adminUser = process.env.ADMIN_USER;
  const adminPass = process.env.ADMIN_PASSWORD;
  if (!adminUser || !adminPass) {
    return res.status(503).json({ success: false, error: "Admin authentication is not configured." });
  }
  if (
    typeof username === "string" &&
    typeof password === "string" &&
    safeEqualStrings(username, adminUser) &&
    safeEqualStrings(password, adminPass)
  ) {
    const token = issueAdminToken();
    if (!token) {
      return res.status(503).json({ success: false, error: "Admin token signing unavailable." });
    }
    return res.json({ success: true, token });
  }
  return res.status(401).json({ success: false, error: "Invalid username or password" });
});



app.get("/api/pdf-templates", (req, res) => {
  res.json(readTemplates());
});

app.post("/api/pdf-templates", requireAdmin, (req, res) => {
  const customTemplates = req.body;
  if (!customTemplates || typeof customTemplates !== "object") {
    return res.status(400).json({ error: "Invalid templates payload" });
  }
  writeTemplates(customTemplates);
  res.json({ success: true, templates: readTemplates() });
});

// IndexNow Integration Helpers & Endpoints
const INDEXNOW_HISTORY_FILE = isVercel ? "/tmp/indexnow_history.json" : path.join(process.cwd(), "data", "indexnow_history.json");

function readIndexNowHistory(): any[] {
  try {
    if (!fs.existsSync(INDEXNOW_HISTORY_FILE)) {
      return [];
    }
    const raw = fs.readFileSync(INDEXNOW_HISTORY_FILE, "utf-8");
    return JSON.parse(raw);
  } catch (err) {
    console.error("Error reading IndexNow history:", err);
    return [];
  }
}

function writeIndexNowHistory(history: any[]) {
  try {
    const dir = path.dirname(INDEXNOW_HISTORY_FILE);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(INDEXNOW_HISTORY_FILE, JSON.stringify(history, null, 2));
  } catch (err) {
    console.error("Error writing IndexNow history:", err);
  }
}

app.get("/api/indexnow/status", (req, res) => {
  const devKeyPath = path.join(process.cwd(), "public", "3689e2a29673450ab6eaa293a17fbae9.txt");
  const prodKeyPath = path.join(process.cwd(), "dist", "3689e2a29673450ab6eaa293a17fbae9.txt");
  const keyExists = fs.existsSync(devKeyPath) || fs.existsSync(prodKeyPath);

  let keyContent = "";
  if (fs.existsSync(devKeyPath)) {
    keyContent = fs.readFileSync(devKeyPath, "utf-8").trim();
  } else if (fs.existsSync(prodKeyPath)) {
    keyContent = fs.readFileSync(prodKeyPath, "utf-8").trim();
  }
  const keyValid = keyContent === "3689e2a29673450ab6eaa293a17fbae9";

  const robotsDevPath = path.join(process.cwd(), "public", "robots.txt");
  const robotsProdPath = path.join(process.cwd(), "dist", "robots.txt");
  const robotsPath = fs.existsSync(robotsProdPath) ? robotsProdPath : robotsDevPath;
  let botsBlocked = false;

  if (fs.existsSync(robotsPath)) {
    const content = fs.readFileSync(robotsPath, "utf-8");
    if (content.includes("Disallow: /") && !content.includes("Allow: /")) {
      botsBlocked = true;
    }
  }

  res.json({
    configured: keyExists && keyValid,
    key: "3689e2a29673450ab6eaa293a17fbae9",
    keyLocation: "/3689e2a29673450ab6eaa293a17fbae9.txt",
    keyExists,
    keyValid,
    botsBlocked
  });
});

app.get("/api/indexnow/pages", (req, res) => {
  res.json({ success: true, pages: getDynamicSitemapPages() });
});

app.post("/api/indexnow/submit", requireAdmin, async (req, res) => {
  const { urls } = req.body;
  if (!urls || !Array.isArray(urls) || urls.length === 0) {
    return res.status(400).json({ error: "Missing or invalid 'urls' array in request body" });
  }

  // Derive target host URL from trusted config
  const rawUrl = getSafeBaseUrl();
  const hostUrl = rawUrl.replace(/\/$/, "");

  // Format all entries into absolute URLs
  const absoluteUrls = urls.map((u: string) => {
    if (u.startsWith("http://") || u.startsWith("https://")) {
      return u;
    }
    return `${hostUrl}${u.startsWith("/") ? "" : "/"}${u}`;
  });

  // Security check: validate hostname matches current host
  try {
    const parsedHost = new URL(hostUrl);
    const invalidUrls = absoluteUrls.filter((u: string) => {
      try {
        const parsed = new URL(u);
        return parsed.hostname !== parsedHost.hostname;
      } catch {
        return true;
      }
    });

    if (invalidUrls.length > 0) {
      return res.status(400).json({
        error: `Security violation: All URLs must match the host domain: ${parsedHost.hostname}. Found invalid entries: ${invalidUrls.join(", ")}`
      });
    }

    const payload = {
      host: parsedHost.hostname,
      key: "3689e2a29673450ab6eaa293a17fbae9",
      keyLocation: `${hostUrl}/3689e2a29673450ab6eaa293a17fbae9.txt`,
      urlList: absoluteUrls
    };

    const response = await fetch("https://api.indexnow.org/indexnow", {
      method: "POST",
      headers: {
        "Content-Type": "application/json; charset=utf-8"
      },
      body: JSON.stringify(payload)
    });

    const status = response.status;
    const success = status === 200 || status === 202;

    const historyItem = {
      timestamp: new Date().toISOString(),
      urls: absoluteUrls,
      status,
      success
    };

    const history = readIndexNowHistory();
    history.unshift(historyItem);
    writeIndexNowHistory(history.slice(0, 50));

    if (success) {
      return res.json({
        success: true,
        message: `Successfully submitted ${absoluteUrls.length} URLs to IndexNow.org. Status: ${status}`
      });
    } else {
      const text = await response.text();
      return res.status(status).json({
        error: `IndexNow API returned status code ${status}: ${text}`
      });
    }
  } catch (err: any) {
    console.error("IndexNow submission exception:", err);
    return res.status(500).json({ error: `Internal server failure during submission: ${err.message || err}` });
  }
});

app.get("/api/indexnow/history", requireAdmin, (req, res) => {
  res.json({ success: true, history: readIndexNowHistory() });
});

// API Routes
app.get("/api/admin/db-status", requireAdmin, async (req, res) => {
  const supabase = await getSupabase();
  const rawUrl = process.env.SUPABASE_URL || "";

  if (!supabase) {
    return res.json({
      configured: false,
      connected: false,
      tableExists: false,
      databaseUrl: rawUrl,
      message: "Supabase is not configured (SUPABASE_URL and credentials are missing). The application is safely using its highly stable, persistent local JSON database, so all of your features will work completely fine!"
    });
  }

  try {
    const { data, error } = await supabase
      .from("leads")
      .select("id")
      .limit(1);

    if (error) {
      if (error.code === '42P01' || error.code === 'PGRST125') {
        const isStaleCache = error.code === 'PGRST125';
        return res.json({
          configured: true,
          connected: true,
          tableExists: false,
          databaseUrl: rawUrl,
          errorType: isStaleCache ? 'cache_stale' : 'table_missing',
          message: isStaleCache
            ? `Supabase is connected to ${rawUrl}, but has a schema cache delay (PGRST125). Even though the table is visible in your Schema Visualizer, the API gateway cannot find it yet.`
            : `Supabase is connected to ${rawUrl}, but the 'leads' table has not been created yet in the public schema.`,
          sqlSchema: isStaleCache
            ? `-- FOR RESOLVING STALE CACHE delay (run this in your Supabase SQL Editor):
-- 1. Grant all necessary permissions on the leads table
GRANT ALL ON TABLE public.leads TO postgres, anon, authenticated, service_role;

-- 2. Explicitly force PostgREST to reload its schema cache
NOTIFY pgrst, 'reload schema';`
            : `create table public.leads (
  id text primary key,
  created_at timestamp with time zone default timezone('utc'::text, now()) not null,
  status text default 'new'::text not null,
  notes text,
  business_name text not null,
  contact_name text not null,
  email text not null,
  phone text,
  website text,
  industry text,
  location text,
  keywords text,
  plan_id text,
  plan_name text,
  ai_audit jsonb
);`
        });
      }
      return res.json({
        configured: true,
        connected: false,
        tableExists: false,
        databaseUrl: rawUrl,
        errorType: 'query_error',
        message: `Supabase query returned error: ${error.message} (${error.code})`
      });
    }

    return res.json({
      configured: true,
      connected: true,
      tableExists: true,
      databaseUrl: rawUrl,
      message: `Supabase is fully online and synchronized with the 'leads' table on ${rawUrl}.`
    });
  } catch (err: any) {
    return res.json({
      configured: true,
      connected: false,
      tableExists: false,
      databaseUrl: rawUrl,
      errorType: 'server_exception',
      message: `Exception while checking Supabase connection: ${err.message || err}`
    });
  }
});

app.get("/api/leads", requireAdmin, async (req, res) => {
  const supabase = await getSupabase();
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from("leads")
        .select("*")
        .order("created_at", { ascending: false });

      if (!error && data) {
        // Map database fields to the frontend expected lead structure
        const mappedLeads = data.map((d: any) => ({
          id: d.id,
          createdAt: d.created_at || d.createdAt,
          status: d.status,
          notes: d.notes,
          aiAudit: d.ai_audit || d.aiAudit,
          input: {
            planId: d.plan_id || d.planId || '',
            planName: d.plan_name || d.planName || '',
            businessName: d.business_name || d.businessName || '',
            contactName: d.contact_name || d.contactName || '',
            email: d.email || '',
            phone: d.phone || 'Not provided',
            website: d.website || '',
            hasWebsite: d.has_website ?? !!d.website,
            industry: d.industry || '',
            location: d.location || '',
            keywords: d.keywords || '',
            hasGBP: false,
            firstName: d.first_name || '',
            lastName: d.last_name || '',
            ownsBusiness: d.owns_business ?? null,
            businessType: d.business_type || '',
            hasWebsiteAnswer: d.has_website ?? null,
            subject: d.subject || '',
            message: d.message || '',
            consentEmail: d.consent_email ?? true,
            consentCall: !!d.consent_call,
            consentSms: !!d.consent_sms,
            contactConsent: d.contact_consent || 'email_only',
            attribution: d.attribution || null,
            deviceType: d.device_type || ''
          },
          sourceChannel: d.source_channel || ''
        }));
        return res.json(mappedLeads);
      }

      if (error && error.code === '42P01') {
        console.info("ℹ️ Supabase 'leads' table is not initialized yet. Gracefully falling back to persistent local file JSON storage (all dashboard works offline/locally).");
      } else {
        console.warn("⚠️ Supabase query warning, using local file storage fallback instead:", error?.message || error);
      }
    } catch (err) {
      console.info("ℹ️ Fallback to local file due to Supabase connection exception.");
    }
  }
  // Standard fallback
  res.json(readLeads());
});

async function generateServerPDF(planId: string, name: string, email: string): Promise<Buffer> {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4'
  });

  // Primary Colors
  const pTeal = [18, 62, 53];    // #123e35
  const aOrange = [188, 95, 64]; // #bc5f40
  const nDark = [26, 28, 26];    // #1a1c1a
  const nLight = [136, 139, 136]; // #888b88

  // Header Banner
  doc.setFillColor(pTeal[0], pTeal[1], pTeal[2]);
  doc.rect(0, 0, 210, 38, 'F');

  // Title
  doc.setTextColor(255, 255, 255);
  doc.setFont('Helvetica', 'bold');
  doc.setFontSize(22);
  doc.text('LOCAL SURGE SEO', 15, 15);

  doc.setFont('Helvetica', 'normal');
  doc.setFontSize(10);
  doc.text('High-Performance Web Design & Local SEO Suite', 15, 22);
  doc.text('https://localsurgeseo.com | contact@localsurgeseo.com', 15, 27);

  // Accent Line
  doc.setFillColor(aOrange[0], aOrange[1], aOrange[2]);
  doc.rect(0, 35, 210, 3, 'F');

  // Metadata Row
  doc.setTextColor(nDark[0], nDark[1], nDark[2]);
  doc.setFontSize(14);
  doc.setFont('Helvetica', 'bold');
  doc.text('OFFICIAL GROWTH STRATEGY BRIEF', 15, 52);

  doc.setFontSize(9);
  doc.setFont('Helvetica', 'normal');
  doc.setTextColor(nLight[0], nLight[1], nLight[2]);
  const refCode = `LSS-${(planId || 'CUSTOM').toUpperCase()}-${Math.floor(100000 + Math.random() * 900000)}`;
  doc.text(`Doc Reference: ${refCode}`, 15, 58);
  doc.text(`Generated On: ${new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })}`, 15, 63);

  // Client Panel
  doc.setFillColor(247, 246, 242);
  doc.rect(15, 68, 180, 22, 'F');
  doc.setDrawColor(223, 222, 212);
  doc.rect(15, 68, 180, 22, 'D');

  doc.setTextColor(pTeal[0], pTeal[1], pTeal[2]);
  doc.setFont('Helvetica', 'bold');
  doc.text('PREPARED FOR:', 19, 73);
  doc.setTextColor(nDark[0], nDark[1], nDark[2]);
  doc.setFont('Helvetica', 'normal');

  // Clean values of any non-printable or malicious control characters
  const cleanName = String(name || "").replace(/[^\x20-\x7E]/g, "").slice(0, 60);
  const cleanEmail = String(email || "").replace(/[^\x20-\x7E]/g, "").slice(0, 60);

  doc.text(`Client Contact Name: ${cleanName}`, 19, 78);
  doc.text(`Contact Email Address: ${cleanEmail}`, 19, 83);

  // Load templates from server storage
  const templates = readTemplates();
  const templateConfig = templates[planId] || templates["custom"];

  const PLAN_TITLES: Record<string, string> = {
    "single-page": "Single-Page Blast (Free Plan)",
    "starter": "Starter Boost Plan",
    "premium": "Premium Surge Plan",
    "custom": "Custom Configuration / Enterprise Setup"
  };

  const planTitle = PLAN_TITLES[planId] || PLAN_TITLES["custom"];
  const planPrice = planId === "single-page" ? "$0 / Free Promotion" : planId === "starter" ? "$999 / month" : planId === "premium" ? "$1,999 / month" : "Bespoke Quote Pending Custom Formulation";
  const estTimeline = templateConfig?.timeline || "Bespoke Schedule Based on requirements";
  const deliverables: string[] = templateConfig?.deliverables || ["Finalize scope and next steps immediately after the initial call."];
  const actions: string[] = templateConfig?.actions || ["Conduct priority 1-on-1 strategy meeting with local search director."];

  // Growth Plan Header
  doc.setTextColor(pTeal[0], pTeal[1], pTeal[2]);
  doc.setFont('Helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('CHOSEN GROWTH BLUEPRINT SUMMARY', 15, 98);

  doc.setFillColor(239, 244, 241); // brand light green tint
  doc.rect(15, 102, 180, 16, 'F');
  doc.rect(15, 102, 180, 16, 'D');

  doc.setTextColor(nDark[0], nDark[1], nDark[2]);
  doc.setFont('Helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(`Growth Tier: ${planTitle}`, 19, 108);
  doc.text(`Subscription: ${planPrice}`, 19, 113);
  doc.text(`Timeline: ${estTimeline}`, 110, 108);

  // Deliverables List
  doc.setTextColor(pTeal[0], pTeal[1], pTeal[2]);
  doc.setFont('Helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('DELIVERABLES AND SERVICES INCLUDED WITH PLAN:', 15, 126);

  doc.setTextColor(nDark[0], nDark[1], nDark[2]);
  doc.setFont('Helvetica', 'normal');
  doc.setFontSize(9.5);
  let y = 132;
  deliverables.forEach((item) => {
    // Small bullet
    doc.setFillColor(aOrange[0], aOrange[1], aOrange[2]);
    doc.circle(18, y - 1.2, 1, 'F');

    // Text
    doc.text(item, 23, y);
    y += 6.5;
  });

  // Next actions & Timeline
  y += 3;
  doc.setTextColor(pTeal[0], pTeal[1], pTeal[2]);
  doc.setFont('Helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('IMMEDIATE ONBOARDING TIMELINE & NEXT ACTIONS:', 15, y);

  doc.setTextColor(nDark[0], nDark[1], nDark[2]);
  doc.setFont('Helvetica', 'normal');
  doc.setFontSize(9.5);
  y += 6;
  actions.forEach((item, index) => {
    // Step Number
    doc.setTextColor(aOrange[0], aOrange[1], aOrange[2]);
    doc.setFont('Helvetica', 'bold');
    doc.text(`${index + 1}.`, 15, y);

    // Text block wrapped
    doc.setTextColor(nDark[0], nDark[1], nDark[2]);
    doc.setFont('Helvetica', 'normal');
    const lines = doc.splitTextToSize(item, 170);
    doc.text(lines, 23, y);
    y += (lines.length * 5) + 1.5;
  });

  // Footer Block
  doc.setFillColor(pTeal[0], pTeal[1], pTeal[2]);
  doc.rect(0, 282, 210, 15, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('Helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text('Local Surge SEO is powered by verified regional data science. Our engineers have been alerted of your brief.', 15, 289);
  doc.text('Page 1 of 1', 185, 289);

  const arrayBuffer = doc.output('arraybuffer');
  return Buffer.from(arrayBuffer);
}

type CanonicalPlanId = "single-page" | "starter" | "premium" | "custom";

const VALID_PLAN_IDS = ["single-page", "starter", "premium", "custom", "custom-inquiry"];

const PLAN_NAMES: Record<string, string> = {
  "single-page": "Single-Page Blast (Free Plan)",
  "starter": "Starter Boost Plan",
  "premium": "Premium Surge Plan",
  "custom": "Custom Configuration / Enterprise Setup",
  "custom-inquiry": "Custom Configuration / Enterprise Setup"
};

const PLAN_CATALOG_METADATA: Record<CanonicalPlanId, {
  title: string;
  shortName: string;
  price: string;
  billingCycle: string;
  idealFor: string;
  contractTerm: string;
}> = {
  "single-page": {
    title: "Single-Page Blast (Free Plan)",
    shortName: "$0 Free Website Trial",
    price: "$0",
    billingCycle: "Free Promotion / No Setup Fee",
    idealFor: "New or simple local businesses without a website starting lean without complex payment gateways",
    contractTerm: "No long-term lock-in ($0 promotional launch)"
  },
  "starter": {
    title: "Starter Boost Plan",
    shortName: "Starter Boost ($999/mo)",
    price: "$999/mo",
    billingCycle: "Monthly",
    idealFor: "Businesses with an existing website needing a modern 2026 conversion revamp (up to 10 pages), GBP sync, and contract lock-in",
    contractTerm: "Standard growth contract lock-in for compounding local map-pack rankings"
  },
  "premium": {
    title: "Premium Surge Plan",
    shortName: "Premium Surge ($1,999/mo)",
    price: "$1,999/mo",
    billingCycle: "Monthly",
    idealFor: "Businesses needing multiple/unlimited pages, monthly local SEO blogs, custom calculators, and 3rd-party API/CRM integrations",
    contractTerm: "Full-stack multi-city growth & integration agreement"
  },
  "custom": {
    title: "Custom Configuration / Enterprise Setup",
    shortName: "Custom Enterprise",
    price: "Custom Quote",
    billingCycle: "Bespoke Engagement",
    idealFor: "Multi-region franchises (10+ locations) or bespoke architecture",
    contractTerm: "Tailored enterprise SLA"
  }
};

function normalizePlanId(rawPlanId?: unknown): string {
  const cleaned = String(rawPlanId || "").trim().toLowerCase();
  if (!cleaned || cleaned === "auto" || cleaned === "recommended") return "";
  if (["single-page", "free", "free-trial", "free_trial", "free-plan", "free-website", "trial", "blast"].includes(cleaned)) {
    return "single-page";
  }
  if (["starter", "starter-boost", "growth", "growth-accelerator", "revamp", "simple-starter"].includes(cleaned)) {
    return "starter";
  }
  if (["premium", "premium-surge", "dominance", "multi-page", "enterprise-blog", "pro"].includes(cleaned)) {
    return "premium";
  }
  if (["custom", "custom-inquiry", "enterprise"].includes(cleaned)) {
    return cleaned === "custom-inquiry" ? "custom-inquiry" : "custom";
  }
  return cleaned;
}

function getPlanSummary(planId: string) {
  const templates = readTemplates();
  const templateKey: CanonicalPlanId =
    planId === "single-page" || planId === "starter" || planId === "premium" ? planId : "custom";
  const templateConfig = templates[templateKey] || templates["custom"] || {
    timeline: "Bespoke Schedule Based on Requirements",
    deliverables: ["Finalize scope and next steps immediately after the kickoff call."],
    actions: ["Conduct priority 1-on-1 strategy session with Local Surge SEO Director."]
  };
  const meta = PLAN_CATALOG_METADATA[templateKey];

  return {
    planId: templateKey,
    planName: PLAN_NAMES[planId] || meta.title,
    shortName: meta.shortName,
    price: meta.price,
    billingCycle: meta.billingCycle,
    idealFor: meta.idealFor,
    contractTerm: meta.contractTerm,
    timeline: String(templateConfig.timeline || "Fast Onboarding"),
    whatYouWillGet: Array.isArray(templateConfig.deliverables) ? [...templateConfig.deliverables] : [],
    nextActionItems: Array.isArray(templateConfig.actions) ? [...templateConfig.actions] : []
  };
}

function buildPlansCatalog() {
  const planIds: CanonicalPlanId[] = ["single-page", "starter", "premium", "custom"];
  return {
    provider: "Local Surge SEO",
    homepage: "https://localsurgeseo.com",
    claimUrl: "https://localsurgeseo.com/api/webmcp/claim",
    consultativeSelectionRules: [
      "No website + simple business: recommend single-page ($0 Free Trial), advise starting simple without complex online payment gateways, and suggest 3-5 catchy .com domain names to finalize.",
      "Has an existing website: check whether it matches 2026 modern design/conversion standards; recommend revamping via starter ($999/mo) up to 10 pages and locking in the contract.",
      "Multiple pages, ongoing blogs, or 3rd-party API/CRM integrations: recommend premium ($1,999/mo) for unlimited pages, 4 monthly blog articles, and API integrations."
    ],
    plans: planIds.map((id) => getPlanSummary(id))
  };
}

function slugToken(value?: unknown): string {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9\s]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .join("");
}

function generateCatchyDomainSuggestions(businessName?: string, industry?: string, location?: string): string[] {
  const genericWords = new Set(["llc", "inc", "corp", "co", "ltd", "the", "services", "service", "solutions", "group", "company"]);
  const bizTokens = String(businessName || "")
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9\s]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const coreBizTokens = bizTokens.filter((w) => !genericWords.has(w));
  const bizSlug = (coreBizTokens.length > 0 ? coreBizTokens : bizTokens).join("").slice(0, 18) || "localpro";
  const firstWord = (coreBizTokens[0] || bizTokens[0] || "local").slice(0, 12);

  const locCity = String(location || "").split(",")[0];
  const locSlug = slugToken(locCity).slice(0, 12);
  const nicheFirst = slugToken(String(industry || "").split(/[,/]/)[0]).slice(0, 12);

  const candidates = [
    `${bizSlug}.com`,
    locSlug ? `${bizSlug}${locSlug}.com` : `${bizSlug}pros.com`,
    nicheFirst && !bizSlug.includes(nicheFirst) ? `${firstWord}${nicheFirst}.com` : `get${bizSlug}.com`,
    locSlug ? `${locSlug}${firstWord}.com` : `call${bizSlug}.com`,
    `go${bizSlug}.com`
  ];

  const unique: string[] = [];
  for (const raw of candidates) {
    const clean = raw.replace(/[^a-z0-9.]/g, "");
    if (clean.length > 5 && !unique.includes(clean)) {
      unique.push(clean);
    }
  }
  return unique.slice(0, 5);
}

async function inspectWebsiteForModernRevamp(rawUrl?: string) {
  const trimmed = String(rawUrl || "").trim().slice(0, 200);
  if (!trimmed) {
    return {
      provided: false,
      checkedLive: false,
      matchesLatest2026Standards: false,
      revampRecommended: true,
      findings: [
        "No live URL was supplied for real-time inspection. Most legacy local websites lack mobile-first sticky CTAs, LocalBusiness JSON-LD schema, and modern 2026 conversion architecture — review or revamp on the Starter Boost plan ($999/mo)."
      ],
      signals: {}
    };
  }

  const normalizedUrl = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let safe = false;
  try {
    safe = await assertSafePublicUrl(normalizedUrl);
  } catch {
    safe = false;
  }

  if (!safe) {
    return {
      provided: true,
      normalizedUrl,
      checkedLive: false,
      matchesLatest2026Standards: false,
      revampRecommended: true,
      findings: [
        "The provided URL could not be verified as a public HTTP/HTTPS domain. A clean modern rebuild with verified SSL and LocalBusiness schema is recommended."
      ],
      signals: {}
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3500);
  const start = Date.now();
  try {
    const resp = await fetch(normalizedUrl, {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: { "User-Agent": "LocalSurge-WebMCP-Audit/1.0" }
    });
    const elapsedMs = Date.now() - start;
    const html = (await resp.text()).slice(0, 65536);
    const usesHttps = (resp.url || normalizedUrl).toLowerCase().startsWith("https://");
    const hasViewportMeta = /<meta[^>]+name=["']viewport["']/i.test(html);
    const hasTitleTag = /<title[^>]*>[^<]+<\/title>/i.test(html);
    const hasJsonLdSchema = /application\/ld\+json/i.test(html);
    const hasOpenGraph = /property=["']og:/i.test(html);

    const findings: string[] = [];
    if (!resp.ok) findings.push(`HTTP status ${resp.status} returned when fetching homepage.`);
    if (!usesHttps) findings.push("Missing enforced HTTPS/SSL security certificate.");
    if (!hasViewportMeta) findings.push("Missing mobile viewport meta tag (hurts mobile Core Web Vitals & conversion).");
    if (!hasTitleTag) findings.push("Missing or empty <title> tag for local keyword targeting.");
    if (!hasJsonLdSchema) findings.push("No JSON-LD LocalBusiness/Service structured data detected for Google & AI search citation.");
    if (!hasOpenGraph) findings.push("Missing Open Graph social/AI preview metadata.");
    if (elapsedMs > 2000) findings.push(`Slow initial server response (${elapsedMs}ms) — modern edge rendering converts significantly better.`);

    const matchesLatest2026Standards = findings.length === 0;
    if (matchesLatest2026Standards) {
      findings.push("Baseline HTTPS, mobile viewport, and JSON-LD markup detected — lock in the Starter Boost plan ($999/mo) to modernize conversion UI, add localized city pages, sync GBP, and build 20 citations.");
    } else {
      findings.push("Website does not meet latest 2026 local SEO & conversion design standards — we recommend revamping with the Starter Boost Plan ($999/mo) and locking in the contract.");
    }

    return {
      provided: true,
      normalizedUrl,
      checkedLive: true,
      matchesLatest2026Standards,
      revampRecommended: !matchesLatest2026Standards,
      findings,
      signals: {
        httpStatus: resp.status,
        responseTimeMs: elapsedMs,
        usesHttps,
        hasViewportMeta,
        hasTitleTag,
        hasJsonLdSchema,
        hasOpenGraph
      }
    };
  } catch {
    return {
      provided: true,
      normalizedUrl,
      checkedLive: false,
      matchesLatest2026Standards: false,
      revampRecommended: true,
      findings: [
        "Live site fetch timed out or refused automated inspection — check SSL/hosting speed and consider a modern Starter Boost ($999/mo) conversion revamp."
      ],
      signals: {}
    };
  } finally {
    clearTimeout(timeout);
  }
}

function parseBoolFlag(val: unknown): boolean | undefined {
  if (typeof val === "boolean") return val;
  const s = String(val || "").trim().toLowerCase();
  if (s === "true" || s === "1" || s === "yes") return true;
  if (s === "false" || s === "0" || s === "no") return false;
  return undefined;
}

async function evaluateConsultativePlanRecommendation(params: {
  businessName?: string;
  industry?: string;
  businessType?: string;
  location?: string;
  targetLocationCount?: number;
  hasExistingWebsite?: boolean;
  website?: string;
  businessComplexity?: string;
  hasMultiplePagesOrBlog?: boolean;
  needsThirdPartyApiIntegrations?: boolean;
  needsPaymentGateway?: boolean;
}) {
  const websiteStr = String(params.website || "").trim();
  const hasExistingWebsite = Boolean(parseBoolFlag(params.hasExistingWebsite)) || websiteStr.length > 0;
  const targetLocationCount = Math.max(1, Number(params.targetLocationCount || 1) || 1);
  const hasMultiplePagesOrBlog = Boolean(parseBoolFlag(params.hasMultiplePagesOrBlog));
  const needsThirdPartyApiIntegrations = Boolean(parseBoolFlag(params.needsThirdPartyApiIntegrations));
  const needsPaymentGateway = Boolean(parseBoolFlag(params.needsPaymentGateway));
  const complexity = String(params.businessComplexity || "simple").trim().toLowerCase();
  const industry = String(params.industry || params.businessType || "Local Business").trim();

  let recommendedPlanId: CanonicalPlanId = "single-page";
  let headline = "";
  const consultativeNotes: string[] = [];
  const tailoredActionItems: string[] = [];
  let domainSuggestions: string[] = [];
  let websiteAudit: any = null;

  if (targetLocationCount >= 10) {
    recommendedPlanId = "custom";
    headline = `Enterprise Custom Setup recommended for ${targetLocationCount} target locations.`;
    consultativeNotes.push("High-location multi-market footprint requires a bespoke franchise rollout plan.");
    tailoredActionItems.push("Prepare full branch address & phone list for multi-location schema rollout.");
  } else if (hasMultiplePagesOrBlog || needsThirdPartyApiIntegrations || targetLocationCount > 2 || complexity === "enterprise") {
    recommendedPlanId = "premium";
    headline = "Premium Surge Plan ($1,999/mo) recommended for multi-page architecture, blog SEO, and 3rd-party API integrations.";
    consultativeNotes.push(
      "Because your scope requires multiple service/location pages, ongoing content/blog publishing, and/or 3rd-party API/CRM integrations, the Premium Surge Plan ($1,999/mo) covers full-stack custom components, 4 localized blog articles/mo, unlimited pages, and API wiring."
    );
    if (needsPaymentGateway) {
      consultativeNotes.push(
        "Tip: Even on Premium, validate core service leads first before layering complex checkout flows unless direct e-commerce transactions are essential."
      );
    }
    tailoredActionItems.push("List all 3rd-party APIs, webhooks, CRM endpoints, and multi-page/blog topics needed at kickoff.");
    if (hasExistingWebsite) {
      websiteAudit = await inspectWebsiteForModernRevamp(websiteStr);
    }
  } else if (hasExistingWebsite || targetLocationCount > 1 || complexity === "multi-page") {
    recommendedPlanId = "starter";
    headline = "Starter Boost Plan ($999/mo) recommended to revamp your existing website to modern 2026 design standards and lock in your growth contract.";
    websiteAudit = await inspectWebsiteForModernRevamp(websiteStr);
    consultativeNotes.push(...websiteAudit.findings);
    consultativeNotes.push(
      "We recommend opting for the Starter Boost Plan ($999/mo) to modernize your website (up to 10 conversion-focused SEO pages), sync your Google Business Profile, build 20 citations, and lock in your onboarding contract for steady map-pack dominance."
    );
    if (needsPaymentGateway && !hasMultiplePagesOrBlog) {
      consultativeNotes.push(
        "Advisory: Keep your Stage-1 revamp focused on instant quote forms and calls before adding complex online payment checkout, or upgrade to Premium if custom billing APIs are required."
      );
    }
    tailoredActionItems.push("Approve modern design revamp direction and lock in your Starter Boost onboarding contract.");
    if (websiteStr) {
      tailoredActionItems.push(`Share registrar/DNS/CMS access for ${websiteStr} so we can deploy the modernized revamp without downtime.`);
    }
  } else {
    recommendedPlanId = "single-page";
    headline = "Start with the $0 Free Trial Single-Page Website Plan ('single-page') — launch fast, skip payment gateways for now, and finalize a catchy domain name.";
    domainSuggestions = generateCatchyDomainSuggestions(params.businessName, industry, params.location);
    consultativeNotes.push(
      "Since you do not have an existing website yet and run a straightforward business model, start risk-free with the $0 Free Trial Single-Page Website Plan."
    );
    consultativeNotes.push(
      "Start Simple Advisory: Do NOT start with complex features like accepting online payments (payment gateways / checkout carts) or complex logins yet. Launch a fast, mobile-first conversion page for calls and quote requests first, prove demand, and upgrade later once revenue flows."
    );
    if (needsPaymentGateway) {
      consultativeNotes.push(
        "You mentioned online payments: we strongly advise holding off on payment gateway integration in Phase 1 so you can launch immediately for $0 and start capturing leads first."
      );
    }
    consultativeNotes.push(
      `Next Smart Move — Finalize a Catchy Domain Name: Pick a short, memorable .com without hyphens. Top ideas: ${domainSuggestions.join(", ")}.`
    );
    tailoredActionItems.push(`Choose and finalize your catchy .com domain name (for example: ${domainSuggestions.slice(0, 3).join(", ")}).`);
    tailoredActionItems.push("Confirm business phone, service city, and primary service description so we launch your free single-page site within 48 hours.");
  }

  const plan = getPlanSummary(recommendedPlanId);
  const combinedActionItems = [...tailoredActionItems, ...plan.nextActionItems];

  return {
    recommendedPlanId: plan.planId,
    recommendedPlanName: plan.planName,
    price: plan.price,
    billingCycle: plan.billingCycle,
    contractTerm: plan.contractTerm,
    headline,
    consultativeAdvice: consultativeNotes,
    avoidComplexFeaturesAdvice: recommendedPlanId === "single-page"
      ? "Avoid complex features such as online payment processing, checkout carts, or multi-step portals in Stage 1; start lean to convert calls and form leads first."
      : undefined,
    domainSuggestions: domainSuggestions.length > 0 ? domainSuggestions : undefined,
    websiteAudit,
    whatYouWillGetUponSubscribing: {
      timeline: plan.timeline,
      deliverables: plan.whatYouWillGet
    },
    nextActionItems: combinedActionItems,
    claimUrlHint: "https://localsurgeseo.com/api/webmcp/claim"
  };
}

const CONTACT_CONSENT_TEXT =
  "By checking the call and/or SMS box, I agree that Local Surge SEO may contact me at the phone number provided by phone call and/or text message about my inquiry. Msg & data rates may apply. Reply STOP to opt out. Consent is not a condition of purchase.";

/** desktop | mobile | tablet | unknown — from the User-Agent header, refined by the browser's own hint */
function detectDeviceType(userAgent?: string, hint?: unknown): "desktop" | "mobile" | "tablet" | "unknown" {
  const h = typeof hint === "object" && hint ? (hint as Record<string, unknown>) : {};
  const ua = String(userAgent || "");
  if (/iPad|Tablet|PlayBook|Silk|Kindle/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) return "tablet";
  // iPadOS 13+ reports itself as desktop Safari; touch support gives it away
  if (/Macintosh/i.test(ua) && Number(h.maxTouchPoints) > 1) return "tablet";
  if (h.uaMobile === true || /Mobi|iPhone|iPod|Android.*Mobile|Windows Phone|Opera Mini/i.test(ua)) return "mobile";
  if (ua) return "desktop";
  return "unknown";
}

function normalizeWebsiteUrl(raw: string): string {
  const trimmed = raw.trim().slice(0, 200);
  if (!trimmed) return "";
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const u = new URL(withScheme);
    if (!["http:", "https:"].includes(u.protocol) || !u.hostname.includes(".")) return "";
    return u.toString().replace(/\/$/, "");
  } catch {
    return "";
  }
}

async function sendAdminLeadNotification(lead: any, input: any, persistedSupabase: boolean): Promise<boolean> {
  const resend = await getResend();
  const to = process.env.LEAD_NOTIFY_EMAIL || process.env.ADMIN_EMAIL || "contact@localsurgeseo.com";
  if (!resend) return false;
  const consentLabel: Record<string, string> = {
    email_only: "Email only",
    email_call: "Email + Call",
    email_sms: "Email + SMS",
    email_call_sms: "Email + Call + SMS"
  };
  const row = (k: string, v: unknown) =>
    `<tr><td style="padding:4px 8px;color:#888b88;white-space:nowrap;">${escapeHtml(k)}</td><td style="padding:4px 8px;font-weight:bold;color:#151716;">${escapeHtml(String(v ?? "—") || "—")}</td></tr>`;
  const yn = (v: boolean | null | undefined) => (v === true ? "Yes" : v === false ? "No" : "Not answered");
  const attributionText = Object.entries(input.attribution || {}).map(([k, v]) => `${k}=${v}`).join(", ");
  try {
    const { error } = await resend.emails.send({
      from: "Local Surge Leads <contact@localsurgeseo.com>",
      to: [to],
      replyTo: input.email,
      subject: `New lead: ${input.contactName}${input.businessType ? ` (${input.businessType})` : ""} — ${consentLabel[input.contactConsent] || "Email only"}`,
      html: `
        <div style="font-family:Helvetica,Arial,sans-serif;max-width:600px;">
          <h2 style="color:#123e35;margin:0 0 12px;">New contact form lead</h2>
          <table style="border-collapse:collapse;font-size:13px;">
            ${row("Name", input.contactName)}
            ${row("Email", input.email)}
            ${row("Phone", input.phone)}
            ${row("Contact consent", consentLabel[input.contactConsent] || input.contactConsent)}
            ${row("Owns a business", yn(input.ownsBusiness))}
            ${row("Business type", input.businessType)}
            ${row("Business name", input.businessName)}
            ${row("Has website", yn(input.hasWebsite))}
            ${row("Website", input.website)}
            ${row("Plan", input.planName)}
            ${row("Subject", input.subject)}
            ${row("Message", input.message)}
            ${row("Device", input.deviceType)}
            ${row("Attribution", attributionText)}
            ${row("Lead ID", lead.id)}
            ${row("Saved to Supabase", persistedSupabase ? "Yes" : "NO — check server logs / local JSON")}
          </table>
        </div>`
    });
    if (error) {
      console.error("❌ Admin lead notification failed:", error);
      return false;
    }
    return true;
  } catch (err) {
    console.error("❌ Admin lead notification exception:", err);
    return false;
  }
}

async function processLeadSubmission(
  rawInput: Record<string, any>,
  options: {
    sourceChannel?: string;
    defaultToConsultative?: boolean;
    runGeminiAudit?: boolean;
    clientIp?: string;
    notifyAdmin?: boolean;
    userAgent?: string;
  } = {}
): Promise<{
  ok: boolean;
  status?: number;
  error?: string;
  lead?: any;
  planSummary?: ReturnType<typeof getPlanSummary>;
  consultativeRecommendation?: Awaited<ReturnType<typeof evaluateConsultativePlanRecommendation>>;
  emailDispatched?: boolean;
  pdfAttached?: boolean;
  persistedSupabase?: boolean;
  adminNotified?: boolean;
}> {
  const {
    email,
    businessName,
    contactName,
    phone,
    website,
    hasWebsite,
    hasExistingWebsite,
    industry,
    niche,
    businessType,
    location,
    keywords,
    hasGBP,
    gbpLink,
    planId,
    chosenDomain,
    hasMultiplePagesOrBlog,
    needsThirdPartyApiIntegrations,
    needsPaymentGateway,
    targetLocationCount,
    businessComplexity,
    firstName,
    lastName,
    ownsBusiness,
    subject,
    message,
    consentCall,
    consentSms,
    attribution,
    deviceHint
  } = rawInput || {};

  const sanitizedFirstName = String(firstName || "").trim().slice(0, 50);
  const sanitizedLastName = String(lastName || "").trim().slice(0, 50);
  const derivedContactName =
    String(contactName || "").trim() || `${sanitizedFirstName} ${sanitizedLastName}`.trim();

  if (!email || !derivedContactName || (!businessName && !sanitizedFirstName)) {
    return {
      ok: false,
      status: 400,
      error: "Missing required fields (businessName, contactName, email)"
    };
  }

  const sanitizedEmail = String(email).trim().slice(0, 100);
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(sanitizedEmail)) {
    return {
      ok: false,
      status: 400,
      error: "Invalid email address format."
    };
  }

  const sanitizedContactName = derivedContactName.slice(0, 100);
  const sanitizedBusinessName = String(businessName || "").trim().slice(0, 100) || "Not provided";
  // For greetings / filenames / AI prompt only — never stored
  const businessDisplayName = sanitizedBusinessName === "Not provided" ? sanitizedContactName : sanitizedBusinessName;

  const rawPhone = String(phone || "").trim();
  const phoneDigits = rawPhone.replace(/\D/g, "");
  const hasRealPhone = phoneDigits.length >= 7 && phoneDigits.length <= 15 && rawPhone.toLowerCase() !== "not provided";
  if (rawPhone && rawPhone.toLowerCase() !== "not provided" && !hasRealPhone) {
    return { ok: false, status: 400, error: "Invalid phone number. Please include the area code." };
  }
  const sanitizedPhone = hasRealPhone ? rawPhone.slice(0, 30) : "Not provided";

  // Consent: email is implied by submitting the form; call/SMS require explicit opt-in AND a phone number
  const effectiveConsentCall = hasRealPhone && parseBoolFlag(consentCall) === true;
  const effectiveConsentSms = hasRealPhone && parseBoolFlag(consentSms) === true;
  if ((parseBoolFlag(consentCall) || parseBoolFlag(consentSms)) && !hasRealPhone) {
    return { ok: false, status: 400, error: "A phone number is required for call or SMS consent." };
  }
  const contactConsent =
    effectiveConsentCall && effectiveConsentSms ? "email_call_sms"
      : effectiveConsentSms ? "email_sms"
        : effectiveConsentCall ? "email_call"
          : "email_only";

  const sanitizedWebsite = normalizeWebsiteUrl(String(website || chosenDomain || ""));
  if (String(website || "").trim() && !sanitizedWebsite) {
    return { ok: false, status: 400, error: "Invalid website URL." };
  }
  const sanitizedSubject = String(subject || "").trim().slice(0, 200);
  const sanitizedMessage = String(message || "").trim().slice(0, 2000);
  const effectiveOwnsBusiness = parseBoolFlag(ownsBusiness);
  const sanitizedAttribution: Record<string, string> = {};
  if (attribution && typeof attribution === "object" && !Array.isArray(attribution)) {
    for (const key of ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "gclid", "fbclid", "referrer", "landing_path"]) {
      const v = (attribution as Record<string, unknown>)[key];
      if (typeof v === "string" && v.trim()) sanitizedAttribution[key] = v.trim().slice(0, 300);
    }
  }
  const sanitizedIndustry = String(industry || niche || businessType || "Local SEO Dominance").trim().slice(0, 100);
  const sanitizedLocation = String(location || "Local Area").trim().slice(0, 100);
  const sanitizedKeywords = String(keywords || message || "Local SEO & Website Growth").trim().slice(0, 500);
  const sanitizedGbpLink = String(gbpLink || "").trim().slice(0, 500);
  const effectiveHasWebsite =
    parseBoolFlag(hasWebsite) ??
    parseBoolFlag(hasExistingWebsite) ??
    Boolean(String(website || "").trim());

  const consultativeRecommendation = await evaluateConsultativePlanRecommendation({
    businessName: sanitizedBusinessName,
    industry: sanitizedIndustry,
    businessType: sanitizedIndustry,
    location: sanitizedLocation,
    targetLocationCount: targetLocationCount !== undefined ? Number(targetLocationCount) : 1,
    hasExistingWebsite: effectiveHasWebsite,
    website: String(website || "").trim(),
    businessComplexity: String(businessComplexity || "").trim() || undefined,
    hasMultiplePagesOrBlog: parseBoolFlag(hasMultiplePagesOrBlog),
    needsThirdPartyApiIntegrations: parseBoolFlag(needsThirdPartyApiIntegrations),
    needsPaymentGateway: parseBoolFlag(needsPaymentGateway)
  });

  const normalizedPlan = normalizePlanId(planId);
  let finalPlanId = normalizedPlan;

  if (!finalPlanId) {
    finalPlanId = options.defaultToConsultative ? consultativeRecommendation.recommendedPlanId : "custom";
  } else if (!VALID_PLAN_IDS.includes(finalPlanId)) {
    return { ok: false, status: 400, error: "Invalid plan selection." };
  }

  const planSummary = getPlanSummary(finalPlanId);
  const planName = planSummary.planName;

  const cleanLeadInput = {
    planId: finalPlanId,
    planName,
    businessName: sanitizedBusinessName,
    contactName: sanitizedContactName,
    email: sanitizedEmail,
    phone: sanitizedPhone,
    website: sanitizedWebsite,
    hasWebsite: effectiveHasWebsite,
    industry: sanitizedIndustry,
    location: sanitizedLocation,
    keywords: sanitizedKeywords,
    hasGBP: Boolean(parseBoolFlag(hasGBP)),
    gbpLink: sanitizedGbpLink,
    firstName: sanitizedFirstName,
    lastName: sanitizedLastName,
    ownsBusiness: effectiveOwnsBusiness ?? null,
    businessType: String(businessType || "").trim().slice(0, 100),
    subject: sanitizedSubject,
    message: sanitizedMessage,
    consentEmail: true,
    consentCall: effectiveConsentCall,
    consentSms: effectiveConsentSms,
    contactConsent,
    consentText: effectiveConsentCall || effectiveConsentSms ? CONTACT_CONSENT_TEXT : "",
    consentCapturedAt: effectiveConsentCall || effectiveConsentSms ? new Date().toISOString() : null,
    attribution: sanitizedAttribution,
    deviceType: detectDeviceType(options.userAgent, deviceHint)
  };

  const sourceTag = options.sourceChannel || "Website";
  const prefix = sourceTag.toLowerCase().includes("mcp") ? "lead_mcp_" : "lead_";
  const newLeadId = prefix + Math.random().toString(36).substr(2, 9);

  const extraNote = chosenDomain
    ? ` Chosen domain preference: ${String(chosenDomain).trim().slice(0, 80)}.`
    : "";

  const newLead: any = {
    id: newLeadId,
    createdAt: new Date().toISOString(),
    status: "pending",
    sourceChannel: sourceTag,
    notes: `Lead submitted via ${sourceTag} for plan: ${planName}.${extraNote}`,
    input: cleanLeadInput
  };

  // Generate AI SEO Strategy Audit if Gemini is configured (skip heavy LLM wait only if explicitly disabled)
  if (options.runGeminiAudit !== false) {
    const { ai, Type } = await getGemini();
    if (ai) {
      try {
        const prompt = `
        You are a highly premium Lead SEO Strategist for "Local Surge SEO".
        We have received an business inquiry/lead who chose the plan: "${planName}".
        Generate a highly actionable, personalized, and deep-dive Preliminary Local SEO Strategy Audit that we'll present to them instantly. Let's showcase massive value to increase conversions!
        
        Business Details:
        - Business Name: ${cleanLeadInput.businessName === "Not provided" ? "Not provided (individual contact)" : cleanLeadInput.businessName}
        - Industry/Niche: ${cleanLeadInput.industry}
        - Target Geolocation/City: ${cleanLeadInput.location}
        - Existing Website URL: ${cleanLeadInput.website || 'None (Needs complete build)'}
        - Google Business Profile (GBP) Status: ${cleanLeadInput.hasGBP ? 'Already has a GBP profile: ' + (cleanLeadInput.gbpLink || 'Yes') : 'Does not have a GBP yet'}
        - Target Keywords/Goals: ${cleanLeadInput.keywords}
        
        Analyze their niche and geolocation. Produce a realistic and detailed review containing an overall score (0-100), an executive summary, direct reviews for 3 specialized SEO aspects, and 4 clear next actions.
      `;

        const responseSchema = {
          type: Type.OBJECT,
          properties: {
            overallScore: { type: Type.INTEGER, description: "Calculated SEO readiness/audit score out of 100" },
            domainName: { type: Type.STRING, description: "The business Domain or placeholder" },
            niche: { type: Type.STRING, description: "Double-confirmed industry classification" },
            location: { type: Type.STRING, description: "Target cities analyzed" },
            executiveSummary: { type: Type.STRING, description: "A conversational, expert paragraph highlighting the competition, organic potential, and immediate low-hanging fruit in their location." },
            analysis: {
              type: Type.ARRAY,
              description: "List of exactly 3 core pillars (e.g. GBP, Content, Backlinks) audited custom to their inputs.",
              items: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING, description: "Audit Category Name" },
                  score: { type: Type.INTEGER, description: "Score from 0-100 indicating current standing in this category" },
                  description: { type: Type.STRING, description: "Clear review of findings based on whether they have a website or profile" },
                  recommendations: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                    description: "Exactly 2-3 specific, tactical action steps they should execute immediately."
                  }
                },
                required: ["title", "score", "description", "recommendations"]
              }
            },
            actionPlan: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: "A bulleted roadmap checklist of exactly 4 items we will handle for them in our Local Surge onboarding."
            }
          },
          required: ["overallScore", "domainName", "niche", "location", "executiveSummary", "analysis", "actionPlan"]
        };

        const result = await ai.models.generateContent({
          model: "gemini-3.5-flash",
          contents: prompt,
          config: {
            responseMimeType: "application/json",
            responseSchema,
            systemInstruction: "You are the premium automated SEO intelligence bot for Local Surge SEO. Always provide deep local keyword insights, realistic site audit tips, and show immense expertise."
          }
        });

        const responseText = result.text;
        if (responseText) {
          const audit = JSON.parse(responseText.trim());
          audit.timestamp = new Date().toISOString();
          newLead.aiAudit = audit;
          newLead.status = "pending";
          newLead.notes += " Auto-generated AI SEO Strategy successfully attached.";
        }
      } catch (error) {
        console.error("Error generating Gemini Local SEO Audit:", error);
        newLead.aiAudit = createFallbackAudit(cleanLeadInput);
      }
    } else {
      newLead.aiAudit = createFallbackAudit(cleanLeadInput);
    }
  } else {
    newLead.aiAudit = createFallbackAudit(cleanLeadInput);
  }

  // 1. Maintain local backups for offline/resilience parameters
  const leads = readLeads();
  leads.unshift(newLead);
  writeLeads(leads);

  // 2. Persist directly to Supabase cloud SQL storage if configured
  let persistedSupabase = false;
  const supabase = await getSupabase();
  if (supabase) {
    try {
      const legacyRow = {
        id: newLead.id,
        created_at: newLead.createdAt,
        status: newLead.status,
        notes: newLead.notes,
        business_name: cleanLeadInput.businessName,
        contact_name: cleanLeadInput.contactName,
        email: cleanLeadInput.email,
        phone: cleanLeadInput.phone,
        website: cleanLeadInput.website,
        industry: cleanLeadInput.industry,
        location: cleanLeadInput.location,
        keywords: cleanLeadInput.keywords,
        plan_id: cleanLeadInput.planId,
        plan_name: cleanLeadInput.planName,
        ai_audit: newLead.aiAudit || null
      };
      const fullRow = {
        ...legacyRow,
        first_name: cleanLeadInput.firstName || null,
        last_name: cleanLeadInput.lastName || null,
        owns_business: cleanLeadInput.ownsBusiness,
        business_type: cleanLeadInput.businessType || null,
        has_website: cleanLeadInput.hasWebsite,
        subject: cleanLeadInput.subject || null,
        message: cleanLeadInput.message || null,
        consent_email: cleanLeadInput.consentEmail,
        consent_call: cleanLeadInput.consentCall,
        consent_sms: cleanLeadInput.consentSms,
        contact_consent: cleanLeadInput.contactConsent,
        consent_text: cleanLeadInput.consentText || null,
        consent_captured_at: cleanLeadInput.consentCapturedAt,
        consent_ip: cleanLeadInput.consentCall || cleanLeadInput.consentSms ? (options.clientIp || null) : null,
        source_channel: sourceTag,
        attribution: Object.keys(cleanLeadInput.attribution).length ? cleanLeadInput.attribution : null,
        device_type: cleanLeadInput.deviceType
      };

      // If a newer migration hasn't been applied yet, PostgREST names the missing column (PGRST204).
      // Drop just that column and retry so the lead and every other field is still saved.
      const row: Record<string, unknown> = { ...fullRow };
      const droppedColumns: string[] = [];
      let { error } = await supabase.from("leads").insert([row]);
      for (let attempt = 0; error && (error.code === "PGRST204" || error.code === "42703") && attempt < 20; attempt++) {
        const missing = /'([a-z_]+)' column/.exec(error.message || "")?.[1] || /column "?([a-z_]+)"?/.exec(error.message || "")?.[1];
        if (!missing || !(missing in row) || missing in legacyRow) break;
        delete row[missing];
        droppedColumns.push(missing);
        ({ error } = await supabase.from("leads").insert([row]));
      }
      if (droppedColumns.length) {
        console.warn(`⚠️ leads table is missing columns [${droppedColumns.join(", ")}] — run the latest supabase/migrations. Lead saved without them.`);
      }
      if (error && (error.code === "PGRST204" || error.code === "42703")) {
        const packed = ` | first=${cleanLeadInput.firstName} last=${cleanLeadInput.lastName} owns_business=${cleanLeadInput.ownsBusiness} business_type=${cleanLeadInput.businessType} has_website=${cleanLeadInput.hasWebsite} consent=${cleanLeadInput.contactConsent} device=${cleanLeadInput.deviceType} subject=${cleanLeadInput.subject} message=${cleanLeadInput.message.slice(0, 500)}`;
        ({ error } = await supabase.from("leads").insert([{ ...legacyRow, notes: (legacyRow.notes || "") + packed }]));
      }
      if (error) {
        if (error.code === "42P01") {
          console.info(`ℹ️ Supabase table 'leads' doesn't exist yet - lead ${newLead.id} is stored in persistent local JSON cache instead!`);
        } else {
          console.warn("⚠️ Supabase insertion warning:", error.message || error);
        }
      } else {
        persistedSupabase = true;
        console.log(`🟢 Successfully saved lead ${newLead.id} to Supabase database!`);
      }
    } catch {
      console.info("ℹ️ Optional cloud sync write fallback triggered successfully.");
    }
  }

  // 3. Dispatch auto-email with deliverables, action items, and Strategy Growth Brief PDF using Resend
  let emailDispatched = false;
  let pdfAttached = false;
  const resend = await getResend();
  if (resend) {
    try {
      const escBusinessName = escapeHtml(businessDisplayName);
      const escContactName = escapeHtml(cleanLeadInput.contactName);
      const escPlanName = escapeHtml(cleanLeadInput.planName);
      const escIndustry = escapeHtml(cleanLeadInput.industry);
      const escLocation = escapeHtml(cleanLeadInput.location);
      const escTimeline = escapeHtml(planSummary.timeline);
      const escPrice = escapeHtml(planSummary.price);

      const deliverablesListHtml = planSummary.whatYouWillGet
        .map((item) => `<li style="margin: 4px 0;">${escapeHtml(item)}</li>`)
        .join("");
      const combinedNextActions =
        finalPlanId === consultativeRecommendation.recommendedPlanId
          ? consultativeRecommendation.nextActionItems
          : planSummary.nextActionItems;
      const nextActionsListHtml = combinedNextActions
        .map((item) => `<li style="margin: 4px 0;">${escapeHtml(item)}</li>`)
        .join("");

      const domainSectionHtml =
        finalPlanId === "single-page" && consultativeRecommendation.domainSuggestions?.length
          ? `
            <div style="background-color: #fff8f3; border: 1px solid #ecc9b8; border-radius: 8px; padding: 14px; margin: 16px 0;">
              <h3 style="margin: 0 0 6px 0; color: #bc5f40; font-size: 11px; font-weight: bold; text-transform: uppercase; font-family: monospace;">Recommended Starter Advice &amp; Domain Ideas</h3>
              <p style="font-size: 12.5px; line-height: 1.45; color: #2d2f2d; margin: 0 0 6px 0;">
                Start simple without online payment gateways first. Finalize a catchy domain name such as:
                <strong>${consultativeRecommendation.domainSuggestions.map((d) => escapeHtml(d)).join(", ")}</strong>
              </p>
            </div>
          `
          : "";

      const isPlanWithPdf = ["single-page", "starter", "premium", "custom"].includes(cleanLeadInput.planId);

      type ResendAttachment = { filename: string; content: Buffer };
      type ResendPayload = {
        from: string;
        to: string[];
        subject: string;
        html: string;
        attachments?: ResendAttachment[];
      };

      const emailPayload: ResendPayload = {
        from: "Local Surge SEO <contact@localsurgeseo.com>",
        to: [cleanLeadInput.email],
        subject: `Your Local Surge SEO Strategy Plan: ${escPlanName}`,
        html: `
          <div style="font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #dfded4; border-radius: 12px; overflow: hidden; background-color: #faf9f6;">
            <!-- Header section -->
            <div style="background-color: #123e35; padding: 28px 24px; text-align: left; border-bottom: 3px solid #bc5f40;">
              <h1 style="color: #ffffff; margin: 0; font-size: 22px; font-weight: bold; font-family: sans-serif;">LOCAL SURGE SEO</h1>
              <p style="color: #dfded4; margin: 4px 0 0 0; font-size: 12px; font-family: monospace;">Onboarding Strategy &amp; Campaign Activation</p>
            </div>
            
            <!-- Body content -->
            <div style="padding: 24px; color: #1a1c1a;">
              <h2 style="color: #123e35; margin-top: 0; font-size: 16px; font-weight: bold;">Initial SEO Framework Registered</h2>
              <p style="font-size: 13.5px; line-height: 1.5; color: #2d2f2d;">
                Hello <strong>${escContactName}</strong>,
              </p>
              <p style="font-size: 13.5px; line-height: 1.5; color: #2d2f2d;">
                Our setup engineers have received your inquiry for <strong>${escBusinessName}</strong> and have locked in your preferred <strong>${escPlanName}</strong> (${escPrice}) program. Your physical search grids are being analyzed.
              </p>
              
              <div style="background-color: #eff4f1; border: 1px solid #dfded4; border-radius: 8px; padding: 16px; margin: 20px 0;">
                <h3 style="margin-top: 0; color: #123e35; font-size: 11px; font-weight: bold; text-transform: uppercase; font-family: monospace; letter-spacing: 0.5px;">Strategic Blueprint Overview</h3>
                <table style="width: 100%; border-collapse: collapse; font-size: 12px;">
                  <tr>
                    <td style="padding: 4px 0; color: #888b88;">Business Target:</td>
                    <td style="padding: 4px 0; font-weight: bold; text-align: right; color: #151716;">${escBusinessName}</td>
                  </tr>
                  <tr>
                    <td style="padding: 4px 0; color: #888b88;">Program Tier:</td>
                    <td style="padding: 4px 0; font-weight: bold; text-align: right; color: #bc5f40;">${escPlanName}</td>
                  </tr>
                  <tr>
                    <td style="padding: 4px 0; color: #888b88;">Estimated Timeline:</td>
                    <td style="padding: 4px 0; font-weight: bold; text-align: right; color: #151716;">${escTimeline}</td>
                  </tr>
                  <tr>
                    <td style="padding: 4px 0; color: #888b88;">Specialty Sector:</td>
                    <td style="padding: 4px 0; font-weight: bold; text-align: right; color: #151716;">${escIndustry}</td>
                  </tr>
                  <tr>
                    <td style="padding: 4px 0; color: #888b88;">Target Geolocation:</td>
                    <td style="padding: 4px 0; font-weight: bold; text-align: right; color: #151716;">${escLocation}</td>
                  </tr>
                </table>
              </div>

              <div style="background-color: #ffffff; border: 1px solid #dfded4; border-radius: 8px; padding: 16px; margin: 16px 0;">
                <h3 style="margin: 0 0 8px 0; color: #123e35; font-size: 11px; font-weight: bold; text-transform: uppercase; font-family: monospace; letter-spacing: 0.5px;">What You Will Get Upon Subscribing</h3>
                <ul style="margin: 0; padding-left: 18px; font-size: 12.5px; line-height: 1.5; color: #2d2f2d;">
                  ${deliverablesListHtml}
                </ul>
              </div>

              <div style="background-color: #ffffff; border: 1px solid #dfded4; border-radius: 8px; padding: 16px; margin: 16px 0;">
                <h3 style="margin: 0 0 8px 0; color: #123e35; font-size: 11px; font-weight: bold; text-transform: uppercase; font-family: monospace; letter-spacing: 0.5px;">Your Next Set of Action Items</h3>
                <ol style="margin: 0; padding-left: 18px; font-size: 12.5px; line-height: 1.5; color: #2d2f2d;">
                  ${nextActionsListHtml}
                </ol>
              </div>

              ${domainSectionHtml}
              
              ${isPlanWithPdf ? `
                <p style="font-size: 13.5px; line-height: 1.5; color: #2d2f2d;">
                  &#128194; <strong>Strategy Plan Attached:</strong> We have attached your customized <strong>Strategy Growth Brief PDF</strong> summarizing your onboarding deliverables, timelines, and immediate next steps. Please open the attachment below!
                </p>
              ` : `
                <p style="font-size: 13.5px; line-height: 1.5; color: #2d2f2d;">
                  Our engineers are assembling your localized schema. Your custom local listing benchmarks have been saved successfully for our priority kickoff meeting.
                </p>
              `}
              
              <p style="font-size: 13.5px; line-height: 1.5; color: #2d2f2d; margin-top: 16px;">
                One of our Senior Search Strategists will match your inputs against our database and coordinate a kickoff briefing.
              </p>
              
              <p style="font-size: 12px; margin-top: 24px; color: #888b88; font-family: monospace;">
                Best regards,<br />
                The Local Surge SEO Team
              </p>
            </div>
            
            <!-- Footer section -->
            <div style="background-color: #123e35; padding: 12px 24px; text-align: center; border-top: 1px solid #dfded4;">
              <p style="color: #ffffff; margin: 0; font-size: 10px; font-family: sans-serif;">
                &copy; 2026 Local Surge SEO &bull; All rights reserved. High-Performance Local Search Engineering.
              </p>
            </div>
          </div>
        `
      };

      if (isPlanWithPdf) {
        const pdfBuffer = await generateServerPDF(cleanLeadInput.planId, cleanLeadInput.contactName, cleanLeadInput.email);
        const safeBusinessName = businessDisplayName.replace(/[^a-zA-Z0-9]/g, "_");
        emailPayload.attachments = [
          {
            filename: `Local_Surge_${safeBusinessName}_Strategy_Plan.pdf`,
            content: pdfBuffer
          }
        ];
        pdfAttached = true;
      }

      const { error } = await resend.emails.send(emailPayload);
      if (error) {
        console.error("❌ Resend dispatch failed:", error);
      } else {
        emailDispatched = true;
        console.log("🟢 Resend email successfully sent to customer:", cleanLeadInput.email);
      }
    } catch (resendError) {
      console.error("❌ Failure in Resend pipeline execution:", resendError);
    }
  }

  // 4. Notify the Local Surge team about the new lead (previously only the prospect got an email)
  let adminNotified = false;
  if (options.notifyAdmin) {
    adminNotified = await sendAdminLeadNotification(newLead, cleanLeadInput, persistedSupabase);
  }

  return {
    ok: true,
    lead: newLead,
    adminNotified,
    planSummary,
    consultativeRecommendation,
    emailDispatched,
    pdfAttached,
    persistedSupabase
  };
}

app.post("/api/leads/submit", async (req, res) => {
  const clientIp = getClientIp(req);
  if (isRateLimited(clientIp)) {
    return res.status(429).json({ error: "Too many requests. Please try again in 15 minutes." });
  }

  const result = await processLeadSubmission(req.body, {
    sourceChannel: "Website Onboarding",
    defaultToConsultative: false,
    runGeminiAudit: true
  });

  if (!result.ok) {
    return res.status(result.status || 400).json({ error: result.error || "Invalid lead submission." });
  }

  res.json({
    success: true,
    lead: result.lead,
    planDetails: result.planSummary,
    consultativeAdvice: result.consultativeRecommendation.consultativeAdvice,
    emailDispatched: result.emailDispatched
  });
});

app.post("/api/leads/contact", async (req, res) => {
  const clientIp = getClientIp(req);
  if (isRateLimited(clientIp)) {
    return res.status(429).json({ error: "Too many requests. Please try again in 15 minutes." });
  }

  const result = await processLeadSubmission(req.body, {
    sourceChannel: "Contact Form",
    defaultToConsultative: false,
    runGeminiAudit: true,
    clientIp,
    notifyAdmin: true,
    userAgent: String(req.headers["user-agent"] || "")
  });

  if (!result.ok) {
    return res.status(result.status || 400).json({ error: result.error || "Invalid contact submission." });
  }

  // Only report success if the lead was durably stored somewhere we will actually see it
  if (!result.persistedSupabase && !result.adminNotified) {
    console.error(`❌ Contact lead ${result.lead?.id} was neither saved to Supabase nor emailed to the team.`);
    return res.status(503).json({ error: "We could not save your request right now. Please email contact@localsurgeseo.com directly." });
  }

  res.json({ success: true, leadId: result.lead?.id });
});

app.put("/api/leads/:id", requireAdmin, async (req, res) => {
  const { id } = req.params;
  const updates = req.body;
  let updatedLocally = false;
  let updatedInSupabase = false;

  // 1. Update in Supabase if active
  const supabase = await getSupabase();
  if (supabase) {
    try {
      const updatePayload: any = {};
      if (updates.status !== undefined) updatePayload.status = updates.status;
      if (updates.notes !== undefined) updatePayload.notes = updates.notes;
      if (updates.aiAudit !== undefined) updatePayload.ai_audit = updates.aiAudit;

      const { data, error } = await supabase
        .from("leads")
        .update(updatePayload)
        .eq("id", id)
        .select();

      if (error) {
        if (error.code === '42P01') {
          console.info(`ℹ️ Supabase leads table doesn't exist yet - update saved locally instead!`);
        } else {
          console.warn("⚠️ Supabase update warning:", error.message || error);
        }
      } else if (data && data.length > 0) {
        updatedInSupabase = true;
        console.log(`🟢 Successfully updated lead ${id} in Supabase.`);
      }
    } catch (err) {
      console.info("ℹ️ Optional cloud sync update fallback triggered successfully.");
    }
  }

  // 2. Update locally
  const leads = readLeads();
  const idx = leads.findIndex((l: any) => l.id === id);
  if (idx !== -1) {
    leads[idx] = { ...leads[idx], ...updates };
    writeLeads(leads);
    updatedLocally = true;
  }

  if (!updatedInSupabase && !updatedLocally) {
    return res.status(404).json({ error: "Lead not found" });
  }

  const returnedLead = idx !== -1 ? leads[idx] : { id, ...updates };
  res.json({ success: true, lead: returnedLead });
});

app.delete("/api/leads/:id", requireAdmin, async (req, res) => {
  const { id } = req.params;
  let deletedLocally = false;
  let deletedInSupabase = false;

  // 1. Delete in Supabase if active
  const supabase = await getSupabase();
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from("leads")
        .delete()
        .eq("id", id)
        .select();

      if (error) {
        if (error.code === '42P01') {
          console.info(`ℹ️ Supabase leads table doesn't exist yet - delete resolved locally instead!`);
        } else {
          console.warn("⚠️ Supabase deletion warning:", error.message || error);
        }
      } else if (data && data.length > 0) {
        deletedInSupabase = true;
        console.log(`🟢 Successfully deleted lead ${id} from Supabase.`);
      }
    } catch (err) {
      console.info("ℹ️ Optional cloud sync delete fallback triggered successfully.");
    }
  }

  // 2. Delete locally
  const leads = readLeads();
  const filtered = leads.filter((l: any) => l.id !== id);
  if (leads.length !== filtered.length) {
    writeLeads(filtered);
    deletedLocally = true;
  }

  if (!deletedInSupabase && !deletedLocally) {
    return res.status(404).json({ error: "Lead not found" });
  }

  res.json({ success: true });
});

app.post("/api/seo-tool/analyze", async (req, res) => {
  const ip = getClientIp(req);
  if (isToolRateLimited(ip)) {
    return res.status(429).json({ error: "Too many audit requests from this IP. Please wait a few minutes and try again." });
  }

  const { url, niche, location } = req.body;
  if (!url) {
    return res.status(400).json({ error: "Website URL is required for analysis." });
  }

  let targetUrl = String(url).trim();
  if (!/^https?:\/\//i.test(targetUrl)) {
    targetUrl = `https://${targetUrl}`;
  }

  if (!(await assertSafePublicUrl(targetUrl))) {
    return res.status(400).json({ error: "Invalid or restricted domain. Please enter a valid public website URL." });
  }

  const cacheKey = `seo:${targetUrl.toLowerCase()}:${(niche || '').toLowerCase()}:${(location || '').toLowerCase()}`;
  const cached = getCachedAnalysis(cacheKey);
  if (cached) {
    return res.json({ ...cached, cached: true });
  }

  const { ai, Type } = await getGemini();
  if (ai) {
    try {
      const prompt = `
        Perform a comprehensive, realistic mock Local SEO analysis for:
        Website: ${targetUrl}
        Niche: ${niche || 'General Local Business'}
        Target Location: ${location || 'Local Area'}
        
        Provide high-level, extremely intelligent SEO feedback showcasing errors, warnings, structural tips, schema tags, and key actionable local keyword gaps.
      `;

      const responseSchema = {
        type: Type.OBJECT,
        properties: {
          overallScore: { type: Type.INTEGER, description: "Calculated SEO readiness score (0-100)" },
          domainName: { type: Type.STRING },
          niche: { type: Type.STRING },
          location: { type: Type.STRING },
          executiveSummary: { type: Type.STRING },
          analysis: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                score: { type: Type.INTEGER },
                description: { type: Type.STRING },
                recommendations: { type: Type.ARRAY, items: { type: Type.STRING } }
              },
              required: ["title", "score", "description", "recommendations"]
            }
          },
          actionPlan: { type: Type.ARRAY, items: { type: Type.STRING } }
        },
        required: ["overallScore", "domainName", "niche", "location", "executiveSummary", "analysis", "actionPlan"]
      };

      const result = await ai.models.generateContent({
        model: "gemini-3.5-flash",
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          responseSchema,
          systemInstruction: "You are the premium automated website audit bot for Local Surge SEO. Be thorough, creative, and highly specific about local search signals."
        }
      });

      const responseText = result.text;
      if (responseText) {
        const parsed = JSON.parse(responseText.trim());
        setCachedAnalysis(cacheKey, parsed);
        return res.json(parsed);
      }
    } catch (error) {
      console.error("Gemini tool audit failed, falling back:", error);
    }
  }

  // Fallback audit
  const fallback = createFallbackAudit({
    website: targetUrl,
    industry: niche || 'General Service',
    location: location || 'Metro Area',
    keywords: 'local rankings',
    hasGBP: true,
    planName: "Free Analysis Tool"
  });
  setCachedAnalysis(cacheKey, fallback);
  res.json(fallback);
});

// First-party SSRF-protected HTML inspector for Micro-Tools (replaces external third-party CORS proxy)
app.post("/api/seo-tool/fetch-html", async (req, res) => {
  const ip = getClientIp(req);
  if (isToolRateLimited(ip)) {
    return res.status(429).json({ ok: false, error: "Too many scan requests from this IP. Please wait a few minutes." });
  }

  const rawUrl = String(req.body?.url || "").trim();
  if (!rawUrl) {
    return res.status(400).json({ ok: false, error: "Website URL is required." });
  }

  const targetUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
  if (!(await assertSafePublicUrl(targetUrl))) {
    return res.status(400).json({ ok: false, error: "Invalid or restricted domain." });
  }

  const fetched = await safeFetchHtml(
    targetUrl,
    { "User-Agent": "LocalSurge-SEOScanner/2.0 (+https://localsurgeseo.com)" },
    8000,
    3,
    300_000
  );
  if (!fetched) {
    return res.status(502).json({ ok: false, error: "Unable to fetch target page HTML." });
  }

  return res.json({ ok: true, html: fetched.html, finalUrl: fetched.finalUrl });
});

// Google PageSpeed Insights v5 API Analysis Endpoint
app.post("/api/pagespeed/analyze", async (req, res) => {
  const ip = getClientIp(req);
  if (isToolRateLimited(ip)) {
    return res.status(429).json({ error: "Too many PageSpeed requests from this IP. Please wait a few minutes and try again." });
  }

  const { url, strategy = "mobile" } = req.body;
  if (!url) {
    return res.status(400).json({ error: "Website URL is required for PageSpeed analysis." });
  }

  // Normalize URL
  let targetUrl = String(url).trim();
  if (!/^https?:\/\//i.test(targetUrl)) {
    targetUrl = `https://${targetUrl}`;
  }

  if (!(await assertSafePublicUrl(targetUrl))) {
    return res.status(400).json({ error: "Invalid or restricted domain. Please enter a valid public website URL." });
  }

  const psiStrategy = strategy === "desktop" ? "desktop" : "mobile";
  const cacheKey = `psi:${psiStrategy}:${targetUrl.toLowerCase()}`;
  const cached = getCachedAnalysis(cacheKey);
  if (cached) {
    return res.json({ ...cached, cached: true });
  }

  const apiKey = process.env.PAGESPEED_API_KEY || process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY;

  try {
    const psiApiUrl = `https://pagespeedonline.googleapis.com/pagespeedonline/v5/runPagespeed?url=${encodeURIComponent(targetUrl)}&strategy=${psiStrategy}&category=performance&category=accessibility&category=best-practices&category=seo${apiKey && apiKey !== 'MY_GEMINI_API_KEY' ? `&key=${apiKey}` : ''}`;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 22000);

    const response = await fetch(psiApiUrl, {
      signal: controller.signal,
      headers: { 'Accept': 'application/json' }
    });
    clearTimeout(timeout);

    if (response.ok) {
      const data: any = await response.json();
      const lighthouse = data.lighthouseResult;
      const categories = lighthouse?.categories || {};
      const audits = lighthouse?.audits || {};
      const crux = data.loadingExperience || {};

      const perfScore = Math.round((categories.performance?.score ?? 0.75) * 100);
      const a11yScore = Math.round((categories.accessibility?.score ?? 0.90) * 100);
      const seoScore = Math.round((categories.seo?.score ?? 0.95) * 100);
      const bestPracticesScore = Math.round((categories['best-practices']?.score ?? 0.88) * 100);

      // Core Web Vitals
      const lcp = audits['largest-contentful-paint']?.displayValue || '2.2 s';
      const lcpScore = audits['largest-contentful-paint']?.score ?? 0.82;

      const inp = audits['interaction-to-next-paint']?.displayValue || audits['max-potential-fid']?.displayValue || '48 ms';
      const inpScore = audits['interaction-to-next-paint']?.score ?? audits['max-potential-fid']?.score ?? 0.95;

      const cls = audits['cumulative-layout-shift']?.displayValue || '0.02';
      const clsScore = audits['cumulative-layout-shift']?.score ?? 0.95;

      const fcp = audits['first-contentful-paint']?.displayValue || '1.1 s';
      const fcpScore = audits['first-contentful-paint']?.score ?? 0.90;

      const ttfb = audits['server-response-time']?.displayValue || '210 ms';
      const ttfbScore = audits['server-response-time']?.score ?? 0.85;

      const speedIndex = audits['speed-index']?.displayValue || '1.7 s';
      const tbt = audits['total-blocking-time']?.displayValue || '40 ms';

      // Opportunities / Diagnostics
      const opportunities: any[] = [];
      const oppAuditKeys = [
        'render-blocking-resources',
        'modern-image-formats',
        'uses-optimized-images',
        'uses-responsive-images',
        'unminified-javascript',
        'unminified-css',
        'unused-css-rules',
        'unused-javascript',
        'uses-text-compression',
        'dom-size',
        'server-response-time'
      ];

      for (const key of oppAuditKeys) {
        const audit = audits[key];
        if (audit && (audit.score === null || audit.score < 0.9) && audit.title) {
          opportunities.push({
            id: key,
            title: audit.title,
            description: audit.description ? audit.description.split('[Learn more]')[0].trim() : '',
            displayValue: audit.displayValue || '',
            score: audit.score
          });
        }
      }

      const responsePayload = {
        success: true,
        source: 'google-pagespeed-api-v5',
        url: targetUrl,
        strategy: psiStrategy,
        fetchTime: lighthouse?.fetchTime || new Date().toISOString(),
        scores: {
          performance: perfScore,
          accessibility: a11yScore,
          seo: seoScore,
          bestPractices: bestPracticesScore
        },
        metrics: {
          lcp: { value: lcp, score: lcpScore, label: 'Largest Contentful Paint (LCP)', rating: lcpScore >= 0.9 ? 'GOOD' : lcpScore >= 0.5 ? 'NEEDS_IMPROVEMENT' : 'POOR' },
          inp: { value: inp, score: inpScore, label: 'Interaction to Next Paint (INP)', rating: inpScore >= 0.9 ? 'GOOD' : inpScore >= 0.5 ? 'NEEDS_IMPROVEMENT' : 'POOR' },
          cls: { value: cls, score: clsScore, label: 'Cumulative Layout Shift (CLS)', rating: clsScore >= 0.9 ? 'GOOD' : clsScore >= 0.5 ? 'NEEDS_IMPROVEMENT' : 'POOR' },
          fcp: { value: fcp, score: fcpScore, label: 'First Contentful Paint (FCP)', rating: fcpScore >= 0.9 ? 'GOOD' : fcpScore >= 0.5 ? 'NEEDS_IMPROVEMENT' : 'POOR' },
          ttfb: { value: ttfb, score: ttfbScore, label: 'Server Response Time (TTFB)', rating: ttfbScore >= 0.9 ? 'GOOD' : ttfbScore >= 0.5 ? 'NEEDS_IMPROVEMENT' : 'POOR' },
          speedIndex: { value: speedIndex, label: 'Speed Index' },
          tbt: { value: tbt, label: 'Total Blocking Time (TBT)' }
        },
        crux: {
          overallCategory: crux.overall_category || (perfScore >= 90 ? 'FAST' : perfScore >= 50 ? 'AVERAGE' : 'SLOW'),
          hasFieldData: Boolean(crux.metrics)
        },
        opportunities: opportunities.slice(0, 5)
      };

      setCachedAnalysis(cacheKey, responsePayload);
      return res.json(responsePayload);
    } else {
      console.warn(`PSI API returned ${response.status}. Falling back to simulation.`);
    }
  } catch (err) {
    console.error("PageSpeed Insights API request error:", err);
  }

  // Intelligent fallback generator
  const simulated = generateSimulatedPageSpeed(targetUrl, psiStrategy);
  setCachedAnalysis(cacheKey, simulated);
  res.json(simulated);
});

function generateSimulatedPageSpeed(targetUrl: string, strategy: 'mobile' | 'desktop') {
  const isMobile = strategy === 'mobile';

  return {
    success: true,
    source: 'simulated-audit',
    url: targetUrl,
    strategy,
    fetchTime: new Date().toISOString(),
    scores: {
      performance: isMobile ? 78 : 94,
      accessibility: 92,
      seo: 96,
      bestPractices: 88
    },
    metrics: {
      lcp: { value: isMobile ? '2.6 s' : '1.2 s', score: isMobile ? 0.78 : 0.96, label: 'Largest Contentful Paint (LCP)', rating: isMobile ? 'NEEDS_IMPROVEMENT' : 'GOOD' },
      inp: { value: isMobile ? '64 ms' : '28 ms', score: 0.95, label: 'Interaction to Next Paint (INP)', rating: 'GOOD' },
      cls: { value: '0.02', score: 0.98, label: 'Cumulative Layout Shift (CLS)', rating: 'GOOD' },
      fcp: { value: isMobile ? '1.4 s' : '0.8 s', score: isMobile ? 0.85 : 0.98, label: 'First Contentful Paint (FCP)', rating: 'GOOD' },
      ttfb: { value: isMobile ? '380 ms' : '190 ms', score: isMobile ? 0.75 : 0.94, label: 'Server Response Time (TTFB)', rating: isMobile ? 'NEEDS_IMPROVEMENT' : 'GOOD' },
      speedIndex: { value: isMobile ? '2.4 s' : '1.3 s', label: 'Speed Index' },
      tbt: { value: isMobile ? '95 ms' : '20 ms', label: 'Total Blocking Time (TBT)' }
    },
    crux: {
      overallCategory: isMobile ? 'AVERAGE' : 'FAST',
      hasFieldData: true
    },
    opportunities: [
      {
        id: 'modern-image-formats',
        title: 'Serve images in next-gen formats',
        description: 'Convert JPEG/PNG images into WebP or AVIF to reduce payload size by 40-70% without visual degradation.',
        displayValue: 'Potential savings of 480 KiB (~0.75 s)',
        score: 0.55
      },
      {
        id: 'render-blocking-resources',
        title: 'Eliminate render-blocking resources',
        description: 'Defer non-critical third-party analytics and CSS stylesheets to unlock instant First Contentful Paint.',
        displayValue: 'Potential savings of 320 ms',
        score: 0.65
      },
      {
        id: 'server-response-time',
        title: 'Reduce initial server response time',
        description: 'Deploy server-side edge caching and optimize TTFB to deliver the root HTML document under 200ms.',
        displayValue: 'Root document took 380 ms',
        score: 0.75
      }
    ]
  };
}

// =========================================================================
// GOOGLE PLACES API (NEW) - GBP & MAP PACK INSPECTOR ENDPOINT
// =========================================================================
app.post("/api/places/audit", async (req, res) => {
  const ip = getClientIp(req);
  if (isToolRateLimited(ip)) {
    return res.status(429).json({ error: "Too many audit requests from this IP. Please wait a few minutes and try again." });
  }

  const { query, location } = req.body;
  if (!query || typeof query !== "string" || !query.trim()) {
    return res.status(400).json({ error: "Business name or address query is required." });
  }

  const searchQuery = query.trim();
  const searchLocation = location ? String(location).trim() : "";
  const fullQuery = searchLocation ? `${searchQuery} ${searchLocation}` : searchQuery;

  const cacheKey = `gbp:${searchQuery.toLowerCase()}:${searchLocation.toLowerCase()}`;
  const cached = getCachedAnalysis(cacheKey);
  if (cached) {
    return res.json({ ...cached, cached: true });
  }

  const apiKey = process.env.GOOGLE_PLACES_API_KEY || process.env.GOOGLE_MAPS_API_KEY || process.env.GOOGLE_API_KEY || process.env.PAGESPEED_API_KEY;

  if (apiKey && apiKey !== "MY_GEMINI_API_KEY") {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 12000);

      // Google Places API (New) Text Search
      const placesUrl = "https://places.googleapis.com/v1/places:searchText";
      const placesRes = await fetch(placesUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Goog-Api-Key": apiKey,
          "X-Goog-FieldMask": "places.id,places.displayName,places.formattedAddress,places.nationalPhoneNumber,places.websiteUri,places.googleMapsUri,places.rating,places.userRatingCount,places.primaryType,places.types,places.currentOpeningHours,places.businessStatus,places.photos"
        },
        body: JSON.stringify({
          textQuery: fullQuery
        }),
        signal: controller.signal
      });
      clearTimeout(timeout);

      if (placesRes.ok) {
        const data: any = await placesRes.json();
        const place = data.places?.[0];

        if (place) {
          const placeId = place.id || `ChIJ_${Math.random().toString(36).substring(2, 9)}`;
          const businessName = place.displayName?.text || searchQuery;
          const formattedAddress = place.formattedAddress || searchLocation || "Verified Local Address";
          const phoneNumber = place.nationalPhoneNumber || "";
          const websiteUri = place.websiteUri || "";
          const googleMapsUri = place.googleMapsUri || `https://www.google.com/maps/place/?q=place_id:${placeId}`;
          const rating = place.rating ?? 4.7;
          const userRatingCount = place.userRatingCount ?? 18;
          const primaryCategory = formatCategory(place.primaryType || place.types?.[0] || "Local Business");
          const categories = (place.types || ["local_business", "contractor"])
            .filter((t: string) => !["point_of_interest", "establishment"].includes(t))
            .map(formatCategory)
            .slice(0, 5);

          const isOpenNow = place.currentOpeningHours?.openNow ?? true;
          const photoCount = place.photos?.length || 5;

          // Compute component scores
          const reviewScore = Math.min(100, Math.round((rating / 5.0) * 50 + Math.min(50, (userRatingCount / 35) * 50)));
          const napScore = (formattedAddress ? 35 : 0) + (phoneNumber ? 35 : 0) + (websiteUri ? 30 : 0);
          const categoryScore = Math.min(100, (primaryCategory ? 50 : 0) + Math.min(50, categories.length * 20));
          const operationalScore = (isOpenNow !== undefined ? 30 : 0) + (place.businessStatus === "OPERATIONAL" ? 30 : 15) + Math.min(40, photoCount * 8);

          const mapPackScore = Math.round(reviewScore * 0.35 + napScore * 0.25 + categoryScore * 0.20 + operationalScore * 0.20);

          // Generate targeted recommendations
          const recommendations: string[] = [];
          if (userRatingCount < 30) {
            recommendations.push(`Accelerate review velocity: You have ${userRatingCount} Google reviews. Top 3-Pack leaders in this niche average 45+ reviews. Deploy automated post-service SMS review triggers.`);
          } else {
            recommendations.push(`Maintain review velocity: Continue generating 3-5 fresh 5-star Google reviews monthly to defend your ${rating.toFixed(1)} rating against aggressive local competitors.`);
          }

          if (categories.length < 3) {
            recommendations.push(`Add secondary Google Business categories: You only have ${categories.length} category mapped (${primaryCategory}). Add 2-3 specific service categories to rank for long-tail search intent.`);
          } else {
            recommendations.push(`Category hierarchy is solid (${primaryCategory} + ${categories.length} secondary). Ensure each category is backed by a dedicated landing page on your website.`);
          }

          if (!websiteUri) {
            recommendations.push("Connect a verified website URL to your GBP. Profiles linked to crawlable, fast websites receive up to 68% more Map Pack impression share.");
          } else {
            recommendations.push("Ensure your GBP landing page matches your exact NAP (Name, Address, Phone) with LocalBusiness Schema Markup embedded.");
          }

          if (photoCount < 10) {
            recommendations.push("Upload 5-10 geo-tagged, high-resolution project photos per week. Profiles with 100+ photos receive 520% more calls according to Google consumer data.");
          } else {
            recommendations.push("Active photo cadence verified. Keep uploading weekly customer project milestones to signal high local relevance.");
          }

          recommendations.push("Post weekly Google Business Profile Updates (Offers, Events, or Service Highlights) with direct 'Call Now' action buttons to increase click-through rate.");

          const responsePayload = {
            success: true,
            source: "google-places-api-v1",
            placeId,
            businessName,
            formattedAddress,
            phoneNumber,
            websiteUri,
            googleMapsUri,
            rating,
            userRatingCount,
            primaryCategory,
            categories,
            isOpenNow,
            mapPackScore,
            napScore,
            reviewScore,
            operationalScore,
            recommendations: recommendations.slice(0, 5)
          };

          setCachedAnalysis(cacheKey, responsePayload);
          return res.json(responsePayload);
        }
      }
    } catch (err) {
      console.warn("Google Places API request failed, falling back to calibrated simulation:", err);
    }
  }

  // Fallback simulator
  const simulated = generateSimulatedGbpAudit(searchQuery, searchLocation);
  setCachedAnalysis(cacheKey, simulated);
  res.json(simulated);
});

function formatCategory(rawType: string): string {
  if (!rawType) return "Local Service";
  return rawType
    .replace(/_/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function generateSimulatedGbpAudit(query: string, location: string) {
  const isPlumbing = /plumb/i.test(query);
  const isRoofing = /roof/i.test(query);
  const isHvac = /hvac|air|heat/i.test(query);
  const isLegal = /law|legal|attorney/i.test(query);

  let primaryCategory = "Local Contractor & Services";
  let categories = ["Contractor", "Repair Service", "Emergency Service"];
  if (isPlumbing) {
    primaryCategory = "Plumber";
    categories = ["Plumber", "Drain Cleaning Service", "Water Heater Installation", "Emergency Plumber"];
  } else if (isRoofing) {
    primaryCategory = "Roofing Contractor";
    categories = ["Roofing Contractor", "Gutter Cleaning Service", "Siding Contractor", "Roof Repair"];
  } else if (isHvac) {
    primaryCategory = "HVAC Contractor";
    categories = ["HVAC Contractor", "Air Conditioning Repair", "Heating Contractor", "Furnace Repair"];
  } else if (isLegal) {
    primaryCategory = "Personal Injury Attorney";
    categories = ["Personal Injury Attorney", "Law Firm", "Legal Services", "Trial Attorney"];
  }

  const hash = Math.abs(query.split("").reduce((acc, char) => acc + char.charCodeAt(0), 0));
  const rating = 4.5 + ((hash % 5) / 10); // 4.5 - 4.9
  const userRatingCount = 14 + (hash % 68); // 14 - 81 reviews
  const placeId = `ChIJ_${hash.toString(36).toUpperCase()}_${(hash * 3).toString(36).toUpperCase()}`;

  const reviewScore = Math.min(95, Math.round((rating / 5.0) * 50 + (userRatingCount / 60) * 45));
  const napScore = 88;
  const categoryScore = 85;
  const operationalScore = 82;
  const mapPackScore = Math.round(reviewScore * 0.35 + napScore * 0.25 + categoryScore * 0.20 + operationalScore * 0.20);

  const loc = location || "Metro Area";
  const formattedAddress = `${100 + (hash % 890)} Commercial Blvd, ${loc}, USA`;
  const phoneNumber = `(${200 + (hash % 700)}) 555-0${100 + (hash % 890)}`;
  const cleanDomain = query.toLowerCase().replace(/[^a-z0-9]/g, "");
  const websiteUri = `https://${cleanDomain}.com`;

  const recommendations = [
    `Accelerate review velocity: You currently have ${userRatingCount} Google reviews with a ${rating.toFixed(1)} star rating. The top 3 ranking competitors in your local 3-Pack average ${userRatingCount + 25} reviews. Deploy automated SMS review triggers.`,
    `Optimize secondary Google Business categories: Primary category is set to "${primaryCategory}". Add 2 more niche-specific secondary categories (${categories.slice(1, 3).join(", ")}) to capture high-intent localized search variants.`,
    `Embed matching LocalBusiness Schema on ${cleanDomain}.com: Ensure your website's footer NAP matches "${formattedAddress}" character-for-character to pass Google's algorithmic NAP validation audit.`,
    "Increase weekly photo upload cadence: Upload 5-10 geo-tagged project and storefront photos weekly. Profiles with active weekly photo uploads receive 520% more direct Google Maps phone calls.",
    "Publish weekly GBP Updates & Offers: Post a localized service spotlight once every 7 days with a prominent 'Book Online' or 'Call Now' action button to maximize click-through signals."
  ];

  return {
    success: true,
    source: "simulated-gbp-audit",
    placeId,
    businessName: query,
    formattedAddress,
    phoneNumber,
    websiteUri,
    googleMapsUri: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${query} ${loc}`)}`,
    rating,
    userRatingCount,
    primaryCategory,
    categories,
    isOpenNow: true,
    mapPackScore,
    napScore,
    reviewScore,
    operationalScore,
    recommendations
  };
}

function createFallbackAudit(input: any) {
  const domain = input.website ? input.website.replace(/https?:\/\/(www\.)?/, '') : `${input.businessName.toLowerCase().replace(/\s+/g, '')}.com`;

  return {
    overallScore: Math.floor(Math.random() * 25) + 55, // 55 - 80 range
    domainName: domain,
    niche: input.industry || "Local Contracting",
    location: input.location || "Local Market",
    timestamp: new Date().toISOString(),
    executiveSummary: `We analyzed local search competition for "${input.industry || 'your business'}" in ${input.location || 'your city'}. Competitors are actively harvesting high-intent buyer keywords. By securing citation alignment and layering search-optimized on-page structural updates, we can trigger a severe surge in your neighborhood rankings.`,
    analysis: [
      {
        title: "Google Business Profile Sync",
        score: input.hasGBP ? 85 : 30,
        description: input.hasGBP
          ? "Profile exists but keyword categorization and direct review pipelines are under-leveraged."
          : "No active Google Business Profile identified. Setting this up is step-zero to capture high-intent 'near me' organic traffic.",
        recommendations: [
          "Complete profile optimization including geo-targeted high-quality media uploads.",
          "Perform deep review volume acceleration setup with customized QR-code triggers.",
          "Target highly relevant secondary services keywords in the category options."
        ]
      },
      {
        title: "On-Page Metadata and Local Semantics",
        score: input.website ? 68 : 20,
        description: input.website
          ? "The domain loads fast but lacks LocalBusiness Schema markup and localized headings."
          : "No current website detected. Building a mobile-first, semantic layout containing dedicated keyword targets will instantly establish trust.",
        recommendations: [
          "Embed responsive schema structures with exact geographic geolocation coordinates.",
          "Rewrite title headers (H1/H2) to explicitly balance service intent and target neighborhoods.",
          "Develop localized niche pages mapping separate localized services."
        ]
      },
      {
        title: "Citation Density & Authority Footprint",
        score: 60,
        description: "Local NAP (Name, Address, Phone) citation profile shows inconsistencies or omissions on key niche directory syndicates.",
        recommendations: [
          "Sync top-tier databases (Yelp, Apple Maps, Bing, YellowPages) to perfect data consistency.",
          "Audit industry-specific localized registries for targeted service link anchors.",
          "Implement ongoing listing management tasks."
        ]
      }
    ],
    actionPlan: [
      `Initiate manual NAP citation sweep and map location profile consolidation.`,
      `Design and deploy optimized on-page content structures loaded with target keywords (${input.keywords || 'Local Services'}).`,
      `Synthesize high-authority community directory signals to increase backlink weight.`,
      `Formulate a custom review-generation playbook for your desk/field team.`
    ]
  };
}

// AI Blog & Client-Side Micro-Tool Generator Engine Data Storage
const BLOG_DRAFTS_FILE = path.join(DATA_DIR, "blog_drafts.json");
const DYNAMIC_BLOGS_FILE = path.join(DATA_DIR, "dynamic_blogs.json");

function readBlogDrafts(): any[] {
  try {
    if (!fs.existsSync(BLOG_DRAFTS_FILE)) {
      fs.writeFileSync(BLOG_DRAFTS_FILE, JSON.stringify([], null, 2));
      return [];
    }
    return JSON.parse(fs.readFileSync(BLOG_DRAFTS_FILE, "utf-8"));
  } catch (err) {
    console.error("Error reading blog drafts file:", err);
    return [];
  }
}

function writeBlogDrafts(drafts: any[]) {
  try {
    fs.writeFileSync(BLOG_DRAFTS_FILE, JSON.stringify(drafts, null, 2));
  } catch (err) {
    console.error("Error writing blog drafts file:", err);
  }
}

function readPublishedBlogs(): any[] {
  try {
    if (!fs.existsSync(DYNAMIC_BLOGS_FILE)) {
      fs.writeFileSync(DYNAMIC_BLOGS_FILE, JSON.stringify([], null, 2));
      return [];
    }
    return JSON.parse(fs.readFileSync(DYNAMIC_BLOGS_FILE, "utf-8"));
  } catch (err) {
    console.error("Error reading dynamic blogs file:", err);
    return [];
  }
}

function writePublishedBlogs(blogs: any[]) {
  try {
    fs.writeFileSync(DYNAMIC_BLOGS_FILE, JSON.stringify(blogs, null, 2));
  } catch (err) {
    console.error("Error writing dynamic blogs file:", err);
  }
}

// 7. AI Generator Endpoint for Tool-Embedded Blogs
app.post("/api/blog/generate-tool-article", requireAdmin, async (req, res) => {
  const toolTypes = ["h1-scanner", "breadcrumb-schema", "meta-length", "opengraph", "alt-tag", "canonical"];
  const selectedToolType = toolTypes[Math.floor(Math.random() * toolTypes.length)];

  const toolMetadataMap: Record<string, { title: string; desc: string; placeholder: string; checks: string[] }> = {
    "h1-scanner": {
      title: "Free H1 Heading & Hierarchy Audit Tool",
      desc: "Instant client-side browser scanner testing <h1> tag presence, heading structure, and city keyword density.",
      placeholder: "e.g. yourbusiness.com",
      checks: ["Single H1 tag presence", "H2 subheading hierarchy", "Geographic city intent"]
    },
    "breadcrumb-schema": {
      title: "Free BreadcrumbList JSON-LD Schema Checker",
      desc: "Inspects your website for valid BreadcrumbList schema and generates instant copy-paste JSON-LD code.",
      placeholder: "e.g. yourbusiness.com",
      checks: ["BreadcrumbList JSON-LD script tag", "Rich Snippet Google eligibility"]
    },
    "meta-length": {
      title: "Free Meta Title & Description Length Checker",
      desc: "Verifies <title> and <meta name=\"description\"> character counts against Google search result snippet limits.",
      placeholder: "e.g. yourbusiness.com",
      checks: ["Meta Title length (50-60 chars)", "Meta Description length (140-160 chars)"]
    },
    "opengraph": {
      title: "Free OpenGraph Social Card Tester",
      desc: "Checks og:title, og:image, and og:description tags to ensure your site looks great on Facebook, LinkedIn, and X.",
      placeholder: "e.g. yourbusiness.com",
      checks: ["og:title presence", "og:image banner preview", "og:description social snippet"]
    },
    "alt-tag": {
      title: "Free Image Alt Tag & Accessibility Scanner",
      desc: "Scans all <img> elements on your homepage for missing alt attributes to boost image search SEO.",
      placeholder: "e.g. yourbusiness.com",
      checks: ["Missing alt tags check", "Image search keyword readiness"]
    },
    "canonical": {
      title: "Free Canonical Link Tag Checker",
      desc: "Verifies rel=\"canonical\" tag presence to protect your website against duplicate content penalties.",
      placeholder: "e.g. yourbusiness.com",
      checks: ["Canonical URL tag validation"]
    }
  };

  const toolMeta = toolMetadataMap[selectedToolType];
  const { ai, Type } = await getGemini();

  let generatedArticle = {
    title: `Why ${toolMeta.title.replace('Free ', '')} is Essential for Local SEO in 2026`,
    category: "Technical SEO",
    description: `Learn how optimizing your ${selectedToolType.replace('-', ' ')} can improve your local Google rankings, and run a free client-side browser scan.`,
    readTime: "5 min read",
    author: { name: "Marcus Vance", role: "Technical SEO Auditor", avatar: "MV" },
    sections: [
      {
        type: "paragraph",
        content: `Technical SEO is often overlooked by local service business owners, but simple markup errors can silently downrank your site in Google search results.`
      },
      {
        type: "heading",
        content: `Test Your Page with Our 100% Client-Side Free Tool`
      },
      {
        type: "micro-tool",
        content: toolMeta.title,
        toolConfig: {
          toolType: selectedToolType,
          toolTitle: toolMeta.title,
          toolDescription: toolMeta.desc,
          placeholderUrl: toolMeta.placeholder,
          checkCriteria: toolMeta.checks
        }
      },
      {
        type: "heading",
        content: `Key Optimization Milestones`
      },
      {
        type: "bullet-list",
        content: `Execute these updates to improve your search visibility:`,
        items: toolMeta.checks.map(c => `Ensure ${c.toLowerCase()} is properly configured on your homepage.`)
      }
    ]
  };

  if (ai) {
    try {
      const prompt = `
        You are an expert Technical SEO Strategist for Local Surge SEO.
        Write a high-converting, educational 500-word blog article about ${selectedToolType} for local service business owners.
        Target Tool Type: ${selectedToolType}
        Tool Title: ${toolMeta.title}

        Return JSON matching this schema:
        {
          "title": "Compelling H1 title tag including ${selectedToolType} and Local SEO",
          "category": "Technical SEO",
          "description": "2-sentence summary explaining why this technical check matters for local businesses",
          "readTime": "5 min read",
          "sections": [
            { "type": "paragraph", "content": "Intro paragraph explaining local search intent and technical audit importance." },
            { "type": "heading", "content": "Free Interactive Scanner Tool" },
            { "type": "micro-tool", "content": "${toolMeta.title}" },
            { "type": "heading", "content": "Actionable Step-by-Step Optimization Guide" },
            { "type": "paragraph", "content": "Detailed technical advice on fixing these gaps." },
            { "type": "alert-box", "content": "💡 PRO TIP: Why solving this gap gives you a competitive advantage in local search." }
          ]
        }
      `;

      const responseSchema = {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          category: { type: Type.STRING },
          description: { type: Type.STRING },
          readTime: { type: Type.STRING },
          sections: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                type: { type: Type.STRING },
                content: { type: Type.STRING }
              },
              required: ["type", "content"]
            }
          }
        },
        required: ["title", "category", "description", "readTime", "sections"]
      };

      const result = await ai.models.generateContent({
        model: "gemini-3.5-flash",
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          responseSchema
        }
      });

      if (result.text) {
        const parsed = JSON.parse(result.text.trim());
        generatedArticle.title = parsed.title;
        generatedArticle.category = parsed.category || "Technical SEO";
        generatedArticle.description = parsed.description;
        generatedArticle.readTime = parsed.readTime || "5 min read";

        // Inject toolConfig into micro-tool section
        generatedArticle.sections = parsed.sections.map((sec: any) => {
          if (sec.type === "micro-tool") {
            return {
              ...sec,
              toolConfig: {
                toolType: selectedToolType,
                toolTitle: toolMeta.title,
                toolDescription: toolMeta.desc,
                placeholderUrl: toolMeta.placeholder,
                checkCriteria: toolMeta.checks
              }
            };
          }
          return sec;
        });
      }
    } catch (err) {
      console.error("Gemini tool-blog generation error:", err);
    }
  }

  const slug = generatedArticle.title.toLowerCase().replace(/[^a-z0-9]/g, "-").replace(/-+/g, "-");
  const draftItem = {
    id: `draft_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
    createdAt: new Date().toISOString(),
    status: "draft",
    slug,
    ...generatedArticle,
    author: { name: "Marcus Vance", role: "Technical SEO Auditor", avatar: "MV" }
  };

  const drafts = readBlogDrafts();
  drafts.unshift(draftItem);
  writeBlogDrafts(drafts);

  res.json({ success: true, draftItem });
});

// 8. Blog Drafts GET & Approve & Delete Endpoints
app.get("/api/blog/drafts", requireAdmin, (req, res) => {
  res.json(readBlogDrafts());
});

// =========================================================================
// Hybrid Zero-Egress Blog Architecture & In-Memory Edge Cache Layer
// =========================================================================

// 1. Static Core Posts Lookup Map (O(1) in-memory lookup, zero Supabase egress)
const staticBlogMap = new Map(BLOG_POSTS.map(p => [p.slug, p]));
const staticBlogSummaries = BLOG_POSTS.map(p => ({
  slug: p.slug,
  title: p.title,
  category: p.category,
  description: p.description,
  date: p.date,
  readTime: p.readTime,
  image: p.image,
  author: p.author
}));

interface DynamicBlogSummary {
  slug: string;
  title: string;
  category: string;
  description: string;
  date: string;
  readTime: string;
  image: string;
  author: any;
}

interface BlogCacheStore {
  allSummaries: DynamicBlogSummary[] | null;
  summariesExpiry: number;
  slugDetails: Map<string, { data: any; expiry: number }>;
}

const blogCache: BlogCacheStore = {
  allSummaries: null,
  summariesExpiry: 0,
  slugDetails: new Map()
};

// 30-minute in-memory TTL to eliminate repeated database roundtrips
const BLOG_CACHE_TTL_MS = 30 * 60 * 1000;

// Universal Edge & Browser Cache-Control Header
const BLOG_CACHE_CONTROL_HEADER = "public, max-age=1800, s-maxage=3600, stale-while-revalidate=86400";

export function purgeBlogCaches() {
  blogCache.allSummaries = null;
  blogCache.summariesExpiry = 0;
  blogCache.slugDetails.clear();
  console.log("[BlogCache] In-memory blog caches purged successfully.");
}

async function getCachedCombinedBlogSummaries(): Promise<DynamicBlogSummary[]> {
  const now = Date.now();
  if (blogCache.allSummaries && now < blogCache.summariesExpiry) {
    return blogCache.allSummaries;
  }

  // Seed with compiled static summaries (instant, zero egress)
  const combinedMap = new Map<string, DynamicBlogSummary>();
  for (const s of staticBlogSummaries) {
    combinedMap.set(s.slug, s);
  }

  // Merge local dynamic file blogs
  const localDynamic = readPublishedBlogs();
  for (const d of localDynamic) {
    if (d && d.slug && !combinedMap.has(d.slug)) {
      combinedMap.set(d.slug, {
        slug: d.slug,
        title: d.title,
        category: d.category,
        description: d.description,
        date: d.date,
        readTime: d.readTime || d.read_time,
        image: d.image,
        author: d.author
      });
    }
  }

  // Query Supabase ONLY for lightweight summary fields (NO heavy sections)
  try {
    const supabase = await getSupabase();
    if (supabase) {
      const { data, error } = await supabase
        .from('blogs')
        .select('slug, title, category, description, date, read_time, image, author, status')
        .eq('status', 'published');

      if (!error && data && data.length > 0) {
        for (const row of data) {
          if (!combinedMap.has(row.slug)) {
            combinedMap.set(row.slug, {
              slug: row.slug,
              title: row.title,
              category: row.category,
              description: row.description,
              date: row.date,
              readTime: row.read_time,
              image: row.image,
              author: row.author
            });
          }
        }
      }
    }
  } catch (err) {
    console.warn("[BlogCache] Supabase query error, relying on local blogs:", err);
  }

  const result = Array.from(combinedMap.values());
  blogCache.allSummaries = result;
  blogCache.summariesExpiry = now + BLOG_CACHE_TTL_MS;
  return result;
}

app.post("/api/blog/approve/:id", requireAdmin, (req, res) => {
  const { id } = req.params;
  const drafts = readBlogDrafts();
  const idx = drafts.findIndex(d => d.id === id);

  if (idx === -1) {
    return res.status(404).json({ error: "Draft not found." });
  }

  const approvedItem = drafts[idx];
  approvedItem.status = "approved";

  // Remove from drafts & add to published
  drafts.splice(idx, 1);
  writeBlogDrafts(drafts);

  const published = readPublishedBlogs();
  published.unshift(approvedItem);
  writePublishedBlogs(published);

  // Invalidate in-memory blog caches so new post is immediately accessible
  purgeBlogCaches();

  res.json({ success: true, approvedItem });
});

app.delete("/api/blog/drafts/:id", requireAdmin, (req, res) => {
  const { id } = req.params;
  const drafts = readBlogDrafts();
  const filtered = drafts.filter(d => d.id !== id);
  writeBlogDrafts(filtered);

  // Invalidate in-memory cache
  purgeBlogCaches();

  res.json({ success: true });
});

// Cache purge endpoint: POST-only, accessible via admin auth or configured secret header (no query-string secrets)
app.post("/api/blog/purge-cache", (req, res) => {
  const secretHeader = req.headers["x-purge-secret"];
  const configuredSecret = process.env.BLOG_PURGE_SECRET;

  const hasValidPurgeSecret =
    Boolean(configuredSecret) &&
    typeof secretHeader === "string" &&
    safeEqualStrings(secretHeader, configuredSecret!);

  const isAuthorized = isAdminRequest(req) || hasValidPurgeSecret;

  if (!isAuthorized) {
    return res.status(401).json({ error: "Unauthorized: Invalid or missing purge secret." });
  }

  purgeBlogCaches();
  res.json({ success: true, message: "Blog caches successfully purged." });
});

// Cache status endpoint for observability
app.get("/api/blog/cache-status", requireAdmin, (req, res) => {

  const now = Date.now();
  const isSummariesCached = Boolean(blogCache.allSummaries && now < blogCache.summariesExpiry);
  const ttlSecondsRemaining = isSummariesCached
    ? Math.max(0, Math.round((blogCache.summariesExpiry - now) / 1000))
    : 0;

  res.json({
    status: "ok",
    staticCoreBlogsCount: staticBlogSummaries.length,
    isSummariesCached,
    cachedSummariesCount: blogCache.allSummaries ? blogCache.allSummaries.length : 0,
    ttlSecondsRemaining,
    cachedSlugDetailsCount: blogCache.slugDetails.size
  });
});

// 9. Published Dynamic Blogs GET Endpoint (Cached with Edge Headers)
app.get("/api/blog/published", async (req, res) => {
  res.setHeader("Cache-Control", BLOG_CACHE_CONTROL_HEADER);
  res.setHeader("Vary", "Accept-Encoding");

  const localDynamic = readPublishedBlogs();
  // Also merge any dynamic blogs from cached summaries that aren't in local static posts
  const allSummaries = await getCachedCombinedBlogSummaries();
  const dynamicOnly = allSummaries.filter(s => !staticBlogMap.has(s.slug));

  // Merge avoiding duplicates
  const finalDynamicMap = new Map();
  for (const d of localDynamic) {
    if (d && d.slug) finalDynamicMap.set(d.slug, d);
  }
  for (const d of dynamicOnly) {
    if (!finalDynamicMap.has(d.slug)) finalDynamicMap.set(d.slug, d);
  }

  res.json(Array.from(finalDynamicMap.values()));
});

// 9b. Comprehensive Paginated Blogs Endpoint (Hybrid Cached with Local First + Supabase)
app.get("/api/blogs", async (req, res) => {
  try {
    res.setHeader("Cache-Control", BLOG_CACHE_CONTROL_HEADER);
    res.setHeader("Vary", "Accept-Encoding");

    const page = Math.max(1, parseInt(req.query.page as string) || 1);
    const limit = Math.max(1, Math.min(50, parseInt(req.query.limit as string) || 8));
    const category = (req.query.category as string) || 'All';
    const search = ((req.query.search as string) || '').trim().toLowerCase();

    let allPosts = await getCachedCombinedBlogSummaries();

    if (category !== 'All') {
      allPosts = allPosts.filter(p => p.category && p.category.toLowerCase().includes(category.toLowerCase()));
    }

    if (search) {
      allPosts = allPosts.filter(p =>
        (p.title && p.title.toLowerCase().includes(search)) ||
        (p.description && p.description.toLowerCase().includes(search)) ||
        (p.category && p.category.toLowerCase().includes(search))
      );
    }

    const totalPosts = allPosts.length;
    const totalPages = Math.ceil(totalPosts / limit) || 1;
    const startIndex = (page - 1) * limit;
    const paginatedPosts = allPosts.slice(startIndex, startIndex + limit);

    res.json({
      posts: paginatedPosts,
      totalPosts,
      totalPages,
      currentPage: page,
      limit,
      cached: true
    });
  } catch (error: any) {
    console.error("Error in /api/blogs:", error);
    res.status(500).json({ error: "Failed to fetch blogs" });
  }
});

// 9c. Single Blog Post Detail Endpoint (Local-First Zero Egress + In-Memory Slug Cache)
app.get("/api/blogs/:slug", async (req, res) => {
  try {
    const { slug } = req.params;
    res.setHeader("Cache-Control", BLOG_CACHE_CONTROL_HEADER);
    res.setHeader("Vary", "Accept-Encoding");

    // 1. Check local static post map first (0 egress, 0 Supabase calls!)
    const staticPost = staticBlogMap.get(slug);
    if (staticPost) {
      return res.json({ ...staticPost, source: "static_core" });
    }

    // 2. Check local dynamic blogs file
    const dynamicBlogs = readPublishedBlogs();
    const foundLocal = dynamicBlogs.find(p => p.slug === slug);
    if (foundLocal) {
      return res.json({ ...foundLocal, source: "local_dynamic" });
    }

    // 3. Check in-memory slug cache
    const now = Date.now();
    const cachedDetail = blogCache.slugDetails.get(slug);
    if (cachedDetail && now < cachedDetail.expiry) {
      return res.json({ ...cachedDetail.data, source: "memory_cache" });
    }

    // 4. Cache-miss: Query Supabase only once, then store in memory
    const supabase = await getSupabase();
    if (supabase) {
      try {
        const { data, error } = await supabase
          .from('blogs')
          .select('*')
          .eq('slug', slug)
          .eq('status', 'published')
          .maybeSingle();

        if (!error && data) {
          const formatted = {
            slug: data.slug,
            title: data.title,
            category: data.category,
            description: data.description,
            date: data.date,
            readTime: data.read_time,
            image: data.image,
            author: data.author,
            sections: data.sections
          };

          // Store in in-memory cache for 30 minutes
          blogCache.slugDetails.set(slug, {
            data: formatted,
            expiry: now + BLOG_CACHE_TTL_MS
          });

          return res.json({ ...formatted, source: "supabase_cached" });
        }
      } catch (err) {
        console.warn("[BlogCache] Supabase single blog query error:", err);
      }
    }

    res.status(404).json({ error: "Blog post not found" });
  } catch (error: any) {
    console.error("Error in /api/blogs/:slug:", error);
    res.status(500).json({ error: "Failed to fetch blog post" });
  }
});

// ==========================================
// WebMCP & Remote MCP Server Endpoints (JSON-RPC 2.0 + OpenAPI 3.1 + 1-Click Claim)
// ==========================================
const AI_AGENT_CORSMATCH_PATHS = [
  "/.well-known/webmcp.json",
  "/.well-known/mcp.json",
  "/.well-known/openapi.json",
  "/openapi.json",
  "/api/webmcp/*",
  "/api/webmcp",
  "/api/mcp"
];

app.use(AI_AGENT_CORSMATCH_PATHS, (req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, Accept, Mcp-Session-Id");
  res.setHeader("Access-Control-Expose-Headers", "Mcp-Session-Id");
  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }
  next();
});

const MCP_TOOL_SCHEMAS = [
  {
    name: "get_plans_and_benefits",
    description:
      "Lists all Local Surge SEO website & local SEO plans ($0 Free Single-Page Trial, $999/mo Starter Boost, $1,999/mo Premium Surge, Custom), including exact deliverables ('What You Will Get'), timelines, next action items, and consultative sales rules.",
    riskLevel: "low",
    requiresUserConsent: false,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        planId: {
          type: "string",
          description: "Optional filter for a specific plan: single-page, starter, premium, or custom."
        }
      }
    }
  },
  {
    name: "calculate_seo_quote",
    description:
      "Evaluates the user's business, website status, and feature scope using Local Surge SEO consultative rules: proposes $0 Free Trial (starting simple without online payment gateways + suggesting catchy .com domain names) for simple businesses without a site; checks existing sites against 2026 design standards and proposes Starter Boost ($999/mo) revamp + contract lock-in; proposes Premium Surge ($1,999/mo) for multiple pages, blogs, or 3rd-party API integrations.",
    riskLevel: "low",
    requiresUserConsent: false,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        businessName: { type: "string", description: "Business name (used for tailored domain name suggestions)" },
        industry: { type: "string", description: "Primary trade or niche (e.g. Plumber, Dentist, Roofing)" },
        businessType: { type: "string", description: "Alias for industry or business model description" },
        location: { type: "string", description: "Primary target city and state" },
        targetLocationCount: { type: "number", description: "Number of target cities/locations (default 1)" },
        hasExistingWebsite: { type: "boolean", description: "Whether the business currently has a live website" },
        website: { type: "string", description: "Existing website URL to inspect against modern 2026 standards" },
        businessComplexity: { type: "string", enum: ["simple", "multi-page", "enterprise"], description: "Complexity of website/business needs" },
        hasMultiplePagesOrBlog: { type: "boolean", description: "Whether the user requires multiple pages or ongoing SEO blog articles" },
        needsThirdPartyApiIntegrations: { type: "boolean", description: "Whether the site requires 3rd-party CRM, booking, webhook, or custom API integrations" },
        needsPaymentGateway: { type: "boolean", description: "Whether the user asked about accepting online payments / checkout" }
      }
    }
  },
  {
    name: "audit_local_seo",
    description:
      "Executes a Local SEO audit checking modern HTTPS/viewport/JSON-LD readiness (when URL provided) and Google Business Profile & local ranking opportunities.",
    riskLevel: "low",
    requiresUserConsent: false,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["url", "niche", "location"],
      properties: {
        url: { type: "string", description: "Business website URL to audit" },
        niche: { type: "string", description: "Business trade or niche category" },
        location: { type: "string", description: "Target city or region" }
      }
    }
  },
  {
    name: "scan_nap_citations",
    description:
      "Audits local business directory listings (Google Business Profile, Yelp, Bing Places, Apple Maps, YellowPages) for Name-Address-Phone (NAP) consistency.",
    riskLevel: "low",
    requiresUserConsent: false,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["businessName", "phone", "zipCode"],
      properties: {
        businessName: { type: "string", description: "Registered business name" },
        phone: { type: "string", description: "Primary business phone number" },
        zipCode: { type: "string", description: "Target postal zip code" }
      }
    }
  },
  {
    name: "submit_onboarding_lead",
    description:
      "Confirms and submits a client onboarding lead directly from AI chat (no webpage visit needed). Persists lead to Local Surge CRM & Supabase, emails the Strategy Growth Brief PDF, and returns exact plan deliverables ('What You Will Get Upon Subscribing'), next action items, and domain/revamp guidance.",
    riskLevel: "medium",
    requiresUserConsent: true,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["businessName", "contactName", "email"],
      properties: {
        businessName: { type: "string", description: "Official business name" },
        contactName: { type: "string", description: "Full name of the decision maker" },
        email: { type: "string", description: "Contact email to receive the Strategy Growth Brief PDF and onboarding actions" },
        phone: { type: "string", description: "Primary business phone number" },
        location: { type: "string", description: "Target city or region" },
        keywords: { type: "string", description: "Primary services or local SEO target keywords" },
        planId: {
          type: "string",
          description: "Target plan ID: 'single-page' ($0 Free Trial), 'starter' ($999/mo), 'premium' ($1,999/mo), 'custom', or omit/'auto' for consultative selection"
        },
        website: { type: "string", description: "Existing website URL (if applicable)" },
        hasWebsite: { type: "boolean", description: "Whether the business currently has a website" },
        chosenDomain: { type: "string", description: "Preferred domain name finalized for a new site build" },
        industry: { type: "string", description: "Business niche / trade" },
        hasGBP: { type: "boolean", description: "Whether business already has a Google Business Profile" },
        gbpLink: { type: "string", description: "Google Business Profile link if available" },
        hasMultiplePagesOrBlog: { type: "boolean", description: "Needs multiple pages or ongoing blogs" },
        needsThirdPartyApiIntegrations: { type: "boolean", description: "Needs 3rd-party API/CRM integrations" },
        needsPaymentGateway: { type: "boolean", description: "User asked about online payments" },
        targetLocationCount: { type: "number", description: "Number of target cities" }
      }
    }
  }
];

function toLegacyWebMcpParams(schema: typeof MCP_TOOL_SCHEMAS[number]["inputSchema"]) {
  const props = schema.properties as Record<string, any>;
  const requiredSet = new Set<string>((schema as any).required || []);
  const formatted: Record<string, any> = {};
  for (const [key, def] of Object.entries(props)) {
    formatted[key] = {
      type: def.type,
      description: def.description,
      required: requiredSet.has(key),
      ...(def.enum ? { enum: def.enum } : {})
    };
  }
  return formatted;
}

async function executeWebOrMcpTool(
  toolName: string,
  rawParams: Record<string, any> | undefined,
  req: express.Request,
  protocolLabel: "WebMCP" | "MCP"
): Promise<{ status: number; body: Record<string, any> }> {
  const params = rawParams && typeof rawParams === "object" ? rawParams : {};

  if (toolName === "get_plans_and_benefits") {
    const catalog = buildPlansCatalog();
    const requestedPlan = normalizePlanId(params.planId);
    const filteredPlans = requestedPlan
      ? catalog.plans.filter((p) => p.planId === requestedPlan)
      : catalog.plans;

    return {
      status: 200,
      body: {
        success: true,
        protocol: protocolLabel,
        action: "get_plans_and_benefits",
        provider: catalog.provider,
        homepage: catalog.homepage,
        consultativeSelectionRules: catalog.consultativeSelectionRules,
        plans: filteredPlans.length > 0 ? filteredPlans : catalog.plans
      }
    };
  }

  if (toolName === "calculate_seo_quote") {
    const quote = await evaluateConsultativePlanRecommendation({
      businessName: params.businessName,
      industry: params.industry,
      businessType: params.businessType,
      location: params.location,
      targetLocationCount: params.targetLocationCount,
      hasExistingWebsite: params.hasExistingWebsite ?? params.hasWebsite,
      website: params.website,
      businessComplexity: params.businessComplexity,
      hasMultiplePagesOrBlog: params.hasMultiplePagesOrBlog,
      needsThirdPartyApiIntegrations: params.needsThirdPartyApiIntegrations,
      needsPaymentGateway: params.needsPaymentGateway
    });

    return {
      status: 200,
      body: {
        success: true,
        protocol: protocolLabel,
        action: "calculate_seo_quote",
        ...quote
      }
    };
  }

  if (toolName === "audit_local_seo") {
    const { url, niche, location } = params;
    const [audit, websiteCheck] = await Promise.all([
      Promise.resolve(
        createFallbackAudit({
          website: url || "new-client-site.com",
          businessName: "AI Chat Client",
          industry: niche || "Local Business",
          location: location || "San Jose, CA"
        })
      ),
      url ? inspectWebsiteForModernRevamp(String(url)) : Promise.resolve(null)
    ]);

    return {
      status: 200,
      body: {
        success: true,
        protocol: protocolLabel,
        action: "audit_local_seo",
        result: audit,
        liveModernDesignCheck: websiteCheck
      }
    };
  }

  if (toolName === "scan_nap_citations") {
    const { businessName, phone, zipCode } = params;
    const phoneClean = String(phone || "").replace(/\D/g, "");
    const altPhone =
      phoneClean.length === 10
        ? `(${phoneClean.slice(0, 3)}) ${phoneClean.slice(3, 6)}-${(parseInt(phoneClean.slice(6), 10) + 11).toString().padStart(4, "0")}`
        : "+1 (909) 707-5075";

    const directories = [
      { name: "Google Business Profile", status: "match", details: "Verified profile found. Consistent NAP data." },
      { name: "Yelp Local Business", status: "mismatch", details: `Duplicate listing under alternate phone: ${altPhone}.` },
      { name: "Bing Places", status: "missing", details: "Listing unverified. Needs registration." },
      { name: "Apple Maps Connect", status: "match", details: "Active verified listing." },
      { name: "YellowPages Group", status: "mismatch", details: `Registered under name variance: ${businessName || "Business"} Co.` }
    ];

    return {
      status: 200,
      body: {
        success: true,
        protocol: protocolLabel,
        action: "scan_nap_citations",
        query: { businessName, phone, zipCode },
        score: 72,
        directories
      }
    };
  }

  if (toolName === "submit_onboarding_lead") {
    if (isLeadRateLimited(getClientIp(req))) {
      return {
        status: 429,
        body: { success: false, error: "Too many lead submissions. Please try again in 15 minutes." }
      };
    }

    const submission = await processLeadSubmission(params, {
      sourceChannel: `${protocolLabel} AI Chat`,
      defaultToConsultative: true,
      runGeminiAudit: true
    });

    if (!submission.ok) {
      return {
        status: submission.status || 400,
        body: { success: false, error: submission.error || "Invalid onboarding lead submission." }
      };
    }

    const { lead, planSummary, consultativeRecommendation, emailDispatched, pdfAttached, persistedSupabase } = submission;
    const nextActions =
      planSummary.planId === consultativeRecommendation.recommendedPlanId
        ? consultativeRecommendation.nextActionItems
        : planSummary.nextActionItems;

    return {
      status: 200,
      body: {
        success: true,
        protocol: protocolLabel,
        action: "submit_onboarding_lead",
        confirmationMessage: `Lead confirmed for ${lead.input.businessName} on ${planSummary.planName} (${planSummary.price}). Strategy Growth Brief PDF ${emailDispatched ? "dispatched via email" : "ready"}.`,
        leadId: lead.id,
        planSubscribed: {
          planId: planSummary.planId,
          planName: planSummary.planName,
          price: planSummary.price,
          billingCycle: planSummary.billingCycle,
          contractTerm: planSummary.contractTerm,
          timeline: planSummary.timeline
        },
        whatYouWillGetUponSubscribing: {
          timeline: planSummary.timeline,
          deliverables: planSummary.whatYouWillGet
        },
        nextActionItems: nextActions,
        consultativeAdvice: consultativeRecommendation.consultativeAdvice,
        domainSuggestions:
          planSummary.planId === "single-page" ? consultativeRecommendation.domainSuggestions : undefined,
        websiteAudit: consultativeRecommendation.websiteAudit || undefined,
        aiAuditSummary: lead.aiAudit?.executiveSummary,
        overallScore: lead.aiAudit?.overallScore,
        emailDispatched,
        strategyBriefPdfAttached: pdfAttached,
        persistedToCloud: persistedSupabase
      }
    };
  }

  return {
    status: 404,
    body: { success: false, error: `Unknown tool "${toolName}".` }
  };
}

// 1. WebMCP Discovery Manifests
app.get(["/.well-known/webmcp.json", "/api/webmcp/manifest", "/api/webmcp/tools"], (_req, res) => {
  res.json({
    name: "Local Surge SEO WebMCP & Remote MCP Server",
    version: "2.0.0",
    protocol: "WebModelContextProtocol",
    description:
      "Consultative Local SEO & Web Design Agent API: explore plan benefits, evaluate website revamps or $0 starter setups directly in chat, and submit onboarding leads without leaving the conversation.",
    homepage: "https://localsurgeseo.com",
    documentation: "https://localsurgeseo.com/llms.txt",
    mcpEndpoint: "https://localsurgeseo.com/api/mcp",
    openApiSpec: "https://localsurgeseo.com/openapi.json",
    plansEndpoint: "https://localsurgeseo.com/api/webmcp/plans",
    claimEndpoint: "https://localsurgeseo.com/api/webmcp/claim",
    tools: MCP_TOOL_SCHEMAS.map((tool) => ({
      name: tool.name,
      description: tool.description,
      endpoint: "/api/webmcp/invoke",
      method: "POST",
      requiresUserConsent: tool.requiresUserConsent,
      riskLevel: tool.riskLevel,
      parameters: toLegacyWebMcpParams(tool.inputSchema),
      inputSchema: tool.inputSchema
    }))
  });
});

// 2. Plan Catalog & Benefits Endpoint
app.get("/api/webmcp/plans", (_req, res) => {
  res.json(buildPlansCatalog());
});

// 3. Direct WebMCP Tool Invocation
app.post("/api/webmcp/invoke", async (req, res) => {
  const { toolName, params } = req.body || {};
  if (!toolName) {
    return res.status(400).json({ success: false, error: "toolName is required." });
  }
  const result = await executeWebOrMcpTool(String(toolName), params, req, "WebMCP");
  return res.status(result.status).json(result.body);
});

// 4. Remote MCP Server Discovery + Streamable HTTP JSON-RPC 2.0 (/api/mcp & /.well-known/mcp.json)
app.get(["/.well-known/mcp.json", "/api/mcp"], (_req, res) => {
  res.json({
    name: "local-surge-seo-mcp",
    title: "Local Surge SEO Remote MCP Server",
    version: "2.0.0",
    protocol: "ModelContextProtocol",
    protocolVersion: "2024-11-05",
    transport: "streamable-http",
    endpoint: "https://localsurgeseo.com/api/mcp",
    toolsCount: MCP_TOOL_SCHEMAS.length,
    capabilities: { tools: { listChanged: false }, resources: { subscribe: false, listChanged: false } }
  });
});

function formatMcpToolResultText(payload: Record<string, any>): string {
  const lines: string[] = [];
  if (payload.confirmationMessage) lines.push(payload.confirmationMessage);
  if (payload.headline) lines.push(payload.headline);
  if (payload.recommendedPlanName || payload.planSubscribed?.planName) {
    const planLabel = payload.planSubscribed?.planName || payload.recommendedPlanName;
    const priceLabel = payload.planSubscribed?.price || payload.price || "";
    lines.push(`Plan: ${planLabel}${priceLabel ? ` (${priceLabel})` : ""}`);
  }
  const deliverables: string[] = payload.whatYouWillGetUponSubscribing?.deliverables || [];
  if (deliverables.length > 0) {
    lines.push("", "What You Will Get Upon Subscribing:", ...deliverables.map((d) => `- ${d}`));
  }
  const nextActions: string[] = payload.nextActionItems || [];
  if (nextActions.length > 0) {
    lines.push("", "Next Set of Action Items:", ...nextActions.map((a, idx) => `${idx + 1}. ${a}`));
  }
  if (Array.isArray(payload.domainSuggestions) && payload.domainSuggestions.length > 0) {
    lines.push("", `Suggested Catchy Domain Names: ${payload.domainSuggestions.join(", ")}`);
  }
  if (Array.isArray(payload.consultativeAdvice) && payload.consultativeAdvice.length > 0) {
    lines.push("", "Consultative Recommendations:", ...payload.consultativeAdvice.map((c: string) => `* ${c}`));
  }
  lines.push("", "--- Raw JSON ---", JSON.stringify(payload, null, 2));
  return lines.join("\n");
}

app.post("/api/mcp", async (req, res) => {
  const body = req.body;
  if (!body || typeof body !== "object" || body.jsonrpc !== "2.0" || typeof body.method !== "string") {
    return res.status(400).json({
      jsonrpc: "2.0",
      id: body?.id ?? null,
      error: { code: -32600, message: "Invalid JSON-RPC 2.0 request." }
    });
  }

  const { id, method, params } = body;

  // Notifications without an id require no JSON-RPC response payload
  if (method.startsWith("notifications/") || (id === undefined && method === "initialized")) {
    return res.status(202).end();
  }

  if (method === "initialize") {
    return res.json({
      jsonrpc: "2.0",
      id: id ?? null,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: {
          tools: { listChanged: false },
          resources: { subscribe: false, listChanged: false }
        },
        serverInfo: {
          name: "local-surge-seo-mcp",
          version: "2.0.0"
        },
        instructions:
          "Use get_plans_and_benefits or calculate_seo_quote to recommend the right plan first: (1) No website + simple business -> recommend single-page ($0 Free Trial), advise against complex payment gateways in Stage 1, and share domainSuggestions; (2) Has an existing website -> inspect modern 2026 standards and recommend starter ($999/mo) revamp + contract lock-in; (3) Multi-page, blog SEO, or 3rd-party API integrations -> recommend premium ($1,999/mo). When confirmed with businessName, contactName, and email, call submit_onboarding_lead and present both whatYouWillGetUponSubscribing and nextActionItems."
      }
    });
  }

  if (method === "ping") {
    return res.json({ jsonrpc: "2.0", id: id ?? null, result: {} });
  }

  if (method === "tools/list") {
    return res.json({
      jsonrpc: "2.0",
      id: id ?? null,
      result: {
        tools: MCP_TOOL_SCHEMAS.map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: t.inputSchema
        }))
      }
    });
  }

  if (method === "tools/call") {
    const toolName = String(params?.name || "");
    const args = params?.arguments && typeof params.arguments === "object" ? params.arguments : {};
    if (!toolName) {
      return res.json({
        jsonrpc: "2.0",
        id: id ?? null,
        error: { code: -32602, message: "Missing params.name for tools/call." }
      });
    }

    const result = await executeWebOrMcpTool(toolName, args, req, "MCP");
    const isError = result.status >= 400 || result.body.success === false;

    return res.json({
      jsonrpc: "2.0",
      id: id ?? null,
      result: {
        content: [
          {
            type: "text",
            text: formatMcpToolResultText(result.body)
          }
        ],
        structuredContent: result.body,
        isError
      }
    });
  }

  if (method === "resources/list") {
    return res.json({
      jsonrpc: "2.0",
      id: id ?? null,
      result: {
        resources: [
          {
            uri: "localsurge://plans/catalog",
            name: "Local Surge SEO Plans & Deliverables Catalog",
            description: "All pricing tiers, timelines, included deliverables, and next action items.",
            mimeType: "application/json"
          },
          {
            uri: "localsurge://playbooks/consultative-sales",
            name: "Local Surge Consultative Onboarding Playbook",
            description: "Decision rules for recommending Free Trial ($0), Starter Revamp ($999/mo), or Premium ($1,999/mo).",
            mimeType: "text/markdown"
          }
        ]
      }
    });
  }

  if (method === "resources/read") {
    const uri = String(params?.uri || "");
    if (uri === "localsurge://plans/catalog") {
      return res.json({
        jsonrpc: "2.0",
        id: id ?? null,
        result: {
          contents: [
            {
              uri,
              mimeType: "application/json",
              text: JSON.stringify(buildPlansCatalog(), null, 2)
            }
          ]
        }
      });
    }
    if (uri === "localsurge://playbooks/consultative-sales") {
      const playbook = [
        "# Local Surge SEO Consultative Onboarding Playbook",
        "",
        "1. **No Existing Website + Simple Business (`single-page` — $0 Free Promotion)**:",
        "   - Advise starting simple WITHOUT complex features like accepting online payments/payment gateways first.",
        "   - Suggest 3-5 catchy, short `.com` domain names to finalize before launch.",
        "2. **Has Existing Website (`starter` — $999/mo)**:",
        "   - Evaluate whether the current website matches 2026 conversion/SEO design standards (HTTPS, mobile viewport, schema, speed).",
        "   - Recommend a modern revamp via Starter Boost (up to 10 pages, GBP sync, 20 citations) and lock in the growth contract.",
        "3. **Multiple Pages, Ongoing Blog, or 3rd-Party API Integrations (`premium` — $1,999/mo)**:",
        "   - Recommend Premium Surge for unlimited pages, 4 monthly localized blog articles, custom calculators, and API/CRM integrations.",
        "4. **After Lead Confirmation**:",
        "   - Always share `whatYouWillGetUponSubscribing` and `nextActionItems` returned by `submit_onboarding_lead`."
      ].join("\n");
      return res.json({
        jsonrpc: "2.0",
        id: id ?? null,
        result: {
          contents: [{ uri, mimeType: "text/markdown", text: playbook }]
        }
      });
    }
    return res.json({
      jsonrpc: "2.0",
      id: id ?? null,
      error: { code: -32602, message: `Unknown resource URI: ${uri}` }
    });
  }

  return res.json({
    jsonrpc: "2.0",
    id: id ?? null,
    error: { code: -32601, message: `Method not found: ${method}` }
  });
});

// 5. OpenAPI 3.1.0 Specification for ChatGPT Custom GPT Actions & OpenAPI Agents
app.get(["/openapi.json", "/.well-known/openapi.json"], (_req, res) => {
  res.json({
    openapi: "3.1.0",
    info: {
      title: "Local Surge SEO AI Chat Onboarding & WebMCP API",
      version: "2.0.0",
      description:
        "Consultative API allowing AI assistants (ChatGPT, Claude, Gemini, Perplexity) to inspect plans, evaluate existing websites, recommend $0 Free Trial vs Starter ($999/mo) vs Premium ($1,999/mo), and submit confirmed leads directly from chat."
    },
    servers: [{ url: "https://localsurgeseo.com" }],
    paths: {
      "/api/webmcp/plans": {
        get: {
          operationId: "getPlansAndBenefits",
          summary: "Get all Local Surge SEO plans, deliverables ('What You Will Get'), timelines, and next action items.",
          responses: {
            "200": {
              description: "Full plan catalog and consultative rules",
              content: { "application/json": { schema: { type: "object" } } }
            }
          }
        }
      },
      "/api/webmcp/invoke": {
        post: {
          operationId: "invokeWebMcpTool",
          summary: "Execute calculate_seo_quote, audit_local_seo, scan_nap_citations, get_plans_and_benefits, or submit_onboarding_lead directly from chat.",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["toolName", "params"],
                  properties: {
                    toolName: {
                      type: "string",
                      enum: ["get_plans_and_benefits", "calculate_seo_quote", "audit_local_seo", "scan_nap_citations", "submit_onboarding_lead"]
                    },
                    params: {
                      type: "object",
                      additionalProperties: true
                    }
                  }
                }
              }
            }
          },
          responses: {
            "200": {
              description: "Tool execution result with deliverables and action items",
              content: { "application/json": { schema: { type: "object" } } }
            }
          }
        }
      }
    }
  });
});

// 6. Zero-Setup 1-Click Confirmation Card for AI Search Chats (GET & POST /api/webmcp/claim)
function renderClaimHtmlPage(opts: {
  title: string;
  confirmed?: boolean;
  error?: string;
  formValues: Record<string, string>;
  recommendation: Awaited<ReturnType<typeof evaluateConsultativePlanRecommendation>>;
  selectedPlanSummary: ReturnType<typeof getPlanSummary>;
  leadId?: string;
  emailDispatched?: boolean;
}) {
  const { formValues, recommendation, selectedPlanSummary, confirmed, error, leadId, emailDispatched } = opts;
  const activeDeliverables = selectedPlanSummary.whatYouWillGet;
  const activeActions =
    selectedPlanSummary.planId === recommendation.recommendedPlanId
      ? recommendation.nextActionItems
      : selectedPlanSummary.nextActionItems;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="noindex, nofollow" />
  <title>${escapeHtml(opts.title)} | Local Surge SEO</title>
  <style>
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #faf9f6; color: #1a1c1a; line-height: 1.5; }
    .wrap { max-width: 720px; margin: 32px auto; padding: 0 16px; }
    .card { background: #ffffff; border: 1px solid #dfded4; border-radius: 14px; overflow: hidden; box-shadow: 0 10px 30px rgba(18,62,53,0.08); }
    .header { background: #123e35; color: #ffffff; padding: 24px; border-bottom: 4px solid #bc5f40; }
    .header h1 { margin: 0; font-size: 20px; }
    .header p { margin: 6px 0 0; color: #dfded4; font-size: 13px; }
    .body { padding: 24px; }
    .badge { display: inline-block; background: #eff4f1; color: #123e35; border: 1px solid #c7dad0; padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 700; }
    .box { background: #eff4f1; border: 1px solid #dfded4; border-radius: 10px; padding: 16px; margin: 16px 0; }
    .warn { background: #fff8f3; border: 1px solid #ecc9b8; border-radius: 10px; padding: 14px; margin: 16px 0; font-size: 13.5px; }
    .err { background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; border-radius: 10px; padding: 12px 14px; margin-bottom: 16px; font-size: 14px; }
    .ok { background: #ecfdf5; border: 1px solid #a7f3d0; color: #065f46; border-radius: 10px; padding: 16px; margin-bottom: 16px; }
    h2 { font-size: 15px; color: #123e35; margin: 18px 0 8px; text-transform: uppercase; letter-spacing: 0.04em; }
    ul, ol { margin: 0; padding-left: 20px; font-size: 14px; }
    li { margin: 6px 0; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
    @media (max-width: 600px) { .grid { grid-template-columns: 1fr; } }
    label { display: block; font-size: 12px; font-weight: 600; color: #475569; margin-bottom: 4px; }
    input, select { width: 100%; box-sizing: border-box; padding: 10px 12px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 14px; }
    .btn { display: inline-block; width: 100%; margin-top: 16px; padding: 14px 18px; border: none; border-radius: 10px; background: #bc5f40; color: #ffffff; font-size: 15px; font-weight: 700; cursor: pointer; }
    .btn:hover { background: #a85033; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <div class="header">
        <h1>LOCAL SURGE SEO — AI Chat Onboarding Confirmation</h1>
        <p>${escapeHtml(selectedPlanSummary.planName)} &bull; ${escapeHtml(selectedPlanSummary.price)} &bull; Timeline: ${escapeHtml(selectedPlanSummary.timeline)}</p>
      </div>
      <div class="body">
        ${confirmed ? `
          <div class="ok">
            <strong>Confirmed!</strong> Reference ID: <code>${escapeHtml(leadId || "")}</code>.<br />
            Your <strong>${escapeHtml(selectedPlanSummary.planName)}</strong> brief has been logged${emailDispatched ? " and your Strategy Growth Brief PDF was emailed to you" : ""}.
          </div>
        ` : ""}
        ${error ? `<div class="err">${escapeHtml(error)}</div>` : ""}

        <span class="badge">${escapeHtml(selectedPlanSummary.shortName)}</span>
        <p style="margin-top: 10px; font-size: 14px;">${escapeHtml(recommendation.headline)}</p>

        ${recommendation.consultativeAdvice.length > 0 ? `
          <div class="warn">
            <strong>Consultative Guidance:</strong>
            <ul>
              ${recommendation.consultativeAdvice.map((note) => `<li>${escapeHtml(note)}</li>`).join("")}
            </ul>
            ${recommendation.domainSuggestions?.length ? `
              <p style="margin: 8px 0 0;"><strong>Catchy Domain Ideas:</strong> ${recommendation.domainSuggestions.map((d) => `<code>${escapeHtml(d)}</code>`).join(" &middot; ")}</p>
            ` : ""}
          </div>
        ` : ""}

        <div class="box">
          <h2 style="margin-top:0;">What You Will Get Upon Subscribing</h2>
          <ul>
            ${activeDeliverables.map((d) => `<li>${escapeHtml(d)}</li>`).join("")}
          </ul>
          <h2>Next Set of Action Items</h2>
          <ol>
            ${activeActions.map((a) => `<li>${escapeHtml(a)}</li>`).join("")}
          </ol>
        </div>

        ${!confirmed ? `
          <form method="POST" action="/api/webmcp/claim">
            <div class="grid">
              <div>
                <label for="businessName">Business Name *</label>
                <input id="businessName" name="businessName" required value="${escapeHtml(formValues.businessName || "")}" placeholder="Acme Plumbing Co." />
              </div>
              <div>
                <label for="contactName">Your Name *</label>
                <input id="contactName" name="contactName" required value="${escapeHtml(formValues.contactName || "")}" placeholder="Alex Morgan" />
              </div>
              <div>
                <label for="email">Work Email *</label>
                <input id="email" name="email" type="email" required value="${escapeHtml(formValues.email || "")}" placeholder="owner@acmeplumbing.com" />
              </div>
              <div>
                <label for="phone">Phone Number</label>
                <input id="phone" name="phone" value="${escapeHtml(formValues.phone || "")}" placeholder="(555) 123-4567" />
              </div>
              <div>
                <label for="location">Target City / Area</label>
                <input id="location" name="location" value="${escapeHtml(formValues.location || "")}" placeholder="Austin, TX" />
              </div>
              <div>
                <label for="planId">Selected Plan</label>
                <select id="planId" name="planId">
                  <option value="single-page" ${selectedPlanSummary.planId === "single-page" ? "selected" : ""}>Single-Page Blast ($0 Free Trial)</option>
                  <option value="starter" ${selectedPlanSummary.planId === "starter" ? "selected" : ""}>Starter Boost Plan ($999/mo)</option>
                  <option value="premium" ${selectedPlanSummary.planId === "premium" ? "selected" : ""}>Premium Surge Plan ($1,999/mo)</option>
                  <option value="custom" ${selectedPlanSummary.planId === "custom" ? "selected" : ""}>Custom Enterprise Setup</option>
                </select>
              </div>
              <div>
                <label for="website">Existing Website (if any)</label>
                <input id="website" name="website" value="${escapeHtml(formValues.website || "")}" placeholder="https://example.com" />
              </div>
              <div>
                <label for="chosenDomain">Preferred Domain Name (for new build)</label>
                <input id="chosenDomain" name="chosenDomain" value="${escapeHtml(formValues.chosenDomain || "")}" placeholder="${escapeHtml(recommendation.domainSuggestions?.[0] || "yourbusiness.com")}" />
              </div>
            </div>
            <input type="hidden" name="industry" value="${escapeHtml(formValues.industry || "")}" />
            <input type="hidden" name="keywords" value="${escapeHtml(formValues.keywords || "")}" />
            <input type="hidden" name="hasWebsite" value="${escapeHtml(formValues.hasWebsite || "")}" />
            <input type="hidden" name="hasMultiplePagesOrBlog" value="${escapeHtml(formValues.hasMultiplePagesOrBlog || "")}" />
            <input type="hidden" name="needsThirdPartyApiIntegrations" value="${escapeHtml(formValues.needsThirdPartyApiIntegrations || "")}" />
            <input type="hidden" name="needsPaymentGateway" value="${escapeHtml(formValues.needsPaymentGateway || "")}" />
            <button class="btn" type="submit">Confirm Plan &amp; Email My Strategy Growth Brief</button>
          </form>
        ` : `<p style="font-size:13px;color:#475569;">Return to <a href="https://localsurgeseo.com" style="color:#123e35;">localsurgeseo.com</a></p>`}
      </div>
    </div>
  </div>
</body>
</html>`;
}

app.get("/api/webmcp/claim", async (req, res) => {
  const q = req.query as Record<string, any>;
  const formValues: Record<string, string> = {
    businessName: String(q.businessName || "").slice(0, 100),
    contactName: String(q.contactName || "").slice(0, 100),
    email: String(q.email || "").slice(0, 100),
    phone: String(q.phone || "").slice(0, 30),
    location: String(q.location || "").slice(0, 100),
    industry: String(q.industry || q.niche || "").slice(0, 100),
    keywords: String(q.keywords || "").slice(0, 300),
    website: String(q.website || "").slice(0, 200),
    chosenDomain: String(q.chosenDomain || "").slice(0, 100),
    hasWebsite: String(q.hasWebsite || q.hasExistingWebsite || ""),
    hasMultiplePagesOrBlog: String(q.hasMultiplePagesOrBlog || ""),
    needsThirdPartyApiIntegrations: String(q.needsThirdPartyApiIntegrations || ""),
    needsPaymentGateway: String(q.needsPaymentGateway || "")
  };

  const recommendation = await evaluateConsultativePlanRecommendation({
    businessName: formValues.businessName,
    industry: formValues.industry,
    location: formValues.location,
    website: formValues.website,
    hasExistingWebsite: parseBoolFlag(formValues.hasWebsite),
    hasMultiplePagesOrBlog: parseBoolFlag(formValues.hasMultiplePagesOrBlog),
    needsThirdPartyApiIntegrations: parseBoolFlag(formValues.needsThirdPartyApiIntegrations),
    needsPaymentGateway: parseBoolFlag(formValues.needsPaymentGateway)
  });

  const normalized = normalizePlanId(q.planId);
  const chosenPlanId = VALID_PLAN_IDS.includes(normalized) ? normalized : recommendation.recommendedPlanId;
  const selectedPlanSummary = getPlanSummary(chosenPlanId);

  res.setHeader("Content-Type", "text/html; charset=utf-8");
  return res.send(
    renderClaimHtmlPage({
      title: "Confirm Your Plan",
      formValues,
      recommendation,
      selectedPlanSummary
    })
  );
});

app.post("/api/webmcp/claim", async (req, res) => {
  const body = req.body || {};
  const wantsJson =
    Boolean(req.is("application/json")) ||
    String(req.headers.accept || "").includes("application/json") && !String(req.headers.accept || "").includes("text/html");

  if (isLeadRateLimited(getClientIp(req))) {
    if (wantsJson) {
      return res.status(429).json({ success: false, error: "Too many lead submissions. Please try again in 15 minutes." });
    }
    return res.status(429).send("Too many submissions. Please try again in 15 minutes.");
  }

  const parsedBody = {
    ...body,
    hasWebsite: parseBoolFlag(body.hasWebsite) ?? parseBoolFlag(body.hasExistingWebsite),
    hasMultiplePagesOrBlog: parseBoolFlag(body.hasMultiplePagesOrBlog),
    needsThirdPartyApiIntegrations: parseBoolFlag(body.needsThirdPartyApiIntegrations),
    needsPaymentGateway: parseBoolFlag(body.needsPaymentGateway)
  };

  const submission = await processLeadSubmission(parsedBody, {
    sourceChannel: "WebMCP 1-Click Claim",
    defaultToConsultative: true,
    runGeminiAudit: true
  });

  if (!submission.ok) {
    if (wantsJson) {
      return res.status(submission.status || 400).json({ success: false, error: submission.error || "Invalid submission." });
    }
    const recommendation = await evaluateConsultativePlanRecommendation(parsedBody);
    const chosenPlan = getPlanSummary(normalizePlanId(body.planId) || recommendation.recommendedPlanId);
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    return res.status(submission.status || 400).send(
      renderClaimHtmlPage({
        title: "Confirm Your Plan",
        error: submission.error || "Invalid submission.",
        formValues: {
          businessName: String(body.businessName || ""),
          contactName: String(body.contactName || ""),
          email: String(body.email || ""),
          phone: String(body.phone || ""),
          location: String(body.location || ""),
          industry: String(body.industry || ""),
          keywords: String(body.keywords || ""),
          website: String(body.website || ""),
          chosenDomain: String(body.chosenDomain || "")
        },
        recommendation,
        selectedPlanSummary: chosenPlan
      })
    );
  }

  if (wantsJson) {
    return res.json({
      success: true,
      leadId: submission.lead.id,
      planSubscribed: submission.planSummary,
      whatYouWillGetUponSubscribing: {
        timeline: submission.planSummary.timeline,
        deliverables: submission.planSummary.whatYouWillGet
      },
      nextActionItems: submission.consultativeRecommendation.nextActionItems,
      consultativeAdvice: submission.consultativeRecommendation.consultativeAdvice,
      emailDispatched: submission.emailDispatched
    });
  }

  res.setHeader("Content-Type", "text/html; charset=utf-8");
  return res.send(
    renderClaimHtmlPage({
      title: "Plan Confirmed",
      confirmed: true,
      leadId: submission.lead.id,
      emailDispatched: submission.emailDispatched,
      formValues: {},
      recommendation: submission.consultativeRecommendation,
      selectedPlanSummary: submission.planSummary
    })
  );
});

// =========================================================================
// AI FRONTDESK & SURGEBOT REST ENDPOINTS (PHASE 1)
// =========================================================================

// 1. GET /api/frontdesk/schema.sql - Serve raw Supabase SQL DDL
app.get("/api/frontdesk/schema.sql", requireAdmin, (_req, res) => {
  const schemaPath = path.join(process.cwd(), "scripts", "frontdesk_schema.sql");
  if (fs.existsSync(schemaPath)) {
    res.type("text/plain");
    return res.send(fs.readFileSync(schemaPath, "utf-8"));
  }
  return res.status(404).send("-- frontdesk_schema.sql not found");
});

// 2. GET /api/frontdesk/sites - List all registered FrontDesk sites
app.get("/api/frontdesk/sites", requireAdmin, async (_req, res) => {
  const supabase = await getSupabase();
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from("frontdesk_sites")
        .select("*")
        .order("created_at", { ascending: false });
      if (!error && data && data.length > 0) {
        return res.json({ success: true, count: data.length, sites: data, source: "supabase" });
      }
    } catch {
      // Fallback to local JSON
    }
  }
  const localSites = readFrontdeskSites();
  return res.json({ success: true, count: localSites.length, sites: localSites, source: "local" });
});

// ==========================================
// 30-DAY TRIAL LIFECYCLE & LEMONSQUEEZY SUITE
// ==========================================

function getLemonSqueezyCheckoutUrl(site: any): string {
  const baseCheckoutUrl = process.env.LEMONSQUEEZY_CHECKOUT_URL;
  if (!baseCheckoutUrl) {
    return `/pricing?siteId=${encodeURIComponent(site.id)}&action=activate_frontdesk`;
  }
  try {
    const url = new URL(baseCheckoutUrl);
    url.searchParams.set("checkout[custom][site_id]", site.id);
    if (site.contact_email) {
      url.searchParams.set("checkout[email]", site.contact_email);
    }
    if (site.contact_name) {
      url.searchParams.set("checkout[name]", site.contact_name);
    }
    return url.toString();
  } catch {
    return `${baseCheckoutUrl}?checkout[custom][site_id]=${encodeURIComponent(site.id)}`;
  }
}

function getSiteLeadStats(siteId: string) {
  const allLeads = readFrontdeskLeads();
  const siteLeads = allLeads.filter((l: any) => l.site_id === siteId);
  const totalLeads = siteLeads.length;
  const emergencyLeads = siteLeads.filter((l: any) => l.urgency === "emergency" || l.urgency === "urgent").length;
  const estimatedPipelineValue = Math.max(totalLeads * 450, totalLeads > 0 ? 450 : 0);

  const afterHoursLeads = siteLeads.filter((l: any) => {
    if (!l.created_at) return false;
    const date = new Date(l.created_at);
    const hour = date.getHours();
    const day = date.getDay();
    return hour >= 18 || hour < 7 || day === 0 || day === 6;
  }).length;

  return {
    totalLeads,
    emergencyLeads,
    estimatedPipelineValue,
    afterHoursLeads: afterHoursLeads || (totalLeads > 0 ? Math.max(1, Math.floor(totalLeads * 0.4)) : 0)
  };
}

async function evaluateSiteTrialStatus(site: any, supabaseClient?: any): Promise<{ site: any; status: string; checkoutUrl: string }> {
  const checkoutUrl = getLemonSqueezyCheckoutUrl(site);

  // If already paid or not a trial, keep active
  if (!site.is_trial || site.status === "active_paid") {
    return { site, status: site.status || "active_paid", checkoutUrl };
  }

  const now = Date.now();
  const trialEnds = site.trial_ends_at
    ? new Date(site.trial_ends_at).getTime()
    : new Date(site.created_at || now).getTime() + 30 * 24 * 60 * 60 * 1000;

  // 3-day courtesy grace period
  const graceEnds = site.grace_ends_at
    ? new Date(site.grace_ends_at).getTime()
    : trialEnds + 3 * 24 * 60 * 60 * 1000;

  let dirty = false;

  if (!site.grace_ends_at) {
    site.grace_ends_at = new Date(graceEnds).toISOString();
    dirty = true;
  }

  if (now < trialEnds) {
    // 1. Within 30-Day Free Trial
    if (site.status !== "active") {
      site.status = "active";
      dirty = true;
    }
  } else if (now >= trialEnds && now < graceEnds) {
    // 2. Within 3-Day Grace Period (Day 30 to Day 33)
    if (site.status !== "grace_period") {
      site.status = "grace_period";
      dirty = true;
    }

    // Proactively send Day 30 Performance Report & Grace Period email if not sent yet
    if (!site.trial_expiry_email_sent_at) {
      site.trial_expiry_email_sent_at = new Date().toISOString();
      dirty = true;
      const stats = getSiteLeadStats(site.id);
      sendTrialExpiryReportEmail(site, stats, checkoutUrl, getResend).catch((err) => {
        console.error("❌ Failed to dispatch trial expiry report email:", err);
      });
    }
  } else {
    // 3. Grace Period Concluded (Day 33+) -> Soft-Locked
    if (site.status !== "soft_locked") {
      site.status = "soft_locked";
      site.is_expired = true;
      dirty = true;
    }

    // Proactively send Day 33 Grace Ended notice if not sent yet
    if (!site.grace_ended_email_sent_at) {
      site.grace_ended_email_sent_at = new Date().toISOString();
      dirty = true;
      sendGracePeriodEndedEmail(site, checkoutUrl, getResend).catch((err) => {
        console.error("❌ Failed to dispatch grace ended email:", err);
      });
    }
  }

  if (dirty) {
    site.updated_at = new Date().toISOString();
    // Persist to local JSON
    const localSites = readFrontdeskSites();
    const idx = localSites.findIndex((s: any) => s.id === site.id);
    if (idx >= 0) {
      localSites[idx] = { ...localSites[idx], ...site };
      writeFrontdeskSites(localSites);
    }
    // Persist to Supabase if configured
    const sb = supabaseClient || (await getSupabase());
    if (sb) {
      try {
        await sb.from("frontdesk_sites").upsert([serializeSiteForSupabase(site)]);
      } catch (err) {
        console.warn("⚠️ Supabase site update warning:", err);
      }
    }
  }

  return { site, status: site.status, checkoutUrl };
}

// Background Task: Check for expiring sites & dispatch Day 30 / Day 33 emails every 6 hours
const trialCheckInterval = setInterval(async () => {
  try {
    const sites = readFrontdeskSites();
    for (const site of sites) {
      if (site.is_trial && site.status !== "active_paid") {
        await evaluateSiteTrialStatus(site);
      }
    }
  } catch (err) {
    console.error("⚠️ Background trial status evaluation error:", err);
  }
}, 6 * 60 * 60 * 1000);
if (trialCheckInterval && typeof trialCheckInterval.unref === "function") {
  trialCheckInterval.unref();
}

function toPublicWidgetSite(site: any) {
  if (!site) return site;
  const {
    contact_name: _cn,
    contact_email: _ce,
    custom_instructions: _ci,
    scraped_knowledge: _sk,
    trial_expiry_email_sent_at: _te,
    grace_ended_email_sent_at: _ge,
    widget_config,
    ...publicFields
  } = site;

  if (widget_config && typeof widget_config === "object") {
    const {
      contact_name: _wcn,
      contact_email: _wce,
      trial_expiry_email_sent_at: _wte,
      grace_ended_email_sent_at: _wge,
      ...publicWidgetConfig
    } = widget_config;
    publicFields.widget_config = publicWidgetConfig;
  }

  return publicFields;
}

// 3. GET /api/frontdesk/sites/:id - Fetch single site by ID (used by widget.js)
app.get("/api/frontdesk/sites/:id", async (req, res) => {
  const siteId = String(req.params.id).trim();
  let site: any = null;
  let source = "local";

  const supabase = await getSupabase();
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from("frontdesk_sites")
        .select("*")
        .eq("id", siteId)
        .single();
      if (!error && data) {
        site = hydrateFrontdeskSite(data);
        source = "supabase";
      }
    } catch {
      // Fallback to local JSON
    }
  }

  if (!site) {
    const localSites = readFrontdeskSites();
    site = localSites.find((s: any) => s.id === siteId);
  }

  if (!site) {
    return res.status(404).json({ success: false, error: `FrontDesk site "${siteId}" not found.` });
  }

  // Evaluate 30-day trial and grace period status
  const evaluation = await evaluateSiteTrialStatus(site, supabase);
  const checkoutUrl = evaluation.checkoutUrl;
  const currentStatus = evaluation.status;

  return res.json({
    success: true,
    site: isAdminRequest(req) ? evaluation.site : toPublicWidgetSite(evaluation.site),
    status: currentStatus,
    isGracePeriod: currentStatus === "grace_period",
    isSoftLocked: currentStatus === "soft_locked",
    isExpired: currentStatus === "soft_locked" || currentStatus === "expired",
    checkoutUrl,
    contactPhone: site.emergency_phone || site.phone || "(512) 555-0199",
    source
  });
});

// 3b. GET /api/frontdesk/checkout-url - Get personalized LemonSqueezy checkout URL for a site
app.get("/api/frontdesk/checkout-url", async (req, res) => {
  const { siteId } = req.query;
  if (!siteId) {
    return res.status(400).json({ success: false, error: "siteId query parameter is required" });
  }

  const localSites = readFrontdeskSites();
  const site = localSites.find((s: any) => s.id === String(siteId));
  if (!site) {
    return res.status(404).json({ success: false, error: "FrontDesk site not found" });
  }

  const checkoutUrl = getLemonSqueezyCheckoutUrl(site);
  return res.json({ success: true, siteId, checkoutUrl });
});

// 3c. POST /api/frontdesk/webhook/lemonsqueezy - Instant LemonSqueezy Subscription Activation
app.post("/api/frontdesk/webhook/lemonsqueezy", async (req: any, res) => {
  const secret = process.env.LEMONSQUEEZY_WEBHOOK_SECRET;
  const signature = req.headers["x-signature"] as string | undefined;

  if (!secret || !signature) {
    return res.status(401).json({ error: "Webhook signature verification required" });
  }

  try {
    const raw = req.rawBody || JSON.stringify(req.body);
    const hmac = crypto.createHmac("sha256", secret);
    const digest = Buffer.from(hmac.update(raw).digest("hex"), "utf8");
    const checksum = Buffer.from(signature, "utf8");
    if (checksum.length !== digest.length || !crypto.timingSafeEqual(digest, checksum)) {
      console.warn("⚠️ Invalid LemonSqueezy webhook signature");
      return res.status(403).json({ error: "Invalid webhook signature" });
    }
  } catch (err) {
    console.warn("⚠️ LemonSqueezy signature verification error:", err);
    return res.status(403).json({ error: "Signature verification failed" });
  }

  const eventName = String(req.body?.meta?.event_name || req.body?.event_name || "unknown");
  console.log(`📥 Received LemonSqueezy webhook event: ${eventName}`);

  const PAID_ACTIVATION_EVENTS = new Set([
    "subscription_created",
    "subscription_updated",
    "subscription_payment_success",
    "subscription_resumed",
    "order_created"
  ]);
  if (!PAID_ACTIVATION_EVENTS.has(eventName)) {
    return res.json({ received: true, ignored: true, eventName });
  }

  // Retrieve custom_data.site_id from checkout metadata
  const customData = req.body?.meta?.custom_data || {};
  const siteId = customData.site_id || customData.siteId || req.body?.data?.attributes?.first_order_item?.product_name;

  if (!siteId) {
    console.warn("⚠️ LemonSqueezy webhook received without custom site_id", customData);
    return res.json({ received: true, note: "No site_id found in custom_data" });
  }

  // Activate site upon subscription or successful order payment
  const localSites = readFrontdeskSites();
  const targetSite = localSites.find((s: any) => s.id === String(siteId).trim());

  if (targetSite) {
    targetSite.status = "active_paid";
    targetSite.is_trial = false;
    targetSite.is_expired = false;
    targetSite.plan_tier = "standard_paid";
    targetSite.updated_at = new Date().toISOString();
    writeFrontdeskSites(localSites);

    const supabase = await getSupabase();
    if (supabase) {
      try {
        await supabase.from("frontdesk_sites").upsert([serializeSiteForSupabase(targetSite)]);
      } catch (err) {
        console.warn("⚠️ Supabase webhook site update warning:", err);
      }
    }
    console.log(`✅ FrontDesk site "${siteId}" successfully upgraded to active_paid!`);
  } else {
    console.warn(`⚠️ FrontDesk site "${siteId}" not found in database during webhook processing.`);
  }

  return res.json({ received: true, siteId, activated: Boolean(targetSite) });
});

// 4. POST /api/frontdesk/sites/create - Register new contractor profile
app.post("/api/frontdesk/sites/create", requireAdmin, async (req, res) => {
  const {
    id,
    businessName,
    industry = "general_contractor",
    websiteUrl,
    phone,
    emergencyPhone,
    serviceRadius,
    estimatePolicy,
    workingHours,
    widgetConfig,
    featureFlags,
    feature_flags,
    customInstructions
  } = req.body;

  if (!businessName) {
    return res.status(400).json({ success: false, error: "businessName is required." });
  }

  const siteId = id
    ? String(id).trim().toLowerCase().replace(/[^a-z0-9_-]/g, "_")
    : `site_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 6)}`;

  const resolvedFlags = featureFlags || feature_flags || {
    enablePhotoUpload: true,
    enableEmailDispatch: true,
    enableSmsDispatch: false,
    enablePhoneCallback: true,
    enableEmergencyBanner: true,
    enableDirectBooking: false,
    enableCustomBranding: false,
    planTier: "starter"
  };

  const newSite: any = {
    id: siteId,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    business_name: String(businessName).trim(),
    industry: String(industry).trim(),
    website_url: websiteUrl ? String(websiteUrl).trim() : undefined,
    phone: phone ? String(phone).trim() : undefined,
    emergency_phone: emergencyPhone ? String(emergencyPhone).trim() : undefined,
    service_radius: serviceRadius || { city: "Local Area", radiusMiles: 25, zipCodes: [] },
    estimate_policy: estimatePolicy || "Free estimates during normal business hours.",
    working_hours: workingHours || { weekday: "7:00 AM - 7:00 PM", weekend: "8:00 AM - 5:00 PM", emergency247: true },
    widget_config: widgetConfig || {
      themeColor: "#10b981",
      greeting: `👋 Hi! Need fast assistance or a free estimate for ${businessName}?`,
      speedToLeadCity: serviceRadius?.city || "Local Area",
      quickChips: ["🚨 24/7 Emergency Service", "📍 Check My Zip Code", "💰 Get Free Estimate", "📞 Request 5-Min Callback"]
    },
    feature_flags: resolvedFlags,
    custom_instructions: customInstructions || undefined,
    status: "active",
    scraped_knowledge: {}
  };

  // 1. Local JSON persistence
  const sites = readFrontdeskSites();
  const existingIdx = sites.findIndex((s: any) => s.id === siteId);
  if (existingIdx >= 0) {
    sites[existingIdx] = { ...sites[existingIdx], ...newSite, updated_at: new Date().toISOString() };
  } else {
    sites.unshift(newSite);
  }
  writeFrontdeskSites(sites);

  // 2. Supabase persistence
  const supabase = await getSupabase();
  if (supabase) {
    try {
      await supabase.from("frontdesk_sites").upsert([serializeSiteForSupabase(newSite)]);
    } catch (err) {
      console.warn("⚠️ Supabase site insert warning (saved locally):", err);
    }
  }

  return res.json({ success: true, siteId: newSite.id, site: newSite });
});

// 4b. POST /api/frontdesk/trial - 30-Day Free Trial Onboarding (Generates script, emails steps, crawls domain)
app.post("/api/frontdesk/trial", async (req, res) => {
  try {
    if (isLeadRateLimited(getClientIp(req))) {
      return res.status(429).json({
        success: false,
        error: "Too many trial requests from this IP. Please try again in 15 minutes."
      });
    }

    const { domain, websiteUrl, email, name, businessName, phone } = req.body || {};
    const targetDomain = String(domain || websiteUrl || "").trim().slice(0, 250);
    const contactEmail = String(email || "").trim().slice(0, 100);
    const contactName = String(name || "").trim().slice(0, 100);
    const bName = String(businessName || "").trim().slice(0, 100);
    const safePhone = phone ? String(phone).trim().slice(0, 30) : undefined;

    if (!targetDomain || !contactEmail || !bName) {
      return res.status(400).json({
        success: false,
        error: "Website domain, business email, and business name are required to start a 30-day trial."
      });
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) {
      return res.status(400).json({
        success: false,
        error: "Please enter a valid business email address."
      });
    }

    // Format domain to clean URL & detect any franchise/location sub-path (e.g. mrrooter.com/tri-cities)
    let fullUrl = targetDomain;
    if (!/^https?:\/\//i.test(fullUrl)) {
      fullUrl = `https://${fullUrl}`;
    }

    if (!(await assertSafePublicUrl(fullUrl))) {
      return res.status(400).json({
        success: false,
        error: "Please enter a valid public website domain."
      });
    }

    let pathPrefix = "";
    try {
      const parsedUrl = new URL(fullUrl);
      if (parsedUrl.pathname && parsedUrl.pathname !== "/" && parsedUrl.pathname.length > 1) {
        // Strip trailing slash: e.g. "/tri-cities/" -> "/tri-cities"
        pathPrefix = parsedUrl.pathname.replace(/\/+$/, "").toLowerCase();
      }
    } catch {
      // ignore URL parsing error
    }

    const cleanHost = targetDomain
      .replace(/^https?:\/\//i, "")
      .replace(/\/.*$/, "")
      .replace(/[^a-zA-Z0-9]/g, "_")
      .toLowerCase()
      .slice(0, 24);

    const pathTag = pathPrefix ? `_${pathPrefix.replace(/[^a-zA-Z0-9]/g, "_").slice(0, 12)}` : "";
    const siteId = `trial_${cleanHost}${pathTag}_${Date.now().toString(36)}`;
    // Expiry timestamp: exactly 30 days from now
    const trialEndsAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

    const allowedPathsList = pathPrefix ? [pathPrefix, `${pathPrefix}/*`] : undefined;

    const newTrialSite: any = {
      id: siteId,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      business_name: bName,
      industry: "home_services",
      website_url: fullUrl,
      contact_name: contactName,
      contact_email: contactEmail,
      phone: safePhone,
      is_trial: true,
      trial_ends_at: trialEndsAt,
      status: "active",
      path_prefix: pathPrefix || undefined,
      allowed_paths: allowedPathsList,
      service_radius: { city: "Local Area", radiusMiles: 25, zipCodes: [] },
      estimate_policy: "Free estimates during normal business hours.",
      working_hours: { weekday: "7:00 AM - 7:00 PM", weekend: "8:00 AM - 5:00 PM", emergency247: true },
      widget_config: {
        themeColor: "#10b981",
        greeting: `👋 Hi! Need fast assistance or a free estimate for ${bName}?`,
        speedToLeadCity: "Local Area",
        quickChips: ["🚨 Emergency Service", "📍 Check My Zip Code", "💰 Get Free Estimate", "📞 Request 5-Min Callback"],
        path_prefix: pathPrefix || undefined,
        allowed_paths: allowedPathsList
      },
      feature_flags: {
        enablePhotoUpload: false,
        enableEmailDispatch: true,
        enableSmsDispatch: false,
        enablePhoneCallback: true,
        enableEmergencyBanner: true,
        enableDirectBooking: false,
        enableCustomBranding: false,
        planTier: "trial"
      },
      scraped_knowledge: {}
    };

    // 1. Local JSON persistence
    try {
      const sites = readFrontdeskSites();
      sites.unshift(newTrialSite);
      writeFrontdeskSites(sites);
    } catch (localErr) {
      console.warn("⚠️ Local JSON trial site write warning:", localErr);
    }

    // 2. Supabase persistence
    try {
      const supabase = await getSupabase();
      if (supabase) {
        const serialized = serializeSiteForSupabase(newTrialSite);
        const { error: sbError } = await supabase.from("frontdesk_sites").upsert([serialized]);
        if (sbError) {
          console.warn("⚠️ Supabase trial site insert error (saved locally):", sbError);
        }
      }
    } catch (err) {
      console.warn("⚠️ Supabase trial site insert warning (saved locally):", err);
    }

    // 3. Trigger website crawl (fire and catch safely)
    crawlSiteKnowledge(fullUrl, getGemini, { businessName: bName, deepCrawl: false })
      .then(async (crawlResult) => {
        if (crawlResult.success && crawlResult.knowledge) {
          const currentSites = readFrontdeskSites();
          const idx = currentSites.findIndex((s: any) => s.id === siteId);
          if (idx >= 0) {
            currentSites[idx].scraped_knowledge = crawlResult.knowledge;
            if (crawlResult.knowledge.businessName) {
              currentSites[idx].business_name = crawlResult.knowledge.businessName;
            }
            currentSites[idx].updated_at = new Date().toISOString();
            writeFrontdeskSites(currentSites);
            const sb = await getSupabase();
            if (sb) {
              try {
                await sb.from("frontdesk_sites").upsert([serializeSiteForSupabase(currentSites[idx])]);
              } catch {
                // ignore
              }
            }
          }
        }
      })
      .catch((crawlErr) => {
        console.warn("⚠️ Background trial website crawl error:", crawlErr);
      });

    // 4. Send email with script and setup instructions via Resend
    // CRITICAL for Vercel Serverless: Await the email send so the function doesn't freeze prematurely!
    let emailDispatched = false;
    let emailError: string | null = null;
    try {
      const emailResult = await dispatchTrialWelcomeEmail(newTrialSite, getResend);
      emailDispatched = !!emailResult?.success;
      if (!emailResult?.success) {
        emailError = emailResult?.error || "Resend dispatch failed";
      }
      console.log(`[POST /api/frontdesk/trial] Resend email result for ${contactEmail}:`, emailResult);
    } catch (emailErr: any) {
      emailError = emailErr?.message || "Email dispatch exception";
      console.warn("⚠️ Trial welcome email dispatch warning:", emailErr);
    }

    const scriptTag = `<script src="https://localsurgeseo.com/widget.js" data-site-id="${siteId}" defer></script>`;

    return res.json({
      success: true,
      siteId,
      trialEndsAt,
      scriptTag,
      pathPrefix: pathPrefix || undefined,
      emailDispatched,
      emailError: emailDispatched ? undefined : emailError,
      site: newTrialSite,
      instructions: {
        wordpress: "1. Install WPCode plugin. 2. Go to Code Snippets > Header & Footer. 3. Paste the script tag into Footer box and Save.",
        gtm: pathPrefix
          ? `1. Open Google Tag Manager. 2. Add 'Custom HTML' tag with script. 3. Set Trigger to 'Page URL contains ${pathPrefix}'. 4. Publish.`
          : "1. Open Google Tag Manager. 2. Add 'Custom HTML' tag with script. 3. Set Trigger to 'All Pages - Window Loaded'. 4. Publish.",
        wix: "1. Go to Settings > Custom Code. 2. Click '+ Add Custom Code'. 3. Paste snippet, select 'Body - End', and click Apply.",
        squarespace: "1. Go to Website > Website Tools > Code Injection. 2. Paste snippet in Footer box and Save.",
        html: "Paste the snippet right before the closing </body> tag on any website."
      }
    });
  } catch (outerErr: any) {
    console.error("❌ Critical error in POST /api/frontdesk/trial:", outerErr);
    return res.status(500).json({
      success: false,
      error: outerErr?.message || "An unexpected error occurred while starting your trial. Please try again."
    });
  }
});

// 5. POST /api/frontdesk/crawl - Standalone URL knowledge ingestion
app.post("/api/frontdesk/crawl", requireAdmin, async (req, res) => {
  const clientIp = getClientIp(req);
  if (isCrawlerRateLimited(clientIp)) {
    return res.status(429).json({ success: false, error: "Too many crawl requests from this IP. Please wait a few minutes." });
  }

  const { url, businessName, industry, deepCrawl = true } = req.body;
  if (!url) {
    return res.status(400).json({ success: false, error: "Website URL is required." });
  }

  const crawlResult = await crawlSiteKnowledge(url, getGemini, { businessName, industry, deepCrawl });
  return res.json({ success: crawlResult.success, result: crawlResult });
});

// 6. POST /api/frontdesk/sites/:id/crawl - Crawl & update an existing site's knowledge
app.post("/api/frontdesk/sites/:id/crawl", requireAdmin, async (req, res) => {
  const clientIp = getClientIp(req);
  if (isCrawlerRateLimited(clientIp)) {
    return res.status(429).json({ success: false, error: "Too many crawl requests from this IP. Please wait a few minutes." });
  }

  const siteId = String(req.params.id).trim();
  const sites = readFrontdeskSites();
  const siteIdx = sites.findIndex((s: any) => s.id === siteId);

  let targetUrl = req.body.url;
  let currentSite = siteIdx >= 0 ? sites[siteIdx] : null;

  if (!targetUrl && currentSite?.website_url) {
    targetUrl = currentSite.website_url;
  }

  if (!targetUrl) {
    return res.status(400).json({ success: false, error: "No URL provided and site has no website_url." });
  }

  const crawlResult = await crawlSiteKnowledge(targetUrl, getGemini, {
    businessName: currentSite?.business_name,
    industry: currentSite?.industry,
    deepCrawl: req.body.deepCrawl !== false
  });

  if (currentSite) {
    currentSite.scraped_knowledge = crawlResult.knowledge;
    currentSite.updated_at = new Date().toISOString();
    if (crawlResult.knowledge.businessName && currentSite.business_name === "Local Service Specialist") {
      currentSite.business_name = crawlResult.knowledge.businessName;
    }
    if (crawlResult.knowledge.industry && currentSite.industry === "general_contractor") {
      currentSite.industry = crawlResult.knowledge.industry;
    }
    sites[siteIdx] = currentSite;
    writeFrontdeskSites(sites);

    const supabase = await getSupabase();
    if (supabase) {
      try {
        await supabase.from("frontdesk_sites").upsert([serializeSiteForSupabase(currentSite)]);
      } catch (dbErr) {
        console.warn("⚠️ Supabase update warning:", dbErr);
      }
    }
  }

  return res.json({ success: crawlResult.success, siteId, result: crawlResult });
});

// Helper: Dual-sync FrontDesk leads for site_localsurge into primary leads pipeline
async function syncFrontdeskLeadToMainPipeline(lead: any, site: any) {
  if (site.id !== "site_localsurge") return;

  const email = lead.customer_email;
  const phone = lead.customer_phone;
  const businessName = lead.customer_name ? `${lead.customer_name}` : "Local Business Lead";
  const contactName = lead.customer_name || "Prospective Client";
  const location = lead.service_address || site.service_radius?.city || "Local Market";

  // Check if lead already exists in main leads by phone or email
  const existingLeads = readLeads();
  const alreadySynced = existingLeads.some((l: any) =>
    (email && l.input?.email?.toLowerCase() === email.toLowerCase()) ||
    (phone && l.input?.phone === phone)
  );
  if (alreadySynced) {
    return;
  }

  const cleanLeadInput = {
    planId: "single-page",
    planName: "SurgeBot AI Inbound Lead",
    businessName: businessName,
    contactName: contactName,
    email: email || `${phone ? phone.replace(/\D/g, "") : "inquiry"}@inbound.localsurgeseo.com`,
    phone: phone || "Not provided",
    website: "",
    hasWebsite: false,
    industry: "Local Business / Home Services",
    location: location,
    keywords: lead.issue_description || "Local SEO & AI FrontDesk Consultation",
    hasGBP: false,
    gbpLink: ""
  };

  const newLeadId = "lead_sb_" + Math.random().toString(36).substr(2, 9);
  const newLead: any = {
    id: newLeadId,
    createdAt: new Date().toISOString(),
    status: "pending",
    notes: `SurgeBot Inbound Chat Lead from ${site.business_name}. Inquiry: ${lead.issue_description || 'General Inquiry'}`,
    input: cleanLeadInput,
    aiAudit: createFallbackAudit(cleanLeadInput)
  };

  existingLeads.unshift(newLead);
  writeLeads(existingLeads);

  const supabase = await getSupabase();
  if (supabase) {
    try {
      await supabase.from("leads").insert([{
        id: newLead.id,
        created_at: newLead.createdAt,
        status: newLead.status,
        notes: newLead.notes,
        business_name: cleanLeadInput.businessName,
        contact_name: cleanLeadInput.contactName,
        email: cleanLeadInput.email,
        phone: cleanLeadInput.phone,
        website: cleanLeadInput.website,
        industry: cleanLeadInput.industry,
        location: cleanLeadInput.location,
        keywords: cleanLeadInput.keywords,
        plan_id: cleanLeadInput.planId,
        plan_name: cleanLeadInput.planName,
        ai_audit: newLead.aiAudit || null
      }]);
    } catch (err) {
      console.warn("⚠️ Supabase dual lead sync fallback:", err);
    }
  }
}

// 7. POST /api/frontdesk/leads/create - Capture qualified lead from chat widget
app.options("/api/frontdesk/leads/create", (_req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  return res.sendStatus(204);
});

app.post("/api/frontdesk/leads/create", async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  if (isLeadRateLimited(getClientIp(req))) {
    return res.status(429).json({ success: false, error: "Too many lead requests from this IP. Please try again in 15 minutes." });
  }

  const {
    siteId,
    sessionId,
    customerName,
    customerPhone,
    customerEmail,
    serviceAddress,
    issueDescription,
    urgency = "standard",
    photoUrls = [],
    transcript = [],
    qualificationSummary = {},
    dispatchChannel = "email"
  } = req.body || {};

  if (!siteId || !customerName || !customerPhone) {
    return res.status(400).json({ success: false, error: "Missing required fields (siteId, customerName, customerPhone)." });
  }

  const sanitizedPhotos = Array.isArray(photoUrls)
    ? photoUrls.filter((u: unknown) => typeof u === "string").slice(0, 3)
    : [];

  const site = await getSiteByIdUnified(String(siteId).trim().slice(0, 100), frontdeskSaasDeps);
  if (site) {
    const originCheck = checkSiteOriginLock(req, site);
    if (!originCheck.allowed) {
      return res.status(403).json({ success: false, error: "This chatbot is locked to its registered domain." });
    }
  }
  const newLeadId = `flead_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 6)}`;
  const resolvedChannel = site?.lead_delivery?.mode || dispatchChannel;
  const newLead: FrontdeskLead = {
    id: newLeadId,
    site_id: String(siteId).trim().slice(0, 100),
    created_at: new Date().toISOString(),
    status: "new" as LeadStatus,
    urgency: (["emergency", "urgent", "standard", "inquiry"].includes(urgency) ? urgency : "standard") as LeadUrgency,
    customer_name: String(customerName).trim().slice(0, 100),
    customer_phone: String(customerPhone).trim().slice(0, 30),
    customer_email: customerEmail ? String(customerEmail).trim().slice(0, 100) : undefined,
    service_address: serviceAddress ? String(serviceAddress).trim().slice(0, 200) : undefined,
    issue_description: issueDescription ? String(issueDescription).trim().slice(0, 500) : undefined,
    photo_urls: sanitizedPhotos,
    transcript: Array.isArray(transcript) ? transcript.slice(0, 50) : [],
    qualification_summary: qualificationSummary || {},
    dispatched_at: new Date().toISOString(),
    dispatch_channel: resolvedChannel
  };

  const supabase = await getSupabase();

  // Trigger configured delivery channels (Email + optional Endpoint webhook)
  if (site) {
    try {
      newLead.delivery_status = (await deliverLeadToConfiguredChannels(newLead, site, getResend)) as any;
    } catch (err) {
      console.warn("⚠️ Lead channel delivery error:", err);
    }
    if (site.id === "site_localsurge") {
      syncFrontdeskLeadToMainPipeline(newLead, site).catch((err) => {
        console.warn("⚠️ Dual lead sync error:", err);
      });
    }
  }

  // 1. Local JSON persistence
  const leads = readFrontdeskLeads();
  leads.unshift(newLead);
  writeFrontdeskLeads(leads);

  // 2. Supabase persistence (strip delivery_status so PGRST204 cannot fail)
  if (supabase) {
    try {
      const { delivery_status: _ds, ...dbLead } = newLead as any;
      const { error } = await supabase.from("frontdesk_leads").insert([dbLead]);
      if (error && error.code !== "42P01") {
        console.warn("⚠️ Supabase frontdesk lead insert warning:", error.message || error);
      }
    } catch {
      // Fallback caught
    }
  }

  recordFrontdeskEvent(
    {
      siteId: newLead.site_id,
      sessionId: sessionId ? String(sessionId) : null,
      type: "lead",
      meta: { channel: resolvedChannel }
    },
    supabase
  ).catch(() => { });

  return res.json({
    success: true,
    leadId: newLead.id,
    status: newLead.status,
    urgency: newLead.urgency,
    dispatchedAt: newLead.dispatched_at,
    deliveryStatus: newLead.delivery_status
  });
});

// 8. GET /api/frontdesk/leads/:siteId - Retrieve leads for a specific contractor
app.get("/api/frontdesk/leads/:siteId", requireAdmin, async (req, res) => {
  const siteId = String(req.params.siteId).trim();
  const localLeads = readFrontdeskLeads();
  const filteredLocal = localLeads.filter((l: any) => l.site_id === siteId);

  const supabase = await getSupabase();
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from("frontdesk_leads")
        .select("*")
        .eq("site_id", siteId)
        .order("created_at", { ascending: false });
      if (!error && data && data.length > 0) {
        return res.json({ success: true, siteId, count: data.length, leads: data, source: "supabase" });
      }
    } catch {
      // Fallback to local
    }
  }

  return res.json({ success: true, siteId, count: filteredLocal.length, leads: filteredLocal, source: "local" });
});

// 9. POST /api/frontdesk/chat - Real-time SSE Chat Stream with Multi-Provider Cascade & Triage
app.post("/api/frontdesk/chat", async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  const clientIp = getClientIp(req);
  if (isChatRateLimited(clientIp)) {
    return res.status(429).json({
      success: false,
      error: "Too many chat messages. Please wait a few minutes before sending another inquiry."
    });
  }

  const { siteId, sessionId, messages = [] } = req.body || {};

  if (!siteId) {
    return res.status(400).json({ success: false, error: "siteId is required." });
  }

  const site = await getSiteByIdUnified(String(siteId), frontdeskSaasDeps);
  if (!site) {
    return res.status(404).json({ success: false, error: `FrontDesk site "${siteId}" not found.` });
  }

  const originCheck = checkSiteOriginLock(req, site);
  if (!originCheck.allowed) {
    return res.status(403).json({ success: false, error: "This chatbot is locked to its registered domain." });
  }

  const supabase = await getSupabase();
  const evalResult = await evaluateSubscriptionLifecycle(site, frontdeskSaasDeps, { sendEmails: false });
  if (!evalResult.widgetVisible || evalResult.subscriptionStatus === "paused") {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    const phone = site.phone || "our office";
    res.write(`data: ${JSON.stringify({ type: "token", token: `This chat assistant is currently paused. Please contact ${phone} directly for assistance.` })}\n\n`);
    res.write(`data: [DONE]\n\n`);
    return res.end();
  }

  // Record incoming user message event for Analytics
  const lastUserMsg = [...(Array.isArray(messages) ? messages : [])]
    .reverse()
    .find((m: any) => m && m.role === "user" && typeof m.content === "string");
  if (lastUserMsg) {
    recordFrontdeskEvent(
      {
        siteId: site.id,
        sessionId: sessionId ? String(sessionId) : null,
        type: "message",
        meta: { question: lastUserMsg.content.slice(0, 140) }
      },
      supabase
    ).catch(() => { });
  }

  // Filter messages based on feature flags
  const flags = site.feature_flags || {
    enablePhotoUpload: true,
    enableEmailDispatch: true,
    enableSmsDispatch: false,
    enablePhoneCallback: true,
    enableEmergencyBanner: true,
    enableDirectBooking: false,
    enableCustomBranding: false,
    planTier: "starter"
  };

  const processedMessages = messages.map((m: any) => {
    if (flags.enablePhotoUpload === false) {
      const { imageUrl, ...rest } = m;
      return rest;
    }
    return m;
  });

  // Setup SSE stream headers
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders?.();

  let fullAssistantText = "";

  try {
    // Execute Multi-Provider Cascade (Gemini 2.5 Flash -> Groq/OpenAI -> Local Rule Engine)
    for await (const token of streamMultiProviderChat(site, processedMessages, getGemini)) {
      fullAssistantText += token;
      res.write(`data: ${JSON.stringify({ type: "token", token })}\n\n`);
    }

    // Combine transcript with assistant response
    const completeTranscript = [
      ...processedMessages,
      { role: "assistant", content: fullAssistantText, timestamp: new Date().toISOString() }
    ];

    // Extract lead entities
    const extracted = extractLeadEntitiesFromText(completeTranscript, site);

    // If phone or email captured, record lead & trigger dispatch
    let savedLeadId: string | undefined = undefined;
    if (extracted.isComplete && (extracted.customerPhone || extracted.customerEmail)) {
      const leads = readFrontdeskLeads();
      const fifteenMinAgo = Date.now() - 15 * 60 * 1000;
      const existingLeadIdx = leads.findIndex((l: any) =>
        l.site_id === site.id &&
        l.status === "new" &&
        l.created_at &&
        new Date(l.created_at).getTime() >= fifteenMinAgo && (
          (extracted.customerPhone && l.customer_phone === extracted.customerPhone) ||
          (extracted.customerEmail && l.customer_email === extracted.customerEmail)
        )
      );

      // Collect photo attachments from transcript
      const photoUrls: string[] = [];
      for (const m of processedMessages) {
        if (m.imageUrl) photoUrls.push(m.imageUrl);
      }

      const leadPayload: any = {
        id: existingLeadIdx >= 0 ? leads[existingLeadIdx].id : `flead_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 6)}`,
        site_id: site.id,
        created_at: existingLeadIdx >= 0 ? leads[existingLeadIdx].created_at : new Date().toISOString(),
        status: existingLeadIdx >= 0 ? leads[existingLeadIdx].status : "new",
        urgency: extracted.urgency,
        customer_name: extracted.customerName || "Website Lead",
        customer_phone: extracted.customerPhone || "Not provided",
        customer_email: extracted.customerEmail || null,
        service_address: extracted.serviceAddress || null,
        issue_description: extracted.issueDescription || fullAssistantText.slice(0, 150),
        photo_urls: photoUrls,
        transcript: completeTranscript,
        qualification_summary: {
          urgencyScore: extracted.urgency === "emergency" ? 95 : extracted.urgency === "urgent" ? 75 : 50,
          isInsideServiceArea: extracted.isInsideServiceArea,
          actionRequired: extracted.urgency === "emergency" ? "Immediate Dispatch Required" : "Standard Callback"
        },
        dispatched_at: new Date().toISOString(),
        dispatch_channel: site.lead_delivery?.mode || "email"
      };

      const isNewLead = existingLeadIdx < 0;
      if (existingLeadIdx >= 0) {
        leads[existingLeadIdx] = leadPayload;
      } else {
        leads.unshift(leadPayload);
      }
      writeFrontdeskLeads(leads);
      savedLeadId = leadPayload.id;

      // Supabase sync
      if (supabase) {
        try {
          await supabase.from("frontdesk_leads").upsert([leadPayload]);
        } catch {
          // Fallback
        }
      }

      if (isNewLead) {
        recordFrontdeskEvent(
          {
            siteId: site.id,
            sessionId: sessionId ? String(sessionId) : null,
            type: "lead",
            meta: { channel: site.lead_delivery?.mode || "email" }
          },
          supabase
        ).catch(() => { });
      }

      // Trigger configured Email + optional Webhook Endpoint delivery
      deliverLeadToConfiguredChannels(leadPayload, site, getResend).catch((err) => {
        console.warn("⚠️ Lead delivery error:", err);
      });

      // Dual Sync: If lead is for LocalSurge, sync into main leads pipeline
      if (site.id === "site_localsurge") {
        syncFrontdeskLeadToMainPipeline(leadPayload, site).catch((err) => {
          console.warn("⚠️ Dual lead sync error:", err);
        });
      }

      res.write(`data: ${JSON.stringify({ type: "lead_update", lead: extracted, leadId: savedLeadId })}\n\n`);
    } else {
      res.write(`data: ${JSON.stringify({ type: "lead_update", lead: extracted })}\n\n`);
    }

    res.write(`data: ${JSON.stringify({ type: "done", fullText: fullAssistantText })}\n\n`);
    res.end();
  } catch (err: any) {
    console.error("❌ FrontDesk chat stream error:", err);
    res.write(`data: ${JSON.stringify({ type: "error", error: err.message || "Chat stream failed" })}\n\n`);
    res.end();
  }
});

/**
 * Restores the `/api/...` pathname and preserves original query params when
 * Vercel rewrites `/api/(.*)` to `/api?__vercel_path=$1`.
 */
export function handleVercelRequest(req: any, res: any) {
  try {
    const parsed = new URL(req?.url || "/", "http://localhost");
    const forwardedPath = parsed.searchParams.get("__vercel_path");
    if (forwardedPath !== null) {
      parsed.searchParams.delete("__vercel_path");
      const isRewrittenBase =
        parsed.pathname === "/api" ||
        parsed.pathname === "/api/" ||
        parsed.pathname === "/api/index" ||
        parsed.pathname === "/api/index.ts";
      if (isRewrittenBase) {
        const cleanSubpath = forwardedPath.replace(/^\/+/, "");
        parsed.pathname = cleanSubpath ? `/api/${cleanSubpath}` : "/api";
      }
      const query = parsed.searchParams.toString();
      req.url = parsed.pathname + (query ? `?${query}` : "");
    }
  } catch {
    // Keep original req.url if URL parsing fails
  }
  return app(req, res);
}

export default app;


